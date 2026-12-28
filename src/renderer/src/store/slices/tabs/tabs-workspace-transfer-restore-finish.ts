import { buildActiveSurfacePatch } from './tabs-surface'
import { parsePaneKey } from '../../../../../shared/workspace-layout/stable-pane-id'
import { insertAt, restoreListOrder, withEntry } from './tabs-workspace-transfer-records'
import type { RestoredRecords, TransferState } from './tabs-workspace-transfer-records'

export function finishRestoreRefusedTransfer(
  current: TransferState,
  before: TransferState,
  after: TransferState,
  sourceId: string,
  destinationId: string,
  records: RestoredRecords
): { patch: Partial<TransferState>; tabIds: string[]; terminalIds: string[] } {
  const {
    inserted,
    destinationUntouched,
    restoredTerminalIds,
    restoredTerminalIdList,
    groupsByWorktree,
    layoutByWorktree,
    activeGroupIdByWorktree,
    tabsByWorktree,
    unifiedTabsByWorktree
  } = records
  let tabBarOrderByWorktree = records.tabBarOrderByWorktree
  tabBarOrderByWorktree = withEntry(
    tabBarOrderByWorktree,
    sourceId,
    restoreListOrder(
      current.tabBarOrderByWorktree[sourceId] ?? [],
      before.tabBarOrderByWorktree[sourceId],
      restoredTerminalIdList
    )
  )

  let activeTabIdByWorktree = current.activeTabIdByWorktree
  const beforeSourceActive = before.activeTabIdByWorktree[sourceId]
  // Why: only reselect the restored terminal if the source's selection is still what the move left it as.
  if (
    beforeSourceActive &&
    restoredTerminalIds.has(beforeSourceActive) &&
    current.activeTabIdByWorktree[sourceId] === after.activeTabIdByWorktree[sourceId]
  ) {
    activeTabIdByWorktree = withEntry(activeTabIdByWorktree, sourceId, beforeSourceActive)
  }
  if (destinationUntouched) {
    activeTabIdByWorktree = withEntry(
      activeTabIdByWorktree,
      destinationId,
      before.activeTabIdByWorktree[destinationId]
    )
  } else {
    const destinationActive = current.activeTabIdByWorktree[destinationId]
    if (destinationActive && restoredTerminalIds.has(destinationActive)) {
      const activeGroup = groupsByWorktree[destinationId]?.find(
        (group) => group.id === activeGroupIdByWorktree[destinationId]
      )
      const activeUnified = unifiedTabsByWorktree[destinationId]?.find(
        (tab) => tab.id === activeGroup?.activeTabId
      )
      activeTabIdByWorktree = withEntry(
        activeTabIdByWorktree,
        destinationId,
        activeUnified?.contentType === 'terminal'
          ? activeUnified.entityId
          : (tabsByWorktree[destinationId]?.[0]?.id ?? null)
      )
    }
  }

  // Pending reconnect moves with the terminal from the live destination list. A reconnect consumed at the
  // destination is not in that list, so it is not re-added; newly pending work there moves back too.
  let pendingSource = [...(current.pendingReconnectTabByWorktree[sourceId] ?? [])]
  let pendingDestination = [...(current.pendingReconnectTabByWorktree[destinationId] ?? [])]
  const beforePendingSource = before.pendingReconnectTabByWorktree[sourceId]
  for (const candidate of inserted) {
    if (!pendingDestination.includes(candidate.terminalId)) {
      continue
    }
    pendingDestination = pendingDestination.filter((id) => id !== candidate.terminalId)
    if (!pendingSource.includes(candidate.terminalId)) {
      const index = beforePendingSource?.indexOf(candidate.terminalId) ?? -1
      pendingSource =
        index >= 0
          ? insertAt(pendingSource, candidate.terminalId, index)
          : [...pendingSource, candidate.terminalId]
    }
  }
  // Why: the pre-move record had no key for an empty list, so an empty list drops the key again.
  const pendingReconnectTabByWorktree = withEntry(
    withEntry(
      current.pendingReconnectTabByWorktree,
      sourceId,
      pendingSource.length === 0 && beforePendingSource === undefined ? undefined : pendingSource
    ),
    destinationId,
    pendingDestination.length === 0 &&
      before.pendingReconnectTabByWorktree[destinationId] === undefined
      ? undefined
      : pendingDestination
  )

  const patch: Partial<TransferState> = {
    groupsByWorktree,
    layoutByWorktree,
    activeGroupIdByWorktree,
    tabsByWorktree,
    unifiedTabsByWorktree,
    activeTabIdByWorktree,
    tabBarOrderByWorktree,
    pendingReconnectTabByWorktree,
    agentStatusByPaneKey: current.agentStatusByPaneKey.replace(
      Array.from(current.agentStatusByPaneKey.entries())
        .filter(
          ([key, entry]) =>
            !entry.connectionId &&
            entry.worktreeId === destinationId &&
            restoredTerminalIds.has(parsePaneKey(key)?.tabId ?? '')
        )
        .map(([key, entry]) => [key, { ...entry, worktreeId: sourceId }] as const)
    ),
    sleepingAgentSessionsByPaneKey: Object.fromEntries(
      Object.entries(current.sleepingAgentSessionsByPaneKey).map(([key, saved]) => [
        key,
        saved.worktreeId === destinationId &&
        restoredTerminalIds.has(parsePaneKey(key)?.tabId ?? '')
          ? { ...saved, worktreeId: sourceId }
          : saved
      ])
    )
  }
  if (current.activeWorktreeId === sourceId || current.activeWorktreeId === destinationId) {
    Object.assign(
      patch,
      buildActiveSurfacePatch({ ...current, ...patch }, current.activeWorktreeId)
    )
  }
  return {
    patch,
    tabIds: inserted.map((item) => item.tabId),
    terminalIds: restoredTerminalIdList
  }
}
