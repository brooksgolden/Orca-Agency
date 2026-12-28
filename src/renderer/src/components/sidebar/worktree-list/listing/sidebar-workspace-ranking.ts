import type { AppState } from '@/store/types'
import type { FolderWorkspace } from '../../../../../../shared/folder-workspaces/folder-workspace-types'
import type { Repo } from '../../../../../../shared/repository/repo-types'
import type { WorkspaceSortBy as SortBy } from '../../../../../../shared/workspace-view/workspace-row-sort'
import type { Worktree } from '../../../../../../shared/worktree/types'
import {
  getWorktreeHostIdentity,
  getWorktreeIdFromHostIdentity
} from '../../../../../../shared/worktree/host-qualified-identity'
import { parseWorkspaceKey } from '../../../../../../shared/workspace/identity/workspace-scope'
import { getFolderWorkspaceWorktree } from '../../../../../../shared/folder-workspaces/folder-workspace-worktree'
import { rankWorktreesForSort } from '../../../../../../shared/sidebar-list/sorting/smart-sort'
import { getIndexedAllWorktrees } from '@/store/slices/worktrees/listing/worktree-catalog-index'
import { withWorkspaceActivityStamps } from '@/store/slices/worktrees/session/workspace-activity-stamps'
import {
  selectFolderWorkspaces,
  selectWorktreesByRepo
} from '@/store/workspaces/catalog/workspace-record-fields'

/** Ranks git worktrees and folder workspaces together, so a folder sorts among the worktrees it competes with. */
export function rankSidebarWorkspaces(
  state: AppState,
  args: { sortBy: SortBy; latched: boolean; repoMap: Map<string, Repo>; now: number }
): { rankedIds: string[]; detectedLiveSmartSignal: boolean } {
  const worktrees = getIndexedAllWorktrees(selectWorktreesByRepo(state)).filter(
    (worktree) => !worktree.isArchived
  )
  const folderRows = (selectFolderWorkspaces(state) ?? [])
    .filter((folder) => !folder.isArchived)
    .map((folder) => getFolderWorkspaceWorktree(folder))
  const ranking = rankWorktreesForSort({
    worktrees: withWorkspaceActivityStamps([...worktrees, ...folderRows], state),
    sortBy: args.sortBy,
    latched: args.latched,
    repoMap: args.repoMap,
    now: args.now,
    sources: {
      tabsByWorktree: state.tabsByWorktree,
      agentStatusByPaneKey: state.agentStatusByPaneKey,
      runtimePaneTitlesByTabId: state.runtimePaneTitlesByTabId,
      ptyIdsByTabId: state.ptyIdsByTabId,
      migrationUnsupportedByPtyId: state.migrationUnsupportedByPtyId,
      terminalLayoutsByTabId: state.terminalLayoutsByTabId,
      attentionForWorktree: (worktree, now) =>
        state.agentStatusByPaneKey.projection.attention(worktree.id, worktree.lastActivityAt, now),
      hasFreshAttributedStatus: () => state.agentStatusByPaneKey.projection.hasFreshEvidence()
    }
  })
  return {
    // Why host identity: same-id copies on two machines are separate cards with their own ranks.
    rankedIds: ranking.sorted.map(getWorktreeHostIdentity),
    detectedLiveSmartSignal: ranking.detectedLiveSmartSignal
  }
}

const unarchivedCounts = new WeakMap<readonly FolderWorkspace[], number>()

/** Cached per list because store selectors run on every store change. */
export function countUnarchivedFolderWorkspaces(
  folders: readonly FolderWorkspace[] | undefined
): number {
  if (!folders) {
    return 0
  }
  let count = unarchivedCounts.get(folders)
  if (count === undefined) {
    count = folders.filter((folder) => !folder.isArchived).length
    unarchivedCounts.set(folders, count)
  }
  return count
}

/** True for a folder workspace's identity; those ranks steer lane order but are never persisted. */
export function isFolderWorkspaceIdentity(identity: string): boolean {
  return parseWorkspaceKey(getWorktreeIdFromHostIdentity(identity))?.type === 'folder'
}

/** Orders lane rows by rank; a row with no rank (just created) goes first. Undefined when the sort has no rank. */
export function buildLaneRankComparator(
  rankedIds: readonly string[],
  sortBy: SortBy
): ((a: Worktree, b: Worktree) => number) | undefined {
  if (sortBy === 'manual' || sortBy === 'repo') {
    return undefined
  }
  const rankByIdentity = new Map(rankedIds.map((identity, index) => [identity, index]))
  const rankOf = (worktree: Worktree): number =>
    rankByIdentity.get(getWorktreeHostIdentity(worktree)) ?? -1
  return (a, b) => rankOf(a) - rankOf(b)
}
