import '../../terminal-pane/parking/output-watchers/terminal-parked-tab-watchers'
import type { Tab, TabGroup } from '../../../../../shared/workspace-layout/tab-groups/tab-types'
import type { TerminalTab } from '../../../../../shared/workspace-layout/terminal-tab-types'
import type { ActivityTerminalPortalTarget } from '../../activity/terminal-portal/activity-terminal-portal'

export function collectImmediateActivationTerminalTabIds(args: {
  worktreeId: string
  worktreeTabs: readonly Pick<TerminalTab, 'id'>[]
  worktreeGroups: readonly Pick<TabGroup, 'activeTabId'>[]
  unifiedTabs: readonly Pick<Tab, 'id' | 'contentType' | 'entityId'>[]
  activeTabId: string | null
  rememberedActiveTabId: string | null | undefined
  activeTabType: string | undefined
  activityTerminalPortals: readonly Pick<ActivityTerminalPortalTarget, 'worktreeId' | 'tabId'>[]
  pendingStartupByTabId: Readonly<Record<string, unknown>>
}): Set<string> {
  const immediateTabIds = new Set<string>()
  if (args.worktreeGroups.length > 0) {
    const unifiedTabById = new Map(
      args.unifiedTabs.map((unifiedTab) => [unifiedTab.id, unifiedTab])
    )
    for (const group of args.worktreeGroups) {
      if (!group.activeTabId) {
        continue
      }
      const activeUnifiedTab = unifiedTabById.get(group.activeTabId)
      if (activeUnifiedTab?.contentType === 'terminal') {
        immediateTabIds.add(group.activeTabId)
        immediateTabIds.add(activeUnifiedTab.entityId)
      }
    }
  } else if (args.activeTabType === 'terminal') {
    if (args.activeTabId) {
      immediateTabIds.add(args.activeTabId)
    }
    if (args.rememberedActiveTabId) {
      immediateTabIds.add(args.rememberedActiveTabId)
    }
  }
  for (const portal of args.activityTerminalPortals) {
    if (portal.worktreeId === args.worktreeId) {
      immediateTabIds.add(portal.tabId)
    }
  }
  for (const tab of args.worktreeTabs) {
    if (args.pendingStartupByTabId[tab.id] !== undefined) {
      immediateTabIds.add(tab.id)
    }
  }
  return immediateTabIds
}
