import type { AppState } from '@/store/types'
import { getShortcutPlatform } from '@/lib/keyboard/shortcut-platform'
import { getWorkspaceStatus } from '../../../../../../shared/workspace/status/workspace-statuses'
import type { ExecutionHostId } from '../../../../../../shared/execution-host/execution-host'

export function completeSelectedWorkspaceOnDelete(
  event: Pick<KeyboardEvent, 'key' | 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey'>,
  state: Pick<AppState, 'workspaceStatuses' | 'getKnownWorktreeById' | 'updateWorktreeMeta'>,
  worktreeId: string | null,
  executionHostId: ExecutionHostId | null
): boolean {
  if (
    (event.key !== 'Delete' &&
      !(getShortcutPlatform() === 'darwin' && event.key === 'Backspace')) ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey
  ) {
    return false
  }
  const worktree = worktreeId
    ? state.getKnownWorktreeById(worktreeId, executionHostId ?? undefined)
    : undefined
  if (
    worktree &&
    state.workspaceStatuses.some((status) => status.id === 'completed') &&
    getWorkspaceStatus(worktree, state.workspaceStatuses) === 'in-progress'
  ) {
    void state.updateWorktreeMeta(
      worktree.id,
      { workspaceStatus: 'completed' },
      {
        executionHostId: executionHostId ?? worktree.hostId ?? 'local'
      }
    )
  }
  return true
}
