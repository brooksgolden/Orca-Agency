import { findWorkspaceFileRoute } from '@/lib/files/access/runtime-workspace-file-route'
import { toWorktreeRelativePath } from '../../../../../shared/terminal/links/terminal-links'
import { useAppStore } from '@/store/index'
import { worktreeHostFoldsUnicodeSpellings } from '@/runtime/hosts/platform/worktree-host-folds-unicode-spellings'
import {
  getConnectionExecutionHostId,
  toRuntimeExecutionHostId,
  type ExecutionHostId
} from '../../../../../shared/execution-host/execution-host'
import { isFloatingWorkspaceId } from '../../../../../shared/workspace/identity/floating-workspace-worktree'
import { runtimeTargetEnvironmentId } from '@/runtime/rpc/targets/runtime-client-target'
import type { TerminalFileContext } from './terminal-file-path-mapping'

export type LinkedFileEditorTarget = {
  worktreeId: string
  executionHostId: ExecutionHostId
  relativePath: string
}

/** The workspace, host and path an editor tab for a linked file opens under. */
export function resolveLinkedFileEditorTarget(args: {
  filePath: string
  worktreeId: string
  worktreePath: string
  fileContext: TerminalFileContext
  sourceRuntimeOwnerId: string | null | undefined
  hostExecutionHostId: ExecutionHostId | undefined
  granted: boolean
  escapesWorktree: boolean
}): LinkedFileEditorTarget {
  const { filePath, worktreeId, worktreePath, fileContext } = args
  const runtimeOwnerId = runtimeTargetEnvironmentId(fileContext.target) ?? args.sourceRuntimeOwnerId
  const executionHostId =
    args.hostExecutionHostId ??
    (runtimeOwnerId
      ? toRuntimeExecutionHostId(runtimeOwnerId)
      : getConnectionExecutionHostId(fileContext.connectionId))
  const maybeRelative = worktreePath
    ? toWorktreeRelativePath(filePath, worktreePath, {
        foldUnicode: worktreeHostFoldsUnicodeSpellings(worktreeId, worktreePath)
      })
    : null
  if (maybeRelative !== null) {
    // Keep out-of-project absolute paths so restored tabs still name the user’s external file instead of refusing it as a project file.
    const relativePath =
      maybeRelative.length > 0 && !args.escapesWorktree ? maybeRelative : filePath
    return { worktreeId, executionHostId, relativePath }
  }
  const store = useAppStore.getState()
  if (
    !args.granted &&
    !isFloatingWorkspaceId(worktreeId) &&
    // Preserve unsaved edits in the existing owner; clean copies can open alongside their source.
    store.openFiles.some(
      (openFile) =>
        openFile.filePath === filePath && openFile.worktreeId !== worktreeId && openFile.isDirty
    )
  ) {
    // Why: early resolution is only needed to avoid an existing sibling-tab collision.
    const siblingRoute = findWorkspaceFileRoute(store, executionHostId, filePath)
    if (
      siblingRoute &&
      store.openFiles.some(
        (file) =>
          file.worktreeId === siblingRoute.worktreeId && file.filePath === filePath && file.isDirty
      )
    ) {
      return siblingRoute
    }
  }
  return { worktreeId, executionHostId, relativePath: filePath }
}
