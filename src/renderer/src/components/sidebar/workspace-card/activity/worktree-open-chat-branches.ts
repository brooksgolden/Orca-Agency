import type { DashboardAgentRow } from '@/components/dashboard/rows/dashboard-agent-row'
import type { AgentStatusEntry } from '../../../../../../shared/agent-status/contracts/agent-status-types'
import type { TerminalTab } from '../../../../../../shared/workspace-layout/terminal-tab-types'
import { collectLayoutLeafIdsInOrder } from '../../../../../../shared/workspace-layout/terminal-topology/terminal-pane-tree'
import {
  isTerminalLeafId,
  parsePaneKey
} from '../../../../../../shared/workspace-layout/stable-pane-id'
import { chatFallbackId, chatSessionKey } from '@/components/sidebar/chat-sidebar-types'
import { isAutomatedChat } from '@/components/sidebar/chat-sidebar-automation-marks'
import type { OpenChatStoreInputs, SleepingRecord } from './worktree-open-chat-store-inputs'

/** Stands in for the pane of a tab that has no layout yet, so its chat is listed before it is opened. */
const UNOPENED_PANE_LEAF_ID = '00000000-0000-4000-8000-000000000000'

export type OpenChatBranch = {
  paneKey: string
  row: DashboardAgentRow
  /** The object the row was built from; the same source keeps the same branch object. */
  source: object
  /** True when main's status projection owns the row; false for saved or idle chats. */
  live: boolean
  active: boolean
  attention: boolean
  activity: number
}

export type OpenChatBranchInputs = OpenChatStoreInputs & {
  worktreeId: string
  liveRows: readonly DashboardAgentRow[]
}

const ATTENTION_STATES: ReadonlySet<string> = new Set(['working', 'blocked', 'waiting'])
const EMPTY_BRANCHES: readonly OpenChatBranch[] = Object.freeze([])

function savedChatRow(record: SleepingRecord, tab: TerminalTab): DashboardAgentRow {
  const entry: AgentStatusEntry = {
    paneKey: record.paneKey,
    tabId: tab.id,
    worktreeId: record.worktreeId,
    agentType: record.agent,
    providerSession: record.providerSession,
    prompt: record.prompt,
    state: 'done',
    sessionBoundary: true,
    stateStartedAt: record.updatedAt,
    updatedAt: record.updatedAt,
    stateHistory: []
  }
  return {
    paneKey: record.paneKey,
    entry,
    tab,
    agentType: record.agent,
    rowSource: 'live',
    state: 'idle',
    startedAt: 0
  }
}

function idleTabChatRow(tab: TerminalTab, paneKey: string, agentType: string): DashboardAgentRow {
  const entry: AgentStatusEntry = {
    paneKey,
    tabId: tab.id,
    worktreeId: tab.worktreeId,
    agentType,
    prompt: '',
    state: 'done',
    sessionBoundary: true,
    stateStartedAt: tab.createdAt,
    updatedAt: tab.createdAt,
    stateHistory: []
  }
  return { paneKey, entry, tab, agentType, rowSource: 'live', state: 'idle', startedAt: 0 }
}

/** The shared automation rule over this pane's, tab's and provider's ids, plus the workspace's automation flag that Chats does not pass. */
function isAutomatedBranch(
  input: OpenChatBranchInputs,
  paneKey: string,
  tabId: string,
  session: { agent: string; id: string } | null
): boolean {
  const tabFallbackId = chatFallbackId(input.hostId, tabId)
  const identities = [chatFallbackId(input.hostId, paneKey), tabFallbackId]
  if (session) {
    identities.push(chatSessionKey(input.hostId, session.agent, session.id))
  }
  return isAutomatedChat(input.marks, identities, tabFallbackId, input.createdByAutomation)
}

/**
 * Every open agent chat in one workspace, in stable creation order. Plain shell tabs are not chats,
 * and nothing here depends on which workspace is active, so the list and count never change with focus.
 */
export function buildOpenChatBranches(input: OpenChatBranchInputs): OpenChatBranch[] {
  const byPaneKey = new Map<string, OpenChatBranch>()
  const add = (paneKey: string, row: DashboardAgentRow, source: object, live: boolean): void => {
    byPaneKey.set(paneKey, {
      paneKey,
      row,
      source,
      live,
      active: row.tab.id === input.activeTabId,
      attention: ATTENTION_STATES.has(row.state),
      activity: row.entry.updatedAt
    })
  }
  for (const row of input.liveRows) {
    if (row.rowSource === 'subagent') {
      continue
    }
    const providerSession = row.entry.providerSession
    const session = providerSession ? { agent: row.agentType, id: providerSession.id } : null
    if (!isAutomatedBranch(input, row.paneKey, row.tab.id, session)) {
      add(row.paneKey, row, row, true)
    }
  }
  const tabsById = new Map(input.tabs.map((tab) => [tab.id, tab] as const))
  for (const record of Object.values(input.sleeping)) {
    if (record.worktreeId !== input.worktreeId || byPaneKey.has(record.paneKey)) {
      continue
    }
    const pane = parsePaneKey(record.paneKey)
    const tab = pane ? tabsById.get(pane.tabId) : undefined
    if (!pane || !tab || (record.tabId && record.tabId !== tab.id)) {
      continue
    }
    const layout = input.layouts[tab.id]
    if (layout?.root && !collectLayoutLeafIdsInOrder(layout.root).includes(pane.leafId)) {
      continue
    }
    const providerSession = record.providerSession
    const session = providerSession ? { agent: record.agent, id: providerSession.id } : null
    if (isAutomatedBranch(input, record.paneKey, tab.id, session)) {
      continue
    }
    add(record.paneKey, savedChatRow(record, tab), record, false)
  }
  const coveredTabIds = new Set([...byPaneKey.values()].map((branch) => branch.row.tab.id))
  for (const tab of input.tabs) {
    if (coveredTabIds.has(tab.id) || (!tab.launchAgent && !tab.aiVaultTitle)) {
      continue
    }
    const layout = input.layouts[tab.id]
    const savedLeafId =
      layout?.activeLeafId ??
      (layout?.root ? collectLayoutLeafIdsInOrder(layout.root)[0] : undefined)
    const leafId =
      savedLeafId && isTerminalLeafId(savedLeafId) ? savedLeafId : UNOPENED_PANE_LEAF_ID
    const paneKey = `${tab.id}:${leafId}`
    if (isAutomatedBranch(input, paneKey, tab.id, null)) {
      continue
    }
    const agentType = tab.aiVaultTitle?.agent ?? tab.launchAgent ?? 'unknown'
    add(paneKey, idleTabChatRow(tab, paneKey, agentType), tab, false)
  }
  return [...byPaneKey.values()].sort(
    (a, b) =>
      a.row.tab.createdAt - b.row.tab.createdAt ||
      a.row.tab.id.localeCompare(b.row.tab.id) ||
      a.paneKey.localeCompare(b.paneKey)
  )
}

function sameBranch(a: OpenChatBranch, b: OpenChatBranch): boolean {
  return (
    a.paneKey === b.paneKey &&
    a.source === b.source &&
    a.live === b.live &&
    a.active === b.active &&
    a.attention === b.attention &&
    a.activity === b.activity
  )
}

/** Keeps unchanged branches as the same objects, so only a changed row re-renders. */
export function reuseOpenChatBranchesIfEqual(
  previous: readonly OpenChatBranch[],
  next: readonly OpenChatBranch[]
): readonly OpenChatBranch[] {
  const byKey = new Map(previous.map((branch) => [branch.paneKey, branch] as const))
  const merged = next.map((branch) => {
    const old = byKey.get(branch.paneKey)
    return old && sameBranch(old, branch) ? old : branch
  })
  return merged.length === previous.length &&
    merged.every((branch, index) => branch === previous[index])
    ? previous
    : merged
}

/** Builds one workspace's branches from its live rows and store inputs, reusing the previous result when nothing changed. */
export function createOpenChatBranchSelector(worktreeId: string) {
  let previous: readonly OpenChatBranch[] = EMPTY_BRANCHES
  let lastRows: readonly DashboardAgentRow[] | undefined
  let lastInputs: OpenChatStoreInputs | undefined
  return (
    liveRows: readonly DashboardAgentRow[],
    inputs: OpenChatStoreInputs
  ): readonly OpenChatBranch[] => {
    if (liveRows === lastRows && inputs === lastInputs) {
      return previous
    }
    lastRows = liveRows
    lastInputs = inputs
    previous = reuseOpenChatBranchesIfEqual(
      previous,
      buildOpenChatBranches({ worktreeId, liveRows, ...inputs })
    )
    return previous
  }
}

/** The setting is read only when it is explicitly on; every other value keeps main's sidebar. */
export function isOpenChatBranchesEnabled(
  settings: { openChatsAsBranches?: boolean } | null | undefined
): boolean {
  return settings?.openChatsAsBranches === true
}
