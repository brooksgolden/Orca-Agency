// @vitest-environment happy-dom
import { renderHook, cleanup } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { FolderWorkspace } from '../../../../../../shared/folder-workspaces/folder-workspace-types'
import type { Worktree } from '../../../../../../shared/worktree/types'
import { getWorktreeIdFromHostIdentity } from '../../../../../../shared/worktree/host-qualified-identity'
import { persistWorktreeSortOrderByHost } from '../../../../lib/workspace/persistence/worktree-sort-order-persistence'
import { useSidebarWorktreeSortOrder } from './use-sort-order'

const state = vi.hoisted(() => {
  const worktreesByRepo: Record<string, Worktree[]> = {}
  return {
    sortEpoch: 0,
    worktreesByRepo,
    folderWorkspaces: [] as FolderWorkspace[],
    tabsByWorktree: {},
    ptyIdsByTabId: {},
    worktreeActivityStamps: { table: { byKey: new Map<string, number>() } },
    folderActivityStamps: { table: { byKey: new Map<string, number>() } },
    agentStatusByPaneKey: {
      projection: {
        hasFreshEvidence: (): boolean => false,
        attention: () => ({ cls: 5, attentionTimestamp: 0 })
      }
    }
  }
})
vi.mock('@/store', () => ({
  useAppStore: Object.assign((selector: (value: typeof state) => unknown) => selector(state), {
    getState: () => state,
    subscribe: () => () => undefined
  })
}))
vi.mock('../../../../diagnostics/telemetry/telemetry', () => ({ track: vi.fn() }))
vi.mock('../../../../lib/workspace/persistence/worktree-sort-order-persistence', () => ({
  persistWorktreeSortOrderByHost: vi.fn()
}))

afterEach(cleanup)

function workspace(id: string, lastActivityAt: number, sortOrder: number): Worktree {
  return {
    id,
    repoId: 'repo',
    path: `/repo/${id}`,
    branch: id,
    head: '',
    isBare: false,
    isMainWorktree: false,
    linkedIssue: null,
    linkedPR: null,
    linkedLinearIssue: null,
    isArchived: false,
    comment: '',
    isUnread: false,
    isPinned: false,
    displayName: id,
    sortOrder,
    lastActivityAt,
    workspaceStatus: 'completed'
  }
}

describe('status sorting before terminal startup', () => {
  it('sorts Done by recency immediately on enabling status grouping', () => {
    const old = workspace('old', Date.now() - 86_400_000, 100)
    const recent = workspace('recent', Date.now() - 1000, 0)
    state.worktreesByRepo = { repo: [old, recent] }
    const repoMap = new Map()
    const { result, rerender } = renderHook(
      ({ sortBy }: { sortBy: 'smart' | 'recent' }) =>
        useSidebarWorktreeSortOrder({
          repoMap,
          sortBy
        }),
      { initialProps: { sortBy: 'smart' } }
    )
    expect(result.current.map(getWorktreeIdFromHostIdentity)).toEqual(['old', 'recent'])
    rerender({ sortBy: 'recent' })
    expect(result.current.map(getWorktreeIdFromHostIdentity)).toEqual(['recent', 'old'])
    rerender({ sortBy: 'smart' })
    expect(result.current.map(getWorktreeIdFromHostIdentity)).toEqual(['old', 'recent'])
  })
})

function folder(id: string, lastActivityAt: number): FolderWorkspace {
  return {
    id,
    projectGroupId: 'group-1',
    name: id,
    folderPath: `/parent/${id}`,
    linkedTask: null,
    comment: '',
    isArchived: false,
    isUnread: false,
    isPinned: false,
    sortOrder: 0,
    lastActivityAt,
    createdAt: lastActivityAt,
    updatedAt: lastActivityAt,
    workspaceStatus: 'in-progress'
  }
}

describe('folder workspaces in the settled sort order', () => {
  it('ranks folders among worktrees but persists only worktree ids', () => {
    vi.useFakeTimers()
    try {
      const now = Date.now()
      state.worktreesByRepo = { repo: [workspace('old', now - 90 * 86_400_000, 0)] }
      state.folderWorkspaces = [folder('fw-new', now)]
      state.agentStatusByPaneKey.projection.hasFreshEvidence = () => true
      const { result } = renderHook(() =>
        useSidebarWorktreeSortOrder({ repoMap: new Map(), sortBy: 'smart' })
      )
      expect(result.current.map(getWorktreeIdFromHostIdentity)).toEqual(['folder:fw-new', 'old'])
      vi.advanceTimersByTime(3_000)
      expect(persistWorktreeSortOrderByHost).toHaveBeenLastCalledWith(
        expect.anything(),
        ['old'],
        expect.anything()
      )
    } finally {
      vi.useRealTimers()
    }
  })

  it('re-ranks at once when a folder workspace is added, restored or archived', () => {
    const now = Date.now()
    state.worktreesByRepo = { repo: [workspace('old', now - 90 * 86_400_000, 0)] }
    state.folderWorkspaces = []
    state.agentStatusByPaneKey.projection.hasFreshEvidence = () => true
    const { result, rerender } = renderHook(() =>
      useSidebarWorktreeSortOrder({ repoMap: new Map(), sortBy: 'smart' })
    )
    expect(result.current.map(getWorktreeIdFromHostIdentity)).toEqual(['old'])
    state.folderWorkspaces = [{ ...folder('fw-new', now), isArchived: true }]
    rerender()
    expect(result.current.map(getWorktreeIdFromHostIdentity)).toEqual(['old'])
    state.folderWorkspaces = [folder('fw-new', now)]
    rerender()
    expect(result.current.map(getWorktreeIdFromHostIdentity)).toEqual(['folder:fw-new', 'old'])
    state.folderWorkspaces = [{ ...folder('fw-new', now), isArchived: true }]
    rerender()
    expect(result.current.map(getWorktreeIdFromHostIdentity)).toEqual(['old'])
  })
})
