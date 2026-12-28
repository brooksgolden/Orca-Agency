import type { RefObject } from 'react'
import type { DragEndEvent } from '@dnd-kit/core'
import type { useAppStore } from '../../../store/index'
import type { TabDragActivationSnapshot } from '../../../store/slices/tabs/tabs-slice-contract'
import { mirrorWebRuntimeTabMove } from '../../../runtime/web-session-tabs-sync/placement/web-runtime-tab-move-mirror'
import type { HoveredTabInsertion } from './tab-insertion'
import { resolveSourceGroupRestoreOnDrop } from './tab-drag-preview-target'
import type { TabGroupPanelGeometrySnapshot } from './tab-group-panel-split-target'
import type { TabDragItemData } from './tab-drag-data'
import {
  dropTabThroughLayoutOwner,
  reorderTabInGroup,
  type TabDrop
} from '../../../runtime/workspace-layout/commands/tab-group-layout-owner-commands'
import {
  holdTabDropThroughLayoutOwner,
  type HeldTabDragEnd
} from '../../../runtime/workspace-layout/commands/tab-drag-layout-owner-hold'
import { moveTabToGroup } from '../../tab-bar/pane-actions/tab-move-to-pane-column'
import { resolveTabDragDrop } from './tab-drag-drop-resolve'
export { resolveTabDragDrop } from './tab-drag-drop-resolve'

type AppState = ReturnType<typeof useAppStore.getState>

export type ResolvedTabDragDrop = {
  activeData: TabDragItemData
  targetGroupId: string
  drop: TabDrop
}

/** Resolve the drag-end event into a concrete split, reorder, or cross-group move; null on no-op. */

/** Send a main-owned drag drop and hold drag-end state until its frame flushes; null if not held. */
export function tryHoldMainOwnedTabDragDrop({
  event,
  worktreeId,
  dragGeometryRef,
  hoveredTabInsertion,
  snapshot,
  onFrame,
  onSettled
}: {
  event: DragEndEvent
  worktreeId: string
  dragGeometryRef: RefObject<TabGroupPanelGeometrySnapshot | null>
  hoveredTabInsertion?: HoveredTabInsertion | null
  snapshot: TabDragActivationSnapshot | null
  onFrame: () => void
  onSettled: HeldTabDragEnd['onSettled']
}): { resolved: ResolvedTabDragDrop; cancelWait: () => void } | null {
  const resolved = resolveTabDragDrop({ event, worktreeId, dragGeometryRef, hoveredTabInsertion })
  if (!resolved) {
    return null
  }
  const cancelWait = holdTabDropThroughLayoutOwner(worktreeId, resolved.drop, {
    snapshot,
    onFrame,
    onSettled
  })
  return cancelWait ? { resolved, cancelWait } : null
}

/** Commit splits/reorders/moves through the layout owner or window path, then finish or restore the drag snapshot. */
export function commitTabDragDrop({
  event,
  worktreeId,
  dragGeometryRef,
  hoveredTabInsertion,
  dropUnifiedTab,
  finishDrag
}: {
  event: DragEndEvent
  worktreeId: string
  dragGeometryRef: RefObject<TabGroupPanelGeometrySnapshot | null>
  hoveredTabInsertion?: HoveredTabInsertion | null
  dropUnifiedTab: AppState['dropUnifiedTab']
  finishDrag: (restoreSnapshot: boolean, activeData?: TabDragItemData) => void
}): void {
  const resolved = resolveTabDragDrop({ event, worktreeId, dragGeometryRef, hoveredTabInsertion })
  if (!resolved) {
    finishDrag(true)
    return
  }

  const { activeData, targetGroupId, drop } = resolved
  let shouldRestorePreDragActivation = true

  if (drop.kind === 'split') {
    // End the drag now; main’s answer draws the requested pane placement.
    if (dropTabThroughLayoutOwner(worktreeId, drop)) {
      finishDrag(true)
      return
    }
    const moved = dropUnifiedTab(drop.tabId, {
      groupId: drop.groupId,
      splitDirection: drop.direction
    })
    if (moved) {
      shouldRestorePreDragActivation = false
      mirrorWebRuntimeTabMove({
        kind: 'split',
        worktreeId,
        tabId: drop.tabId,
        targetGroupId: drop.groupId,
        splitDirection: drop.direction
      })
    }
    finishDrag(
      shouldRestorePreDragActivation,
      resolveSourceGroupRestoreOnDrop(activeData, targetGroupId, shouldRestorePreDragActivation)
    )
    return
  }

  if (drop.kind === 'reorder') {
    if (reorderTabInGroup(worktreeId, drop)) {
      finishDrag(true)
      return
    }
    finishDrag(
      shouldRestorePreDragActivation,
      resolveSourceGroupRestoreOnDrop(activeData, targetGroupId, shouldRestorePreDragActivation)
    )
    return
  }

  const moved = moveTabToGroup(
    {
      worktreeId,
      unifiedTabId: drop.tabId,
      groupId: drop.groupId,
      ...(drop.index === undefined ? {} : { index: drop.index })
    },
    dropUnifiedTab
  )
  if (moved === 'owner') {
    finishDrag(true)
    return
  }
  if (moved) {
    shouldRestorePreDragActivation = false
  }
  finishDrag(
    shouldRestorePreDragActivation,
    resolveSourceGroupRestoreOnDrop(activeData, targetGroupId, shouldRestorePreDragActivation)
  )
}
