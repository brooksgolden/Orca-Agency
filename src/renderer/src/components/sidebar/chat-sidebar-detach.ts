import { useAppStore } from '@/store'
import { basename } from '@/lib/path'
import { toast } from 'sonner'
import { activateAndRevealWorkspace } from '@/lib/workspace/activation/worktree-activation'
import {
  folderWorkspaceToWorktree,
  projectGroupIdFromRepoId
} from '../../../../shared/folder-workspaces/folder-workspace-worktree'
import { parseExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { getNewWorkspaceProjectGroupHostId } from '@/lib/workspace/creation/new-workspace-project-options'
import { normalizeRuntimePathForComparison } from '../../../../shared/file-access/cross-platform-path'
import { buildChatSidebarRows } from './chat-sidebar-rows'
import { setChatFolder } from './chat-sidebar-preferences'
import type { ChatSidebarRow } from './chat-sidebar-types'
import type { Worktree } from '../../../../shared/worktree/types'
import { parseWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'

const pending = new Map<string, Promise<string>>()

export async function discardEmptyChatWorkspace(workspace: Worktree): Promise<void> {
  const state = useAppStore.getState()
  const scope = parseWorkspaceKey(workspace.id)
  if (
    scope?.type === 'folder' &&
    !state.unifiedTabsByWorktree[workspace.id]?.length &&
    !state.tabsByWorktree[workspace.id]?.length
  ) {
    await state.deleteFolderWorkspace(scope.folderWorkspaceId, {
      executionHostId: workspace.hostId ?? 'local'
    })
  }
}

/** A separate view of the same folder, not a new process or a copied conversation. */
export async function createSeparateChatWorkspace(
  row: Pick<ChatSidebarRow, 'folderWorktree' | 'worktree' | 'title' | 'hostId'>,
  options: { useSourceWhenUngrouped?: boolean; registerSourceFolder?: boolean } = {}
): Promise<Worktree> {
  const state = useAppStore.getState()
  const folder = row.folderWorktree ?? row.worktree
  const groupId =
    projectGroupIdFromRepoId(folder.repoId) ??
    state.repos.find((repo) => repo.id === folder.repoId)?.projectGroupId
  let group = state.projectGroups.find(
    (item) =>
      getNewWorkspaceProjectGroupHostId(item) === row.hostId &&
      (item.id === groupId ||
        (item.parentPath &&
          normalizeRuntimePathForComparison(item.parentPath) ===
            normalizeRuntimePathForComparison(folder.path)))
  )
  if (!group && options.registerSourceFolder && row.hostId === 'local' && folder.path.trim()) {
    group =
      (await state.createProjectGroup(basename(folder.path) || folder.displayName, {
        parentPath: folder.path,
        hostId: row.hostId
      })) ?? undefined
  }
  if (!group) {
    if (options.useSourceWhenUngrouped) {
      return row.worktree
    }
    throw new Error('This chat needs a folder before it can be moved to a separate workspace.')
  }
  const host = parseExecutionHostId(row.hostId)
  const created = await state.createFolderWorkspace(
    {
      projectGroupId: group.id,
      name: row.title,
      folderPath: folder.path,
      connectionId: host?.kind === 'ssh' ? host.targetId : null
    },
    { runtimeEnvironmentId: host?.kind === 'runtime' ? host.environmentId : null }
  )
  if (!created) {
    throw new Error('Could not create a separate chat workspace.')
  }
  return folderWorkspaceToWorktree(created.folderWorkspace)
}

/** One discard promise per workspace, shared by every path that can end the move. */
function memoizeDiscard(workspace: Worktree): () => Promise<void> {
  let pending: Promise<void> | null = null
  return () => {
    if (!pending) {
      pending = discardEmptyChatWorkspace(workspace)
    }
    return pending
  }
}

export function detachSidebarChat(row: ChatSidebarRow, activate = true): Promise<string> {
  if (!row.tabId) {
    return Promise.reject(new Error('Open this chat before moving it out of its workspace.'))
  }
  const key = JSON.stringify([row.hostId, row.tabId])
  const existing = pending.get(key)
  if (existing) {
    return existing
  }
  const task = (async () => {
    const before = useAppStore.getState()
    if (row.hostId !== 'local') {
      throw new Error(
        'This host does not support moving a live chat between workspaces yet. Move its whole pane instead.'
      )
    }
    const unified = before.unifiedTabsByWorktree[row.worktree.id]?.find(
      (tab) => tab.contentType === 'terminal' && tab.entityId === row.tabId
    )
    if (!unified) {
      throw new Error('This chat is no longer in that workspace.')
    }
    const workspace = await createSeparateChatWorkspace(row)
    const state = useAppStore.getState()
    state.ensureWorktreeRootGroup(workspace.id)
    // Why: one discard promise per workspace, so a refusal and a false return can never both delete it.
    const discard = memoizeDiscard(workspace)
    const filedDestination = row.folderWorktree ?? row.worktree
    return await new Promise<string>((resolve, reject) => {
      let returned = false
      let decided = false
      // Set when the move settles before the call returns: the outcome is applied after the return.
      const early: { run: (() => void) | null } = { run: null }
      const fail = (message: string): void => {
        void discard()
          .catch(() => {})
          .then(() => reject(new Error(message)))
      }
      const refusedMessage = 'The workspace refused the chat. Its terminal has been kept intact.'
      const unconfirmedMessage = "Could not confirm the move. Check the chat's workspace."
      const selectedAtStart = useAppStore.getState().activeWorktreeId
      const moved = state.moveTerminalTabToWorkspace(unified.id, workspace.id, {
        onAccepted: () => {
          decided = true
          // Why: main confirmed the move, so the unsplit, activation and filing run only now.
          if ((useAppStore.getState().unifiedTabsByWorktree[row.worktree.id]?.length ?? 0) === 0) {
            useAppStore.getState().unsplitWorkspace(row.worktree.id)
          }
          // Why: the user picked another workspace while the reply was pending, so the old drag must not pull focus.
          const selectedNow = useAppStore.getState().activeWorktreeId
          if (activate && (selectedNow === selectedAtStart || selectedNow === workspace.id)) {
            activateAndRevealWorkspace(workspace.id, {
              executionHostId: row.hostId,
              revealInSidebar: false,
              providesInitialSurface: true
            })
          }
          // Why: a filing failure is reported on its own and never strands the moved chat.
          setChatFolder({ ...row, worktree: workspace }, filedDestination, row.worktree.id).catch(
            (error: unknown) => {
              toast.error(
                error instanceof Error
                  ? error.message
                  : 'Chat moved, but its folder could not be saved.'
              )
            }
          )
          resolve(workspace.id)
        },
        onRefused: () => {
          decided = true
          if (returned) {
            fail(refusedMessage)
          } else {
            early.run = () => fail(refusedMessage)
          }
        },
        onSettled: () => {
          // Why: the ambiguous reply reaches no other callback; main may have committed the move into this workspace, so it is not discarded.
          if (decided) {
            return
          }
          const unconfirmed = (): void => reject(new Error(unconfirmedMessage))
          if (returned) {
            unconfirmed()
          } else {
            early.run = unconfirmed
          }
        }
      })
      returned = true
      if (!moved) {
        fail('The chat changed while it was being moved. Its terminal has been kept intact.')
      } else {
        early.run?.()
      }
    })
  })()
  pending.set(key, task)
  void task.finally(() => pending.delete(key)).catch(() => {})
  return task
}

export function detachTerminalChat(tabId: string): void {
  const row = buildChatSidebarRows(useAppStore.getState(), [], Date.now()).find(
    (item) => item.tabId === tabId
  )
  if (!row) {
    toast.error('This terminal has no saved chat to move.')
    return
  }
  void detachSidebarChat(row).catch((error: unknown) =>
    toast.error(error instanceof Error ? error.message : 'Could not move chat.')
  )
}
