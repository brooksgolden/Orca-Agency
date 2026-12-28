import { expect, it, vi } from 'vitest'
import { completeSelectedWorkspaceOnDelete } from './complete-selected-workspace-on-delete'
import { worktree } from '../grouping/worktree-list-groups-test-fixtures'
import { cloneDefaultWorkspaceStatuses } from '../../../../../../shared/workspace/status/workspace-statuses'

it('marks the selected In progress workspace Done on an unmodified Delete', () => {
  const updateWorktreeMeta = vi.fn()
  const state = {
    workspaceStatuses: cloneDefaultWorkspaceStatuses(),
    getKnownWorktreeById: vi.fn(() => ({ ...worktree, workspaceStatus: 'in-progress' })),
    updateWorktreeMeta
  }
  const key = { key: 'Delete', altKey: false, ctrlKey: false, metaKey: false, shiftKey: false }
  expect(completeSelectedWorkspaceOnDelete(key, state, worktree.id, 'local')).toBe(true)
  expect(updateWorktreeMeta).toHaveBeenCalledWith(
    worktree.id,
    { workspaceStatus: 'completed' },
    { executionHostId: 'local' }
  )
  updateWorktreeMeta.mockClear()
  expect(
    completeSelectedWorkspaceOnDelete({ ...key, ctrlKey: true }, state, worktree.id, 'local')
  ).toBe(false)
  expect(updateWorktreeMeta).not.toHaveBeenCalled()
})
