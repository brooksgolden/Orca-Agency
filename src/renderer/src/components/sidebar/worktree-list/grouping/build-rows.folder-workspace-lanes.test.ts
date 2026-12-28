import { describe, expect, it } from 'vitest'
import { buildRows } from './build-rows.test-fixture'
import { getFolderWorkspaceLaneKey } from '../../../../../../shared/sidebar-list/folders/folder-workspace-lanes'
import { getPRLaneKey } from '../../../../../../shared/workspace-view/workspace-pr-groups'
import { getPRGroupKey } from './pr-group-key'
import { getRenderRowKey } from '../listing/render-row'
import type { Row, WorktreeGroupBy } from '../../../../../../shared/sidebar-list/row-types'
import { repo, worktree } from './worktree-list-groups-test-fixtures'
import type { FolderWorkspace } from '../../../../../../shared/folder-workspaces/folder-workspace-types'
import type { ProjectGroup } from '../../../../../../shared/project/groups/project-group-types'
import type { Repo } from '../../../../../../shared/repository/repo-types'
import type { ExecutionHostId } from '../../../../../../shared/execution-host/execution-host'
import { buildWorktreeComparator } from '../../../../../../shared/sidebar-list/sorting/smart-sort'
import { getFolderWorkspaceHostIdentity } from '../../../../../../shared/folder-workspaces/folder-workspace-worktree'
import { getWorktreeHostIdentity } from '../../../../../../shared/worktree/host-qualified-identity'
import { buildLaneRankComparator } from '../listing/sidebar-workspace-ranking'

const GROUP: ProjectGroup = {
  id: 'group-1',
  name: 'Multi-repo Group',
  parentPath: '/tmp/parent',
  parentGroupId: null,
  createdFrom: 'folder-scan',
  tabOrder: 0,
  isCollapsed: false,
  color: null,
  createdAt: 1,
  updatedAt: 1
}

function makeFolderWorkspace(overrides: Partial<FolderWorkspace> = {}): FolderWorkspace {
  return {
    id: 'fw-1',
    projectGroupId: GROUP.id,
    name: 'Folder workspace',
    folderPath: '/tmp/parent',
    linkedTask: null,
    comment: '',
    isArchived: false,
    isUnread: false,
    isPinned: false,
    sortOrder: 1,
    lastActivityAt: 1,
    createdAt: 1,
    updatedAt: 1,
    workspaceStatus: 'in-progress',
    ...overrides
  }
}

const GROUPED_REPO: Repo = { ...repo, projectGroupId: GROUP.id }

function buildSidebarRows(options: {
  groupBy: WorktreeGroupBy
  folderWorkspaces?: readonly FolderWorkspace[]
  projectGroups?: readonly ProjectGroup[]
  worktrees?: (typeof worktree)[]
  collapsedGroups?: Set<string>
  laneComparator?: Parameters<typeof buildRows>[22]
}): Row[] {
  const worktrees = options.worktrees ?? [worktree]
  return buildRows(
    options.groupBy,
    worktrees,
    new Map([[GROUPED_REPO.id, GROUPED_REPO]]),
    null,
    options.collapsedGroups ?? new Set<string>(),
    undefined,
    undefined,
    'manual',
    {},
    new Map(worktrees.map((entry) => [entry.id, entry])),
    false,
    undefined,
    options.projectGroups ?? [GROUP],
    new Set(),
    new Map(),
    new Map(),
    [],
    undefined,
    options.folderWorkspaces ?? [makeFolderWorkspace()],
    undefined,
    undefined,
    undefined,
    options.laneComparator
  )
}

function folderRows(rows: Row[]): Extract<Row, { type: 'folder-workspace' }>[] {
  return rows.filter(
    (row): row is Extract<Row, { type: 'folder-workspace' }> => row.type === 'folder-workspace'
  )
}

const ALL_GROUP_BY: WorktreeGroupBy[] = ['repo', 'workspace-status', 'pr-status', 'none']

it('interleaves Done folders and Git worktrees by activity instead of manual order', () => {
  const rows = buildSidebarRows({
    groupBy: 'workspace-status',
    worktrees: [{ ...worktree, workspaceStatus: 'completed', lastActivityAt: 20 }],
    folderWorkspaces: [
      makeFolderWorkspace({
        id: 'old',
        workspaceStatus: 'completed',
        lastActivityAt: 10,
        sortOrder: 100
      }),
      makeFolderWorkspace({
        id: 'recent',
        workspaceStatus: 'completed',
        lastActivityAt: 30,
        sortOrder: 0
      })
    ],
    laneComparator: buildWorktreeComparator('recent', new Map(), Date.now(), new Map())
  })
  expect(
    rows.flatMap((row) =>
      row.type === 'item'
        ? [row.worktree.id]
        : row.type === 'folder-workspace'
          ? [row.folderWorkspace.id]
          : []
    )
  ).toEqual(['recent', worktree.id, 'old'])
})

it('interleaves In progress folders and Git worktrees by activity', () => {
  const rows = buildSidebarRows({
    groupBy: 'workspace-status',
    worktrees: [{ ...worktree, workspaceStatus: 'in-progress', lastActivityAt: 20 }],
    folderWorkspaces: [
      makeFolderWorkspace({ id: 'old', lastActivityAt: 10, sortOrder: 100 }),
      makeFolderWorkspace({ id: 'recent', lastActivityAt: 30, sortOrder: 0 })
    ],
    laneComparator: buildWorktreeComparator('recent', new Map(), Date.now(), new Map())
  })
  expect(
    rows.flatMap((row) =>
      row.type === 'item'
        ? [row.worktree.id]
        : row.type === 'folder-workspace'
          ? [row.folderWorkspace.id]
          : []
    )
  ).toEqual(['recent', worktree.id, 'old'])
})

describe('folder workspaces render under every Group by mode', () => {
  // Non-repo modes exercise the fix; repo mode guards existing behavior.
  for (const groupBy of ALL_GROUP_BY) {
    it(`emits the folder-workspace row when groupBy is ${groupBy}`, () => {
      expect(folderRows(buildSidebarRows({ groupBy }))).toHaveLength(1)
    })
  }

  it('does not duplicate the row under repo grouping', () => {
    const rows = buildSidebarRows({ groupBy: 'repo' })
    expect(folderRows(rows).map((row) => row.key)).toEqual(['folder-workspace:local|folder:fw-1'])
  })

  it('keys the same folder id on two hosts apart, as the desktop draws them', () => {
    const folders = [
      makeFolderWorkspace(),
      makeFolderWorkspace({ executionHostId: 'runtime:env-1', connectionId: null }),
      makeFolderWorkspace({ connectionId: 'gpu-vm' })
    ]
    const rows = folderRows(buildSidebarRows({ groupBy: 'none', folderWorkspaces: folders }))
    expect(new Set(rows.map((row) => row.key))).toEqual(
      new Set([
        'folder-workspace:local|folder:fw-1',
        'folder-workspace:runtime:env-1|folder:fw-1',
        'folder-workspace:ssh:gpu-vm|folder:fw-1'
      ])
    )
    expect(rows.map(getRenderRowKey)).toEqual(rows.map((row) => row.key))
  })
})

describe('a folder workspace can be the only member of a lane', () => {
  it('creates its status lane with no worktrees present', () => {
    const rows = buildSidebarRows({ groupBy: 'workspace-status', worktrees: [] })
    expect(folderRows(rows)).toHaveLength(1)
    const header = rows.find((row) => row.type === 'header')
    expect(header).toBeDefined()
    expect(header && 'count' in header ? header.count : null).toBe(1)
  })

  it('renders in flat mode with no worktrees present', () => {
    const rows = buildSidebarRows({ groupBy: 'none', worktrees: [] })
    expect(folderRows(rows)).toHaveLength(1)
  })
})

describe('lane assignment', () => {
  it('routes to the same PR lane as a worktree with no PR', () => {
    const laneKey = getFolderWorkspaceLaneKey(
      { folderWorkspace: makeFolderWorkspace(), projectGroup: GROUP },
      'pr-status',
      []
    )
    const noPrWorktreeLane = getPRLaneKey(
      getPRGroupKey(worktree, new Map([[GROUPED_REPO.id, GROUPED_REPO]]), null)
    )
    expect(laneKey).toBe(noPrWorktreeLane)
  })
})

describe('ordering', () => {
  const ordered = [
    makeFolderWorkspace({ id: 'fw-low', name: 'Low', sortOrder: 1 }),
    makeFolderWorkspace({ id: 'fw-high', name: 'High', sortOrder: 9 })
  ]

  // Both emitters are covered: grouped lanes and the separate flat-mode path.
  for (const groupBy of ['workspace-status', 'none'] as WorktreeGroupBy[]) {
    it(`orders by manualOrder then sortOrder under ${groupBy}`, () => {
      const rows = buildSidebarRows({ groupBy, folderWorkspaces: ordered })
      expect(folderRows(rows).map((row) => row.folderWorkspace.id)).toEqual(['fw-high', 'fw-low'])
    })

    it(`prefers manualOrder over sortOrder under ${groupBy}`, () => {
      const rows = buildSidebarRows({
        groupBy,
        folderWorkspaces: [
          makeFolderWorkspace({ id: 'fw-low', name: 'Low', sortOrder: 9, manualOrder: 1 }),
          makeFolderWorkspace({ id: 'fw-high', name: 'High', sortOrder: 1, manualOrder: 9 })
        ]
      })
      expect(folderRows(rows).map((row) => row.folderWorkspace.id)).toEqual(['fw-high', 'fw-low'])
    })
  }
})

describe('membership is decided once, not per mode', () => {
  // Pair this negative case with a positive non-repo case so missing folder rows cannot pass vacuously.
  it('renders nothing when the owning project group is not visible', () => {
    const rows = buildSidebarRows({ groupBy: 'workspace-status', projectGroups: [] })
    expect(folderRows(rows)).toHaveLength(0)
  })

  it('renders under a non-repo mode when the owning group is visible', () => {
    const rows = buildSidebarRows({ groupBy: 'workspace-status' })
    expect(folderRows(rows)).toHaveLength(1)
  })

  it('keeps archived folder workspaces behaving identically in every mode', () => {
    const archived = [makeFolderWorkspace({ isArchived: true })]
    const counts = ALL_GROUP_BY.map(
      (groupBy) => folderRows(buildSidebarRows({ groupBy, folderWorkspaces: archived })).length
    )
    // Keep archive handling consistent across modes; none currently filters folder workspaces by isArchived.
    expect(counts).toEqual([1, 1, 1, 1])
  })
})

describe('host bookkeeping for lanes containing folder workspaces', () => {
  const SSH_HOST = 'ssh:target-1' as ExecutionHostId

  it('scopes a collapsed folder-only lane header to its host', () => {
    const sshGroup: ProjectGroup = { ...GROUP, connectionId: 'target-1' }
    const rows = buildRows(
      'workspace-status',
      [],
      new Map(),
      null,
      new Set(['workspace-status:in-progress']),
      undefined,
      undefined,
      'manual',
      {},
      new Map(),
      false,
      undefined,
      [sshGroup],
      new Set(),
      new Map(),
      new Map(),
      [],
      undefined,
      [makeFolderWorkspace()]
    )
    const header = rows.find((row) => row.type === 'header')
    expect(header).toBeDefined()
    const counts = header && 'hostWorktreeCounts' in header ? header.hostWorktreeCounts : undefined
    expect(counts).toBeDefined()
    expect(counts?.get(SSH_HOST)).toBe(1)
  })

  it('gives a folder-only host an explicit empty id array', () => {
    const sshGroup: ProjectGroup = { ...GROUP, connectionId: 'target-1' }
    const rows = buildRows(
      'workspace-status',
      [],
      new Map(),
      null,
      new Set(),
      undefined,
      undefined,
      'manual',
      {},
      new Map(),
      false,
      undefined,
      [sshGroup],
      new Set(),
      new Map(),
      new Map(),
      [],
      undefined,
      [makeFolderWorkspace()]
    )
    const header = rows.find((row) => row.type === 'header')
    const ids = header && 'hostWorktreeIds' in header ? header.hostWorktreeIds : undefined
    // Publish the empty host key or host-section fallback will leak the global worktree IDs.
    expect(ids?.has(SSH_HOST)).toBe(true)
    expect(ids?.get(SSH_HOST)).toEqual([])
  })
})

describe('lane rank comparator', () => {
  const FOLDER_IDENTITY = getFolderWorkspaceHostIdentity(makeFolderWorkspace())
  const laneWorktree = { ...worktree, workspaceStatus: 'in-progress' as const, lastActivityAt: 20 }
  const WORKTREE_IDENTITY = getWorktreeHostIdentity(laneWorktree)
  const idsOf = (rows: Row[]): string[] =>
    rows.flatMap((row) =>
      row.type === 'item'
        ? [row.worktree.id]
        : row.type === 'folder-workspace'
          ? [row.folderWorkspace.id]
          : []
    )

  for (const groupBy of ['workspace-status', 'pr-status', 'none'] as WorktreeGroupBy[]) {
    it(`interleaves a folder with a worktree by rank under ${groupBy}`, () => {
      const rows = buildSidebarRows({
        groupBy,
        worktrees: [laneWorktree],
        laneComparator: buildLaneRankComparator([FOLDER_IDENTITY, WORKTREE_IDENTITY], 'smart')
      })
      expect(idsOf(rows)).toEqual(['fw-1', worktree.id])
    })

    it(`keeps the worktree first when the rank puts it first under ${groupBy}`, () => {
      const rows = buildSidebarRows({
        groupBy,
        worktrees: [laneWorktree],
        laneComparator: buildLaneRankComparator([WORKTREE_IDENTITY, FOLDER_IDENTITY], 'smart')
      })
      expect(idsOf(rows)).toEqual([worktree.id, 'fw-1'])
    })

    it(`keeps folders after worktrees without a comparator under ${groupBy}`, () => {
      expect(idsOf(buildSidebarRows({ groupBy, worktrees: [laneWorktree] }))).toEqual([
        worktree.id,
        'fw-1'
      ])
    })
  }

  it('never reorders the pinned section', () => {
    const pinnedA = { ...laneWorktree, id: 'pin-a', isPinned: true, lastActivityAt: 10 }
    const pinnedB = { ...laneWorktree, id: 'pin-b', isPinned: true, lastActivityAt: 20 }
    const withoutComparator = buildSidebarRows({
      groupBy: 'workspace-status',
      worktrees: [pinnedA, pinnedB],
      folderWorkspaces: []
    })
    const withComparator = buildSidebarRows({
      groupBy: 'workspace-status',
      worktrees: [pinnedA, pinnedB],
      folderWorkspaces: [],
      laneComparator: buildLaneRankComparator(
        [getWorktreeHostIdentity(pinnedB), getWorktreeHostIdentity(pinnedA)],
        'smart'
      )
    })
    expect(idsOf(withComparator)).toEqual(idsOf(withoutComparator))
    expect(idsOf(withComparator).slice(0, 2)).toEqual(['pin-a', 'pin-b'])
  })

  it('leaves repo grouping in its project order', () => {
    const rows = buildSidebarRows({
      groupBy: 'repo',
      worktrees: [laneWorktree],
      laneComparator: buildLaneRankComparator([FOLDER_IDENTITY, WORKTREE_IDENTITY], 'smart')
    })
    expect(rows).toEqual(buildSidebarRows({ groupBy: 'repo', worktrees: [laneWorktree] }))
  })
})
