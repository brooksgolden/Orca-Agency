import type { ExecutionHostId } from '../../../../../../shared/execution-host/execution-host'
import {
  composeWorktreeHostIdentity,
  getWorktreeIdFromHostIdentity
} from '../../../../../../shared/worktree/host-qualified-identity'
import { addFoldedActiveFamilyRoots } from './lineage-open-chat-branch-folds'
import type { RenderRow } from './render-row'
import type { LineageRowProjection } from './lineage-row-projection'

const EMPTY_ACTIVE_FAMILY_ROOTS: ReadonlySet<number> = new Set()

function hasHiddenLineageChildren(row: RenderRow): boolean {
  return (row.type === 'item' || row.type === 'folder-workspace') && row.lineageCollapsed === true
}

export function getActiveFamilyRoots(
  rows: readonly RenderRow[],
  projection: LineageRowProjection,
  activeWorktreeId: string | null,
  activeWorkspaceExecutionHostId: ExecutionHostId | null,
  openChatsAsBranches = false
): ReadonlySet<number> {
  if (!activeWorktreeId || !projection.hasAnyLineageFamily) {
    return EMPTY_ACTIVE_FAMILY_ROOTS
  }
  const roots = new Set<number>()
  const addRoots = (occurrences: readonly number[]) => {
    for (const index of occurrences) {
      const root = projection.frames[index].root
      // A collapsed family paints its root too: the band keeps the card's own background from
      // handing back and forth when the children are shown or hidden.
      if (projection.frames[root].end > root || hasHiddenLineageChildren(rows[root])) {
        roots.add(root)
      }
    }
  }
  if (activeWorkspaceExecutionHostId) {
    addRoots(
      projection.occurrencesByIdentity.get(
        composeWorktreeHostIdentity(activeWorkspaceExecutionHostId, activeWorktreeId)
      ) ?? []
    )
  } else {
    for (const [identity, occurrences] of projection.occurrencesByIdentity) {
      if (getWorktreeIdFromHostIdentity(identity) === activeWorktreeId) {
        addRoots(occurrences)
      }
    }
  }
  if (openChatsAsBranches) {
    // Why: open chats as branches folds the active child into its parent row, which then stands in for it.
    addFoldedActiveFamilyRoots(
      roots,
      rows,
      projection,
      activeWorktreeId,
      activeWorkspaceExecutionHostId
    )
  }
  return roots
}
