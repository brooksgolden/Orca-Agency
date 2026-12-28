import { pickNextActiveTab, sanitizeRecentTabIds } from './tab-selection-history'
import { applyTabOrderSortValues } from '../../../../../shared/workspace-layout/tab-groups/tab-order'
import { TRANSFER_ENTRY_KEYS, insertAt, withEntry } from './tabs-workspace-transfer-records'
import type {
  RestoreCandidate,
  RestoredRecords,
  TransferState
} from './tabs-workspace-transfer-records'

type TerminalRecord = TransferState['tabsByWorktree'][string][number]
type UnifiedRecord = TransferState['unifiedTabsByWorktree'][string][number]

export function restoreRefusedRecords(
  current: TransferState,
  before: TransferState,
  after: TransferState,
  sourceId: string,
  destinationId: string,
  tabIds: readonly string[],
  moveTabIds: readonly string[] = tabIds
): RestoredRecords | null {
  const candidates: RestoreCandidate[] = []
  const skipped: { tabId: string; terminalId: string }[] = []
  for (const tabId of tabIds) {
    const moved = after.unifiedTabsByWorktree[destinationId]?.find((tab) => tab.id === tabId)
    if (!moved || moved.contentType !== 'terminal') {
      continue
    }
    const terminalId = moved.entityId
    const unified = before.unifiedTabsByWorktree[sourceId]?.find((tab) => tab.id === tabId)
    const terminal = before.tabsByWorktree[sourceId]?.find((item) => item.id === terminalId)
    if (!unified || !terminal) {
      continue
    }
    // Why: a revision bumped since the move means the terminal was moved on, so it is not ours to undo.
    const postRevision =
      after.tabsByWorktree[destinationId]?.find((item) => item.id === terminalId)
        ?.workspaceMoveRevision ?? 0
    const liveTerminal = current.tabsByWorktree[destinationId]?.find(
      (item) => item.id === terminalId
    )
    const liveUnified = current.unifiedTabsByWorktree[destinationId]?.find(
      (tab) => tab.id === tabId
    )
    if (
      !liveTerminal ||
      !liveUnified ||
      (liveTerminal.workspaceMoveRevision ?? 0) !== postRevision
    ) {
      skipped.push({ tabId, terminalId })
      continue
    }
    const group = before.groupsByWorktree[sourceId]?.find((item) => item.id === unified.groupId)
    candidates.push({
      tabId,
      terminalId,
      groupId: unified.groupId,
      index: Math.max(0, group?.tabOrder.indexOf(tabId) ?? 0),
      wasActive: group?.activeTabId === tabId,
      beforeUnified: unified,
      beforeTerminal: terminal,
      liveUnified,
      liveTerminal
    })
  }
  if (candidates.length === 0) {
    return null
  }

  const skippedTabIds = new Set(skipped.map((item) => item.tabId))
  const skippedTerminalIds = new Set(skipped.map((item) => item.terminalId))
  // Field-wise: the move-owned fields come from before, every other field keeps its live value.
  const restoredTerminal = (candidate: RestoreCandidate, sortOrder: number): TerminalRecord => ({
    ...candidate.liveTerminal,
    worktreeId: sourceId,
    startupCwd: candidate.beforeTerminal.startupCwd,
    workspaceMoveRevision: candidate.beforeTerminal.workspaceMoveRevision,
    relocatedFromWorktreeIds: candidate.beforeTerminal.relocatedFromWorktreeIds,
    sortOrder
  })
  const restoredUnified = (
    candidate: RestoreCandidate,
    groupId: string,
    sortOrder: number
  ): UnifiedRecord => ({
    ...candidate.liveUnified,
    worktreeId: sourceId,
    groupId,
    sortOrder
  })
  const sortBySortOrder = <T extends { sortOrder: number }>(a: T, b: T): number =>
    a.sortOrder - b.sortOrder

  let groupsByWorktree = current.groupsByWorktree
  let layoutByWorktree = current.layoutByWorktree
  let activeGroupIdByWorktree = current.activeGroupIdByWorktree
  let tabsByWorktree = current.tabsByWorktree
  let unifiedTabsByWorktree = current.unifiedTabsByWorktree

  // Fence on the source: untouched since the move means its records can be restored exactly.
  const sourceUntouched = TRANSFER_ENTRY_KEYS.every(
    (key) => current[key][sourceId] === after[key][sourceId]
  )
  let inserted: RestoreCandidate[]
  if (sourceUntouched) {
    inserted = candidates
    const byTab = new Map(candidates.map((candidate) => [candidate.tabId, candidate]))
    const byTerminal = new Map(candidates.map((candidate) => [candidate.terminalId, candidate]))
    groupsByWorktree = withEntry(
      groupsByWorktree,
      sourceId,
      before.groupsByWorktree[sourceId]?.map((group) => {
        if (!group.tabOrder.some((id) => skippedTabIds.has(id))) {
          return group
        }
        const tabOrder = group.tabOrder.filter((id) => !skippedTabIds.has(id))
        const recentTabIds = sanitizeRecentTabIds(
          group.recentTabIds?.filter((id) => !skippedTabIds.has(id)),
          tabOrder
        )
        return {
          ...group,
          tabOrder,
          recentTabIds,
          activeTabId:
            group.activeTabId && skippedTabIds.has(group.activeTabId)
              ? pickNextActiveTab(tabOrder, recentTabIds, group.activeTabId)
              : group.activeTabId
        }
      })
    )
    layoutByWorktree = withEntry(layoutByWorktree, sourceId, before.layoutByWorktree[sourceId])
    activeGroupIdByWorktree = withEntry(
      activeGroupIdByWorktree,
      sourceId,
      before.activeGroupIdByWorktree[sourceId]
    )
    unifiedTabsByWorktree = withEntry(
      unifiedTabsByWorktree,
      sourceId,
      before.unifiedTabsByWorktree[sourceId]
        ?.filter((tab) => !skippedTabIds.has(tab.id))
        .map((tab) => {
          const candidate = byTab.get(tab.id)
          return candidate ? restoredUnified(candidate, candidate.groupId, tab.sortOrder) : tab
        })
    )
    tabsByWorktree = withEntry(
      tabsByWorktree,
      sourceId,
      before.tabsByWorktree[sourceId]
        ?.filter((item) => !skippedTerminalIds.has(item.id))
        .map((item) => {
          const candidate = byTerminal.get(item.id)
          return candidate ? restoredTerminal(candidate, item.sortOrder) : item
        })
    )
  } else {
    // Why: the source changed after the move, so insert the restored records into the live groups.
    let groups = current.groupsByWorktree[sourceId] ?? []
    let unified = current.unifiedTabsByWorktree[sourceId] ?? []
    let terminals = current.tabsByWorktree[sourceId] ?? []
    const placed: RestoreCandidate[] = []
    for (const candidate of [...candidates].sort((a, b) => a.index - b.index)) {
      const group = groups.find((item) => item.id === candidate.groupId) ?? groups[0]
      // Never report a tab restored without inserting it: with no group to hold it, it stays in the destination.
      if (!group) {
        continue
      }
      const leftActive = after.groupsByWorktree[sourceId]?.find(
        (item) => item.id === group.id
      )?.activeTabId
      const reselect = candidate.wasActive && group.activeTabId === leftActive
      groups = groups.map((item) =>
        item.id === group.id
          ? {
              ...item,
              tabOrder: insertAt(item.tabOrder, candidate.tabId, candidate.index),
              activeTabId: reselect ? candidate.tabId : item.activeTabId
            }
          : item
      )
      unified = [...unified, restoredUnified(candidate, group.id, 0)]
      terminals = [...terminals, restoredTerminal(candidate, 0)]
      placed.push({ ...candidate, groupId: group.id })
    }
    inserted = placed
    if (inserted.length === 0) {
      return null
    }
    // Sort values come from the group tab order, the same way a forward move derives them.
    const flatOrder = groups.flatMap((group) => group.tabOrder)
    unified = applyTabOrderSortValues(unified, flatOrder)
    const sortByEntity = new Map(unified.map((item) => [item.entityId, item.sortOrder]))
    terminals = terminals.map((item) =>
      sortByEntity.has(item.id)
        ? { ...item, sortOrder: sortByEntity.get(item.id) ?? item.sortOrder }
        : item
    )
    groupsByWorktree = withEntry(groupsByWorktree, sourceId, groups)
    unifiedTabsByWorktree = withEntry(
      unifiedTabsByWorktree,
      sourceId,
      [...unified].sort(sortBySortOrder)
    )
    tabsByWorktree = withEntry(tabsByWorktree, sourceId, [...terminals].sort(sortBySortOrder))
  }

  const restoredTabIds = new Set(inserted.map((item) => item.tabId))
  const restoredTerminalIds = new Set(inserted.map((item) => item.terminalId))
  const restoredTerminalIdList = inserted.map((item) => item.terminalId)

  // Destination: when every tab of the move was refused and the destination is untouched, its pre-move copy comes back exactly.
  const destinationUntouched =
    TRANSFER_ENTRY_KEYS.every((key) => current[key][destinationId] === after[key][destinationId]) &&
    moveTabIds.every((id) => tabIds.includes(id))
  let tabBarOrderByWorktree = current.tabBarOrderByWorktree
  if (destinationUntouched) {
    groupsByWorktree = withEntry(
      groupsByWorktree,
      destinationId,
      before.groupsByWorktree[destinationId]
    )
    layoutByWorktree = withEntry(
      layoutByWorktree,
      destinationId,
      before.layoutByWorktree[destinationId]
    )
    activeGroupIdByWorktree = withEntry(
      activeGroupIdByWorktree,
      destinationId,
      before.activeGroupIdByWorktree[destinationId]
    )
    tabsByWorktree = withEntry(tabsByWorktree, destinationId, before.tabsByWorktree[destinationId])
    unifiedTabsByWorktree = withEntry(
      unifiedTabsByWorktree,
      destinationId,
      before.unifiedTabsByWorktree[destinationId]
    )
    tabBarOrderByWorktree = withEntry(
      tabBarOrderByWorktree,
      destinationId,
      before.tabBarOrderByWorktree[destinationId]
    )
  } else {
    const destinationGroups = (current.groupsByWorktree[destinationId] ?? []).map((group) => {
      if (!group.tabOrder.some((id) => restoredTabIds.has(id))) {
        return group
      }
      const tabOrder = group.tabOrder.filter((id) => !restoredTabIds.has(id))
      const recentTabIds = sanitizeRecentTabIds(
        group.recentTabIds?.filter((id) => !restoredTabIds.has(id)),
        tabOrder
      )
      return {
        ...group,
        tabOrder,
        recentTabIds,
        activeTabId:
          group.activeTabId && restoredTabIds.has(group.activeTabId)
            ? pickNextActiveTab(tabOrder, recentTabIds, group.activeTabId)
            : group.activeTabId
      }
    })
    groupsByWorktree = withEntry(groupsByWorktree, destinationId, destinationGroups)
    unifiedTabsByWorktree = withEntry(
      unifiedTabsByWorktree,
      destinationId,
      (current.unifiedTabsByWorktree[destinationId] ?? []).filter(
        (tab) => !restoredTabIds.has(tab.id)
      )
    )
    tabsByWorktree = withEntry(
      tabsByWorktree,
      destinationId,
      (current.tabsByWorktree[destinationId] ?? []).filter(
        (item) => !restoredTerminalIds.has(item.id)
      )
    )
    tabBarOrderByWorktree = withEntry(
      tabBarOrderByWorktree,
      destinationId,
      (current.tabBarOrderByWorktree[destinationId] ?? []).filter(
        (id) => !restoredTerminalIds.has(id)
      )
    )
  }
  return {
    inserted,
    groupsByWorktree,
    layoutByWorktree,
    activeGroupIdByWorktree,
    tabsByWorktree,
    unifiedTabsByWorktree,
    tabBarOrderByWorktree,
    destinationUntouched,
    restoredTerminalIds,
    restoredTerminalIdList
  }
}
