import type { AppState } from '@/store/types'
import type {
  TerminalLayoutSnapshot,
  TerminalTab
} from '../../../../../../shared/workspace-layout/terminal-tab-types'
import {
  getSettingsFocusedExecutionHostId,
  getWorktreeExecutionHostId,
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../../../shared/execution-host/execution-host'
import { isAutomationGeneratedWorkspace } from '../../../../../../shared/worktree/visibility/workspace-kinds'
import { getIndexedWorktreesById } from '@/store/slices/worktrees/listing/worktree-catalog-index'
import { selectWorktreesByRepo } from '@/store/workspaces/catalog/workspace-record-fields'
import {
  chatAutomationMarks,
  type ChatAutomationMarks
} from '@/components/sidebar/chat-sidebar-automation-marks'

export type SleepingRecord = AppState['sleepingAgentSessionsByPaneKey'][string]
type StoreInputState = Pick<
  AppState,
  | 'tabsByWorktree'
  | 'terminalLayoutsByTabId'
  | 'sleepingAgentSessionsByPaneKey'
  | 'activeTabIdByWorktree'
  | 'repos'
  | 'settings'
  | 'worktreesByRepo'
>

export type OpenChatStoreInputs = {
  tabs: readonly TerminalTab[]
  layouts: Readonly<Record<string, TerminalLayoutSnapshot | undefined>>
  sleeping: Readonly<Record<string, SleepingRecord>>
  activeTabId: string | null
  /** The workspace's host, which the chat identities include. */
  hostId: ExecutionHostId
  /** The workspace was created by an automation run. */
  createdByAutomation: boolean
  marks: ChatAutomationMarks
}

const EMPTY_TABS: readonly TerminalTab[] = Object.freeze([])
const EMPTY_LAYOUTS: Readonly<Record<string, TerminalLayoutSnapshot | undefined>> = Object.freeze(
  {}
)
const EMPTY_SLEEPING: Readonly<Record<string, SleepingRecord>> = Object.freeze({})
export const EMPTY_OPEN_CHAT_STORE_INPUTS: OpenChatStoreInputs = Object.freeze({
  tabs: EMPTY_TABS,
  layouts: EMPTY_LAYOUTS,
  sleeping: EMPTY_SLEEPING,
  activeTabId: null,
  hostId: LOCAL_EXECUTION_HOST_ID,
  createdByAutomation: false,
  marks: chatAutomationMarks(undefined)
})
function sameMarks(a: ChatAutomationMarks, b: ChatAutomationMarks): boolean {
  return (
    a.automationChats === b.automationChats &&
    a.humanChats === b.humanChats &&
    a.userResumedTabs === b.userResumedTabs
  )
}

/** Reads one workspace's tabs, layouts, panes and automation markers; unchanged reads keep the object. */
export function createOpenChatStoreInputsSelector(worktreeId: string) {
  let previous: OpenChatStoreInputs = EMPTY_OPEN_CHAT_STORE_INPUTS
  return (state: StoreInputState): OpenChatStoreInputs => {
    const tabs = state.tabsByWorktree[worktreeId] ?? EMPTY_TABS
    const layouts: Record<string, TerminalLayoutSnapshot | undefined> = {}
    for (const tab of tabs) {
      layouts[tab.id] = state.terminalLayoutsByTabId[tab.id]
    }
    const sleeping: Record<string, SleepingRecord> = {}
    for (const [paneKey, record] of Object.entries(state.sleepingAgentSessionsByPaneKey)) {
      if (record.worktreeId === worktreeId) {
        sleeping[paneKey] = record
      }
    }
    const activeTabId = state.activeTabIdByWorktree[worktreeId] ?? null
    // Why: the host matches the Chats sidebar, since fallback ids include it.
    const worktree = getIndexedWorktreesById(selectWorktreesByRepo(state), worktreeId)[0]
    const focusedHostId = getSettingsFocusedExecutionHostId(state.settings)
    const repo = worktree ? state.repos.find((item) => item.id === worktree.repoId) : undefined
    const hostId = worktree
      ? getWorktreeExecutionHostId(worktree, repo, focusedHostId)
      : focusedHostId
    const createdByAutomation = worktree ? isAutomationGeneratedWorkspace(worktree) : false
    const marks = chatAutomationMarks(state.settings?.chatSidebar)
    const same =
      previous.tabs === tabs &&
      previous.activeTabId === activeTabId &&
      previous.hostId === hostId &&
      previous.createdByAutomation === createdByAutomation &&
      sameMarks(previous.marks, marks) &&
      shallowSameRecord(previous.layouts, layouts) &&
      shallowSameRecord(previous.sleeping, sleeping)
    if (!same) {
      previous = { tabs, layouts, sleeping, activeTabId, hostId, createdByAutomation, marks }
    }
    return previous
  }
}

function shallowSameRecord<T>(
  a: Readonly<Record<string, T>>,
  b: Readonly<Record<string, T>>
): boolean {
  const keys = Object.keys(a)
  return keys.length === Object.keys(b).length && keys.every((key) => a[key] === b[key])
}
