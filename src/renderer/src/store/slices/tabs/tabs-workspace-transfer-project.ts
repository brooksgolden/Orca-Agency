import type { TabsSliceGet } from './tabs-slice-contract'
import { replaceRecordEntries } from '../../record-transitions/keyed-record-transitions'
import { findTabAndWorktree } from './tab-group-state'
import { pickNextActiveTab, sanitizeRecentTabIds } from './tab-selection-history'
import { collapseGroupLayout } from '../../../../../shared/workspace-layout/tab-groups/tab-group-layout-tree'
import { parsePaneKey } from '../../../../../shared/workspace-layout/stable-pane-id'
import { getConnectionIdFromState } from '@/lib/workspace/ownership/connection-owner-resolution'
import { applyTabOrderSortValues } from '../../../../../shared/workspace-layout/tab-groups/tab-order'
import { personWorkspacePartition } from '../../../../../shared/workspace-session/teammate-homes-session-partition'

export type TransferOptions = {
  groupId?: string
  index?: number
  /** Called once per move with the tabs main accepted that are still in the destination. */
  onAccepted?: (movedTabIds: string[]) => void
  /** Called once per move, only when at least 1 tab was actually restored to its source. */
  onRefused?: (restoredTabIds: string[]) => void
  /** Called exactly once per move after the reply settles, whatever the outcome (including an ambiguous reply). */
  onSettled?: () => void
}

export function projectTerminalTransfer(
  state: ReturnType<TabsSliceGet>,
  tabId: string,
  destinationId: string,
  options?: TransferOptions
) {
  const found = findTabAndWorktree(state.unifiedTabsByWorktree, tabId)
  if (!found || found.tab.contentType !== 'terminal' || found.worktreeId === destinationId) {
    return null
  }
  const { tab, worktreeId: sourceId } = found
  const terminal = state.tabsByWorktree[sourceId]?.find((item) => item.id === tab.entityId)
  const sourceGroup = state.groupsByWorktree[sourceId]?.find((item) => item.id === tab.groupId)
  const targetGroup = options?.groupId
    ? state.groupsByWorktree[destinationId]?.find((group) => group.id === options.groupId)
    : state.groupsByWorktree[destinationId]?.[0]
  const source = state.getKnownWorktreeById(sourceId, 'local')
  const destination = state.getKnownWorktreeById(destinationId, 'local')
  if (
    !source ||
    !destination ||
    !terminal ||
    !sourceGroup ||
    !targetGroup ||
    getConnectionIdFromState(state, sourceId) !== null ||
    getConnectionIdFromState(state, destinationId) !== null ||
    // Why: main refuses a terminal crossing session partitions (a teammate's Home), so never draw one.
    personWorkspacePartition(sourceId) !== personWorkspacePartition(destinationId) ||
    (tab.executionHostId && tab.executionHostId !== 'local')
  ) {
    return null
  }
  const sourceOrder = sourceGroup.tabOrder.filter((id) => id !== tabId)
  const targetOrder = targetGroup.tabOrder.filter((id) => id !== tabId)
  targetOrder.splice(
    Math.max(0, Math.min(options?.index ?? targetOrder.length, targetOrder.length)),
    0,
    tabId
  )
  const destinationOrder = state.groupsByWorktree[destinationId].flatMap((group) =>
    group.id === targetGroup.id ? targetOrder : group.tabOrder
  )
  const destinationTabs = applyTabOrderSortValues(
    [
      ...(state.unifiedTabsByWorktree[destinationId] ?? []),
      { ...tab, worktreeId: destinationId, groupId: targetGroup.id }
    ],
    destinationOrder
  ).sort((a, b) => a.sortOrder - b.sortOrder)
  const terminalOrder = new Map(
    destinationTabs
      .filter((item) => item.contentType === 'terminal')
      .map((item, index) => [item.entityId, index])
  )
  const legacyOrder = destinationTabs.map((item) => item.entityId)
  const removeSourceGroup = sourceOrder.length === 0 && state.groupsByWorktree[sourceId].length > 1
  const nextSourceGroups = state.groupsByWorktree[sourceId].map((group) =>
    group.id === sourceGroup.id
      ? {
          ...group,
          tabOrder: sourceOrder,
          activeTabId:
            group.activeTabId === tabId
              ? pickNextActiveTab(group.tabOrder, group.recentTabIds, tabId)
              : group.activeTabId,
          recentTabIds: sanitizeRecentTabIds(group.recentTabIds, sourceOrder)
        }
      : group
  )
  const collapsed = removeSourceGroup
    ? collapseGroupLayout(
        state.layoutByWorktree,
        state.activeGroupIdByWorktree,
        sourceId,
        sourceGroup.id,
        nextSourceGroups.find((group) => group.id !== sourceGroup.id)?.id,
        replaceRecordEntries
      )
    : {
        layoutByWorktree: state.layoutByWorktree,
        activeGroupIdByWorktree: state.activeGroupIdByWorktree
      }
  const patch = {
    ...collapsed,
    tabsByWorktree: {
      ...state.tabsByWorktree,
      [sourceId]: state.tabsByWorktree[sourceId].filter((item) => item.id !== terminal.id),
      [destinationId]: [
        ...(state.tabsByWorktree[destinationId] ?? []),
        {
          ...terminal,
          worktreeId: destinationId,
          startupCwd: terminal.startupCwd ?? source.path,
          workspaceMoveRevision: (terminal.workspaceMoveRevision ?? 0) + 1,
          relocatedFromWorktreeIds: [
            ...new Set([...(terminal.relocatedFromWorktreeIds ?? []), sourceId])
          ]
        }
      ]
        .map((item) => ({
          ...item,
          sortOrder: terminalOrder.get(item.id) ?? item.sortOrder
        }))
        .sort((a, b) => a.sortOrder - b.sortOrder)
    },
    unifiedTabsByWorktree: {
      ...state.unifiedTabsByWorktree,
      [sourceId]: state.unifiedTabsByWorktree[sourceId].filter((item) => item.id !== tabId),
      [destinationId]: destinationTabs
    },
    agentStatusByPaneKey: state.agentStatusByPaneKey.replace(
      Array.from(state.agentStatusByPaneKey.entries())
        .filter(([key, entry]) => !entry.connectionId && parsePaneKey(key)?.tabId === terminal.id)
        .map(([key, entry]) => [key, { ...entry, worktreeId: destinationId }] as const)
    ),
    sleepingAgentSessionsByPaneKey: Object.fromEntries(
      Object.entries(state.sleepingAgentSessionsByPaneKey).map(([key, saved]) => [
        key,
        saved.worktreeId === sourceId && parsePaneKey(key)?.tabId === terminal.id
          ? { ...saved, worktreeId: destinationId }
          : saved
      ])
    ),
    pendingReconnectTabByWorktree: {
      ...state.pendingReconnectTabByWorktree,
      ...(state.pendingReconnectTabByWorktree[sourceId]?.includes(terminal.id)
        ? {
            [sourceId]: state.pendingReconnectTabByWorktree[sourceId].filter(
              (id) => id !== terminal.id
            ),
            [destinationId]: [
              ...new Set([
                ...(state.pendingReconnectTabByWorktree[destinationId] ?? []),
                terminal.id
              ])
            ]
          }
        : {})
    },
    groupsByWorktree: {
      ...state.groupsByWorktree,
      [sourceId]: removeSourceGroup
        ? nextSourceGroups.filter((group) => group.id !== sourceGroup.id)
        : nextSourceGroups,
      [destinationId]: state.groupsByWorktree[destinationId].map((group) =>
        group.id === targetGroup.id
          ? {
              ...targetGroup,
              activeTabId: tabId,
              tabOrder: targetOrder,
              recentTabIds: [
                tabId,
                ...(targetGroup.recentTabIds ?? []).filter((id) => id !== tabId)
              ]
            }
          : group
      )
    },
    activeGroupIdByWorktree: {
      ...collapsed.activeGroupIdByWorktree,
      [destinationId]: targetGroup.id
    },
    activeTabIdByWorktree: {
      ...state.activeTabIdByWorktree,
      [sourceId]:
        state.activeTabIdByWorktree[sourceId] === terminal.id
          ? (state.tabsByWorktree[sourceId].find((item) => item.id !== terminal.id)?.id ?? null)
          : state.activeTabIdByWorktree[sourceId],
      [destinationId]: terminal.id
    },
    tabBarOrderByWorktree: {
      ...state.tabBarOrderByWorktree,
      [sourceId]: (state.tabBarOrderByWorktree[sourceId] ?? []).filter((id) => id !== terminal.id),
      [destinationId]: [
        ...legacyOrder,
        ...(state.tabBarOrderByWorktree[destinationId] ?? []).filter(
          (id) => id !== terminal.id && !legacyOrder.includes(id)
        )
      ]
    }
  }
  return {
    patch,
    sourceId,
    terminalTabId: terminal.id,
    ownerMove: {
      tabId,
      entityId: tab.entityId,
      groupId: targetGroup.id,
      startupCwd: terminal.startupCwd ?? source.path
    }
  }
}

export type OwnerMove = NonNullable<ReturnType<typeof projectTerminalTransfer>>['ownerMove']
