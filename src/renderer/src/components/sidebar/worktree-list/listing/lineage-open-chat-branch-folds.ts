import { useMemo } from 'react'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import type { ExecutionHostId } from '../../../../../../shared/execution-host/execution-host'
import { renderSidebarFeedRows } from '../../../../../../shared/sidebar-list/feed/sidebar-feed-rows'
import {
  composeWorktreeHostIdentity,
  getWorktreeIdFromHostIdentity
} from '../../../../../../shared/worktree/host-qualified-identity'
import { lineageIdentities } from '../../../../../../shared/sidebar-list/worktree-lineage-range'
import { foldEveryLineageGroup } from '../../../../../../shared/sidebar-list/lineage/fold-lineage-groups'
import { isOpenChatBranchesEnabled } from '../../workspace-card/activity/worktree-open-chat-branches'
import type { RenderRow } from './render-row'
import type { LineageRowProjection } from './lineage-row-projection'

type FeedRowsArgs = Parameters<typeof renderSidebarFeedRows>

/** The rendered feed rows, with every lineage group folded when open chats are branches. */
export function useBranchFoldedFeedRows(
  planned: FeedRowsArgs[0],
  view: FeedRowsArgs[1],
  collapsed: Set<string>,
  hostDragActive: FeedRowsArgs[3]
) {
  const openChatsAsBranches = useAppStoreKey('settings', isOpenChatBranchesEnabled)
  return useMemo(
    () =>
      renderSidebarFeedRows(
        planned,
        view,
        openChatsAsBranches
          ? foldEveryLineageGroup(planned.plan.occurrencePlan, collapsed)
          : collapsed,
        hostDragActive
      ),
    [openChatsAsBranches, planned, view, collapsed, hostDragActive]
  )
}

/** A collapsed row whose folded descendants include the active workspace, which has no row of its own. */
function foldsActiveWorkspace(
  row: RenderRow,
  activeWorktreeId: string,
  activeWorkspaceExecutionHostId: ExecutionHostId | null
): boolean {
  if (row.type !== 'item' && row.type !== 'folder-workspace') {
    return false
  }
  if (row.lineageCollapsed !== true || !row.lineageDescendantIdentities) {
    return false
  }
  const activeIdentity = activeWorkspaceExecutionHostId
    ? composeWorktreeHostIdentity(activeWorkspaceExecutionHostId, activeWorktreeId)
    : null
  for (const identity of lineageIdentities(row.lineageDescendantIdentities)) {
    if (
      activeIdentity
        ? identity === activeIdentity
        : getWorktreeIdFromHostIdentity(identity) === activeWorktreeId
    ) {
      return true
    }
  }
  return false
}

/** Adds the family root of every folded parent that stands in for the active child. */
export function addFoldedActiveFamilyRoots(
  roots: Set<number>,
  rows: readonly RenderRow[],
  projection: LineageRowProjection,
  activeWorktreeId: string,
  activeWorkspaceExecutionHostId: ExecutionHostId | null
): void {
  rows.forEach((row, index) => {
    if (foldsActiveWorkspace(row, activeWorktreeId, activeWorkspaceExecutionHostId)) {
      roots.add(projection.frames[index].root)
    }
  })
}
