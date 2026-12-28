import type { RefObject } from 'react'
import type { DragEndEvent } from '@dnd-kit/core'
import { useAppStore } from '../../../store/index'
import type { TabSplitDirection } from '../../../store/slices/tabs/tabs-slice-contract'
import {
  resolvePointerStripInsertion,
  resolveTabInsertion,
  type HoveredTabInsertion
} from './tab-insertion'
import { findTabGroupStripUnderPointer } from '../tab-group-strip-hit'
import { getDragPointer } from './tab-drag-pointer'
import {
  findTabGroupPanelUnderPointer,
  resolveActivePaneColumnSplitTarget,
  type TabGroupPanelGeometrySnapshot
} from './tab-group-panel-split-target'
import { isPaneDropData, isTabDragData } from './tab-drag-data'
import { displayedTabOrder } from '../../bots/bot-home-tab-order'
import {
  reorderWithinDisplayedOrder,
  storedIndexForDisplayedDrop
} from './tab-drop-displayed-order'
import type { ResolvedTabDragDrop } from './tab-drag-drop-commit'

export function resolveTabDragDrop({
  event,
  worktreeId,
  dragGeometryRef,
  hoveredTabInsertion
}: {
  event: DragEndEvent
  worktreeId: string
  dragGeometryRef: RefObject<TabGroupPanelGeometrySnapshot | null>
  hoveredTabInsertion?: HoveredTabInsertion | null
}): ResolvedTabDragDrop | null {
  const activeData = event.active.data.current
  const overData = event.over?.data.current

  if (!isTabDragData(activeData) || activeData.worktreeId !== worktreeId) {
    return null
  }

  const state = useAppStore.getState()
  const pointer = getDragPointer(event)
  const panelHit = pointer
    ? findTabGroupPanelUnderPointer(worktreeId, pointer, { geometry: dragGeometryRef.current })
    : null
  const stripHit = pointer ? findTabGroupStripUnderPointer(worktreeId, pointer) : null
  if (stripHit?.blocked) {
    return null
  }
  const stripOrder = (state.groupsByWorktree[worktreeId] ?? []).find(
    (group) => group.id === stripHit?.groupId
  )?.tabOrder
  const markedInsertion =
    resolvePointerStripInsertion(event, stripHit, pointer, stripOrder) ??
    (stripHit &&
    !stripHit.tabAtPointer &&
    !stripHit.lastTab &&
    hoveredTabInsertion?.groupId === stripHit.groupId
      ? hoveredTabInsertion
      : null)
  const paneColumnSplit = resolveActivePaneColumnSplitTarget({
    event,
    groupsByWorktree: state.groupsByWorktree,
    layoutByWorktree: state.layoutByWorktree,
    worktreeId,
    getDragPointer,
    geometry: dragGeometryRef.current
  })
  if (paneColumnSplit && !stripHit) {
    const direction: TabSplitDirection = paneColumnSplit.zone
    return {
      activeData,
      targetGroupId: paneColumnSplit.groupId,
      drop: {
        kind: 'split',
        tabId: activeData.unifiedTabId,
        groupId: paneColumnSplit.groupId,
        direction
      }
    }
  }

  if (pointer && !panelHit && !stripHit) {
    return null
  }
  const releaseOverTabInStrip = Boolean(
    stripHit &&
    pointer &&
    event.over &&
    isTabDragData(overData) &&
    overData.groupId === stripHit.groupId &&
    (!stripHit.tabAtPointer || stripHit.tabAtPointer.visibleTabId === overData.visibleTabId) &&
    pointer.x >= event.over.rect.left &&
    pointer.x <= event.over.rect.right &&
    pointer.y >= event.over.rect.top &&
    pointer.y <= event.over.rect.bottom
  )
  if (stripHit && !markedInsertion && !releaseOverTabInStrip) {
    if (stripHit.tabAtPointer || stripHit.lastTab) {
      return null
    }
    const group = (state.groupsByWorktree[worktreeId] ?? []).find(
      (entry) => entry.id === stripHit.groupId
    )
    if (!group) {
      return null
    }
    if (activeData.groupId === group.id) {
      const tabOrder = group.tabOrder.filter((id) => id !== activeData.unifiedTabId)
      tabOrder.push(activeData.unifiedTabId)
      if (tabOrder.every((id, index) => id === group.tabOrder[index])) {
        return null
      }
      return {
        activeData,
        targetGroupId: group.id,
        drop: { kind: 'reorder', tabId: activeData.unifiedTabId, groupId: group.id, tabOrder }
      }
    }
    return {
      activeData,
      targetGroupId: group.id,
      drop: {
        kind: 'move',
        tabId: activeData.unifiedTabId,
        groupId: group.id,
        index: group.tabOrder.length
      }
    }
  }
  if (pointer && !stripHit && panelHit) {
    if (activeData.groupId === panelHit.groupId) {
      return null
    }
    return {
      activeData,
      targetGroupId: panelHit.groupId,
      drop: { kind: 'move', tabId: activeData.unifiedTabId, groupId: panelHit.groupId }
    }
  }
  const insertion = markedInsertion ?? resolveTabInsertion(event, isTabDragData, getDragPointer)
  if (insertion) {
    const groups = state.groupsByWorktree[worktreeId] ?? []
    const targetGroup = groups.find((group) => group.id === insertion.groupId)
    if (!targetGroup || insertion.unifiedTabId === activeData.unifiedTabId) {
      return null
    }

    // The bar draws a bot's Home first wherever it is stored, so the drop index follows what is drawn.
    const displayedOrder = displayedTabOrder(
      targetGroup.tabOrder,
      (state.unifiedTabsByWorktree[worktreeId] ?? []).filter(
        (tab) => tab.groupId === targetGroup.id
      ),
      worktreeId
    )

    if (activeData.groupId === insertion.groupId) {
      const nextOrder = reorderWithinDisplayedOrder(
        displayedOrder,
        activeData.unifiedTabId,
        insertion.unifiedTabId,
        insertion.side
      )
      if (!nextOrder) {
        return null
      }
      return {
        activeData,
        targetGroupId: insertion.groupId,
        drop: {
          kind: 'reorder',
          tabId: activeData.unifiedTabId,
          groupId: insertion.groupId,
          tabOrder: nextOrder
        }
      }
    }

    return {
      activeData,
      targetGroupId: insertion.groupId,
      drop: {
        kind: 'move',
        tabId: activeData.unifiedTabId,
        groupId: insertion.groupId,
        index: storedIndexForDisplayedDrop(
          targetGroup.tabOrder,
          displayedOrder,
          insertion.unifiedTabId,
          insertion.side
        )
      }
    }
  }

  if (isPaneDropData(overData) && activeData.groupId !== overData.groupId) {
    return {
      activeData,
      targetGroupId: overData.groupId,
      drop: {
        kind: 'move',
        tabId: activeData.unifiedTabId,
        groupId: overData.groupId
      }
    }
  }

  return null
}
