import type { AppState } from '../../../types'
import { chatPaneAddressTabId } from '../../../../../../shared/agent-session/view/structured-agent-session-projection'
import type {
  AgentStatusEntry,
  ParsedAgentStatusPayload
} from '../../../../../../shared/agent-status/contracts/agent-status-types'
import type { TerminalTab } from '../../../../../../shared/workspace-layout/terminal-tab-types'
import { tabHasProtectedTitle } from '../../../../../../shared/agent-status/presentation/agent-generated-tab-title-rules'
import type { AgentStatusTabPrefixDropState } from '../retirement/agent-status-drop-reducer'
import { getAgentStatusTabIndex } from '@/lib/agent-status-tab-index'

export function paneKeyMatchesAnyTabPrefix(paneKey: string, tabPrefixes: string[]): boolean {
  for (const prefix of tabPrefixes) {
    if (paneKey.startsWith(prefix)) {
      return true
    }
  }
  return false
}

export function isAgentCompletionState(state: ParsedAgentStatusPayload['state']): boolean {
  return state === 'done' || state === 'waiting' || state === 'blocked'
}

export function getTabIdFromPaneKey(paneKey: string): string | null {
  const separator = paneKey.indexOf(':')
  if (separator <= 0 || separator !== paneKey.lastIndexOf(':')) {
    return null
  }
  return paneKey.slice(0, separator)
}

/** True when auto-title generation would no-op without replace (custom/quick/generated). */
export function agentStatusTabAlreadyHasProtectedOrGeneratedTitle(
  state: AppState,
  tabId: string | null,
  worktreeId?: string | null
): boolean {
  if (!tabId) {
    return false
  }
  // Why: keep the indexed lookup (hot path) but use stable's protected-title rule and its
  // owner-worktree-first, otherwise global, search order.
  const index = getAgentStatusTabIndex(state.tabsByWorktree)
  const ownerTabs = worktreeId ? index.byWorktree.get(worktreeId) : undefined
  const tab = ownerTabs ? ownerTabs.get(tabId) : index.byId.get(tabId)?.tab
  return Boolean(tab && (tabHasProtectedTitle(tab) || tab.generatedTitle?.trim()))
}

export function getLeafIdFromPaneKey(paneKey: string): string | null {
  const separator = paneKey.indexOf(':')
  if (separator <= 0 || separator !== paneKey.lastIndexOf(':')) {
    return null
  }
  const leafId = paneKey.slice(separator + 1)
  return leafId.length > 0 ? leafId : null
}

/** Unified chat/nonterminal rows own their cleanup. Terminal ownership requires terminal inventory because unified metadata can lag close. */
export function openNonTerminalTabIds(
  state: Pick<AppState, 'unifiedTabsByWorktree'>,
  worktreeId: string
): Set<string> {
  const tabIds = new Set<string>()
  for (const tab of state.unifiedTabsByWorktree[worktreeId] ?? []) {
    if (tab.contentType !== 'terminal') {
      tabIds.add(tab.id)
      // A chat's pane keys name its conversation address, not its tab.
      if (tab.contentType === 'agent-session') {
        tabIds.add(chatPaneAddressTabId(tab.entityId))
      }
    }
  }
  return tabIds
}

export function findCompletedOrphanPaneKeysForTabClose(
  state: AgentStatusTabPrefixDropState,
  worktreeId: string | undefined,
  prefix: string
): string[] {
  if (!worktreeId) {
    return []
  }
  const openTabIds = openNonTerminalTabIds(state, worktreeId)
  for (const tab of state.tabsByWorktree[worktreeId] ?? []) {
    openTabIds.add(tab.id)
  }
  const paneKeys: string[] = []
  for (const paneKey of new Set([
    ...state.agentStatusByPaneKey.projection.orphanKeys(worktreeId),
    ...state.agentStatusByPaneKey.stagedKeys()
  ])) {
    const entry = state.agentStatusByPaneKey.get(paneKey)
    if (!entry) {
      continue
    }
    if (paneKey.startsWith(prefix) || entry.state !== 'done' || entry.worktreeId !== worktreeId) {
      continue
    }
    const tabId = getTabIdFromPaneKey(paneKey)
    if (!tabId || openTabIds.has(tabId)) {
      continue
    }
    paneKeys.push(paneKey)
  }
  return paneKeys
}

export function isRecentlyClosedAgentStatusTab(
  closedTabs: Record<string, true>,
  tabId: string | null
): boolean {
  if (!tabId) {
    return false
  }
  return closedTabs[tabId] === true
}

export function findAgentPaneWorktreeId(
  state: Pick<AppState, 'tabsByWorktree'>,
  paneKey: string
): string | null {
  const tabId = getTabIdFromPaneKey(paneKey)
  if (!tabId) {
    return null
  }
  return getAgentStatusTabIndex(state.tabsByWorktree).byId.get(tabId)?.owningWorktreeId ?? null
}

export function findTabForAgentEntry(
  state: AppState,
  worktreeId: string,
  entry: AgentStatusEntry
): TerminalTab | undefined {
  const tabId = entry.tabId ?? getTabIdFromPaneKey(entry.paneKey)
  if (!tabId) {
    return undefined
  }
  return getAgentStatusTabIndex(state.tabsByWorktree).byWorktree.get(worktreeId)?.get(tabId)
}
