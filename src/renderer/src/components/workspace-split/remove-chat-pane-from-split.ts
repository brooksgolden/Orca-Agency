import { useAppStore } from '@/store'
import type { AppState } from '@/store/types'
import { toast } from 'sonner'
import { activateAndRevealWorkspace } from '@/lib/workspace/activation/worktree-activation'
import { findWorkspaceSplitPartner } from '@/lib/workspace-split-layout'
import { getConnectionIdFromState } from '@/lib/workspace/ownership/connection-owner-resolution'
import type { Tab } from '../../../../shared/workspace-layout/tab-groups/tab-types'
import type { Worktree } from '../../../../shared/worktree/types'
import { buildChatSidebarRowsForHost } from '../sidebar/chat-sidebar-rows'
import {
  createSeparateChatWorkspace,
  discardEmptyChatWorkspace
} from '../sidebar/chat-sidebar-detach'
import { setChatFolder } from '../sidebar/chat-sidebar-preferences'

type PaneAction = 'workspace' | 'terminals' | 'merge'

function paneTabs(state: AppState, worktreeId: string, groupId?: string): Tab[] {
  const group = state.groupsByWorktree?.[worktreeId]?.find((item) => item.id === groupId)
  const tabs = state.unifiedTabsByWorktree?.[worktreeId] ?? []
  return (group?.tabOrder ?? []).flatMap((id) => {
    const tab = tabs.find((item) => item.id === id && item.groupId === groupId)
    return tab ? [tab] : []
  })
}

function isLocalTerminal(tab: Tab): boolean {
  return tab.contentType === 'terminal' && (!tab.executionHostId || tab.executionHostId === 'local')
}

export function splitPaneAction(
  state: AppState,
  worktreeId: string,
  groupId?: string,
  selectedTabId?: string
): PaneAction | null {
  const groups = state.groupsByWorktree?.[worktreeId] ?? []
  if (groups.length <= 1) {
    return findWorkspaceSplitPartner(state.workspaceSplitGroups, worktreeId) ? 'workspace' : null
  }
  if (!groups.some((group) => group.id === groupId)) {
    return null
  }
  const tabs = paneTabs(state, worktreeId, groupId)
  const canTransfer =
    tabs.length > 0 &&
    getConnectionIdFromState(state, worktreeId) === null &&
    (tabs.every(isLocalTerminal) ||
      tabs.some((tab) => tab.id === selectedTabId && isLocalTerminal(tab)))
  return canTransfer ? 'terminals' : 'merge'
}

const movingPanes = new Set<string>()

async function moveTerminals(
  worktreeId: string,
  groupId: string,
  show: boolean,
  selectedTabId?: string
): Promise<void> {
  const state = useAppStore.getState()
  const source = state.getKnownWorktreeById(worktreeId, 'local')
  if (!source || splitPaneAction(state, worktreeId, groupId, selectedTabId) !== 'terminals') {
    throw new Error('This pane changed before it could be moved.')
  }
  const groupTabs = paneTabs(state, worktreeId, groupId)
  const tabs = groupTabs.every(isLocalTerminal)
    ? groupTabs
    : groupTabs.filter((tab) => tab.id === selectedTabId)
  const activeTabId =
    selectedTabId ??
    state.groupsByWorktree[worktreeId]?.find((group) => group.id === groupId)?.activeTabId
  const rows = buildChatSidebarRowsForHost(state, [], Date.now(), undefined, true, 'local').filter(
    (row) => row.worktree.id === worktreeId && tabs.some((tab) => tab.entityId === row.tabId)
  )
  const primary = tabs.find((tab) => tab.id === activeTabId) ?? tabs[0]
  const owner = rows.find((row) => row.tabId === primary.entityId)
  const workspace = await createSeparateChatWorkspace(
    owner ?? {
      worktree: source,
      title: primary.customLabel || primary.label || source.displayName,
      hostId: 'local'
    },
    { registerSourceFolder: true }
  )
  const current = useAppStore.getState()
  const currentTabs = paneTabs(current, worktreeId, groupId)
  const unchanged =
    tabs.every((tab) => currentTabs.some((item) => item.id === tab.id)) &&
    (tabs.length < groupTabs.length || currentTabs.length === tabs.length)
  // Why: the workspace made for this pane is discarded at most once, by its refusal or a false return.
  const discard = memoizeDiscard(workspace)
  if (!unchanged) {
    await discard()
    throw new Error('The pane changed while it was being moved. Its tabs are still open.')
  }
  current.ensureWorktreeRootGroup(workspace.id)
  let notified = false
  const failed = (): void => {
    void discard().catch(() => {})
    if (!notified) {
      notified = true
      toast.error('The pane changed while it was being moved. Its tabs are still open.')
    }
  }
  const moved = current.moveTerminalTabsToWorkspace(
    tabs.map((tab) => tab.id),
    workspace.id,
    {
      onAccepted: (acceptedIds) => {
        // Why: main confirmed the move, so activation and chat filing wait for that answer.
        const focus = acceptedIds.includes(primary.id) ? primary.id : acceptedIds[0]
        useAppStore.getState().activateTab(focus, {
          worktreeId: workspace.id,
          preservePreview: true,
          recordFocus: false
        })
        if (show) {
          activateAndRevealWorkspace(workspace.id, {
            revealInSidebar: false,
            providesInitialSurface: true
          })
        }
        const acceptedRows = rows.filter((row) =>
          acceptedIds.includes(tabs.find((tab) => tab.entityId === row.tabId)?.id ?? '')
        )
        // The live transfer already succeeded even if saving a sidebar preference fails.
        void Promise.allSettled(
          acceptedRows.map((row) =>
            setChatFolder(
              { ...row, worktree: workspace },
              row.folderWorktree ?? row.worktree,
              worktreeId
            )
          )
        ).then((filing) => {
          if (filing.some((entry) => entry.status === 'rejected')) {
            toast.error('Pane moved, but some chat folder preferences could not be saved.')
          }
        })
      },
      onRefused: failed
    }
  )
  if (!moved) {
    failed()
  }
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

export function removeSplitPane(
  worktreeId: string,
  groupId?: string,
  show = false,
  selectedTabId?: string
): void {
  const state = useAppStore.getState()
  const action = splitPaneAction(state, worktreeId, groupId, selectedTabId)
  if (action === 'workspace') {
    const partner = findWorkspaceSplitPartner(state.workspaceSplitGroups, worktreeId)
    const destination = show ? worktreeId : partner
    if (
      destination &&
      activateAndRevealWorkspace(destination, { revealInSidebar: false }) !== false
    ) {
      state.unsplitWorkspace(worktreeId)
    }
  } else if (action === 'merge' && groupId && !show) {
    state.mergeGroupIntoSibling(worktreeId, groupId)
  } else if (action === 'terminals' && groupId) {
    if (movingPanes.has(worktreeId)) {
      return
    }
    movingPanes.add(worktreeId)
    void moveTerminals(worktreeId, groupId, show, selectedTabId)
      .catch((error: unknown) =>
        toast.error(error instanceof Error ? error.message : 'Could not move pane.')
      )
      .finally(() => movingPanes.delete(worktreeId))
  }
}
