import { describe, expect, it } from 'vitest'
import type { AppState } from '@/store/types'
import type { FolderWorkspace } from '../../../../../../shared/folder-workspaces/folder-workspace-types'
import type { Worktree } from '../../../../../../shared/worktree/types'
import {
  getWorktreeHostIdentity,
  getWorktreeIdFromHostIdentity
} from '../../../../../../shared/worktree/host-qualified-identity'
import { buildLaneRankComparator, rankSidebarWorkspaces } from './sidebar-workspace-ranking'

const NOW = 1_800_000_000_000
const DAY_MS = 86_400_000

function worktree(id: string, lastActivityAt: number): Worktree {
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
    sortOrder: 0,
    lastActivityAt,
    createdAt: lastActivityAt,
    workspaceStatus: 'in-progress'
  }
}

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

function stateWith(worktrees: Worktree[], folders: FolderWorkspace[]): AppState {
  return {
    worktreesByRepo: { repo: worktrees },
    folderWorkspaces: folders,
    tabsByWorktree: {},
    ptyIdsByTabId: {},
    runtimePaneTitlesByTabId: {},
    worktreeActivityStamps: { table: { byKey: new Map() } },
    folderActivityStamps: { table: { byKey: new Map() } },
    agentStatusByPaneKey: {
      projection: {
        hasFreshEvidence: () => false,
        attention: () => ({ cls: 5, attentionTimestamp: 0 })
      }
    }
  } as unknown as AppState
}

function rankedWorkspaceIds(state: AppState, sortBy: 'smart' | 'recent'): string[] {
  return rankSidebarWorkspaces(state, {
    sortBy,
    // Why latched: a live signal keeps Smart on its warm comparator, the path the mounted list uses.
    latched: true,
    repoMap: new Map(),
    now: NOW
  }).rankedIds.map(getWorktreeIdFromHostIdentity)
}

describe('rankSidebarWorkspaces', () => {
  it('ranks a new active folder above a 90-day-old worktree under Smart', () => {
    const state = stateWith([worktree('old', NOW - 90 * DAY_MS)], [folder('fw-new', NOW - 1000)])
    expect(rankedWorkspaceIds(state, 'smart')).toEqual(['folder:fw-new', 'old'])
  })

  it('ranks an old folder below a recent worktree under Smart', () => {
    const state = stateWith([worktree('recent', NOW - 1000)], [folder('fw-old', NOW - 90 * DAY_MS)])
    expect(rankedWorkspaceIds(state, 'smart')).toEqual(['recent', 'folder:fw-old'])
  })

  it('leaves archived folders out of the ranking', () => {
    const archived = { ...folder('fw-archived', NOW), isArchived: true }
    const state = stateWith([worktree('old', NOW - DAY_MS)], [archived])
    expect(rankedWorkspaceIds(state, 'recent')).toEqual(['old'])
  })
})

describe('buildLaneRankComparator', () => {
  const ranked = [getWorktreeHostIdentity(worktree('recent', NOW))]

  it('returns undefined for manual and repo sorts', () => {
    expect(buildLaneRankComparator(ranked, 'manual')).toBeUndefined()
    expect(buildLaneRankComparator(ranked, 'repo')).toBeUndefined()
  })

  it('orders rows by their rank index', () => {
    const comparator = buildLaneRankComparator(
      [getWorktreeHostIdentity(worktree('b', NOW)), getWorktreeHostIdentity(worktree('a', NOW))],
      'smart'
    )
    const rows = [worktree('a', NOW), worktree('b', NOW)]
    expect([...rows].sort(comparator).map((row) => row.id)).toEqual(['b', 'a'])
  })

  it('puts a row with no rank first, since it was just created', () => {
    const comparator = buildLaneRankComparator(ranked, 'smart')
    const rows = [worktree('recent', NOW), worktree('brand-new', NOW)]
    expect([...rows].sort(comparator).map((row) => row.id)).toEqual(['brand-new', 'recent'])
  })

  it('treats two unranked rows as equal, keeping their order', () => {
    const comparator = buildLaneRankComparator(ranked, 'smart')
    expect(comparator?.(worktree('x', NOW), worktree('y', NOW))).toBe(0)
  })
})
