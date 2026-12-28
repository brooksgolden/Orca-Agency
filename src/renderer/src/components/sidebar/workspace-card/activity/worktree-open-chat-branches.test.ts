import { describe, expect, it } from 'vitest'
import type { DashboardAgentRow } from '@/components/dashboard/rows/dashboard-agent-row'
import type { AppState } from '@/store/types'
import type {
  TerminalLayoutSnapshot,
  TerminalTab
} from '../../../../../../shared/workspace-layout/terminal-tab-types'
import { parsePaneKey } from '../../../../../../shared/workspace-layout/stable-pane-id'
import { foldEveryLineageGroup } from '../../../../../../shared/sidebar-list/lineage/fold-lineage-groups'
import type {
  WorktreeOccurrence,
  WorktreeOccurrencePlan
} from '../../../../../../shared/sidebar-list/lineage/worktree-occurrence-plan'
import type { Worktree } from '../../../../../../shared/worktree/types'
import { chatAutomationMarks } from '@/components/sidebar/chat-sidebar-automation-marks'
import { chatFallbackId } from '@/components/sidebar/chat-sidebar-types'
import {
  buildOpenChatBranches,
  createOpenChatBranchSelector,
  isOpenChatBranchesEnabled,
  reuseOpenChatBranchesIfEqual
} from './worktree-open-chat-branches'
import {
  createOpenChatStoreInputsSelector,
  type OpenChatStoreInputs
} from './worktree-open-chat-store-inputs'

type SleepingRecord = AppState['sleepingAgentSessionsByPaneKey'][string]

const WT_A = 'wt-a'
const WT_B = 'wt-b'
const LEAF_1 = '11111111-1111-4111-8111-111111111111'
const LEAF_2 = '22222222-2222-4222-8222-222222222222'
const LEAF_3 = '33333333-3333-4333-8333-333333333333'

function tab(id: string, overrides: Partial<TerminalTab> = {}): TerminalTab {
  return {
    id,
    ptyId: null,
    worktreeId: WT_A,
    title: id,
    customTitle: null,
    color: null,
    sortOrder: 0,
    createdAt: Number(id.replace(/\D/g, '') || 1),
    ...overrides
  }
}

function layout(activeLeafId: string): TerminalLayoutSnapshot {
  return { root: null, activeLeafId, expandedLeafId: null }
}

function liveRow(
  paneKey: string,
  chat: TerminalTab,
  state: DashboardAgentRow['state'] = 'idle',
  updatedAt = 1
): DashboardAgentRow {
  return {
    paneKey,
    entry: {
      paneKey,
      tabId: chat.id,
      worktreeId: chat.worktreeId,
      state: state === 'working' ? 'working' : 'done',
      prompt: '',
      updatedAt,
      stateStartedAt: updatedAt,
      stateHistory: []
    },
    tab: chat,
    agentType: 'claude',
    rowSource: 'live',
    state,
    startedAt: updatedAt
  }
}

function sleepingRecord(paneKey: string, worktreeId: string): SleepingRecord {
  return {
    paneKey,
    tabId: paneKey.split(':')[0],
    worktreeId,
    agent: 'claude',
    providerSession: { id: `session-${paneKey}` },
    prompt: 'saved prompt',
    state: 'done',
    capturedAt: 1,
    updatedAt: 1
  } as unknown as SleepingRecord
}

function inputs(
  tabs: TerminalTab[],
  layouts: Record<string, TerminalLayoutSnapshot | undefined> = {},
  sleeping: Record<string, SleepingRecord> = {},
  activeTabId: string | null = null,
  scope: Partial<Pick<OpenChatStoreInputs, 'hostId' | 'createdByAutomation' | 'marks'>> = {}
): OpenChatStoreInputs {
  return {
    tabs,
    layouts,
    sleeping,
    activeTabId,
    hostId: 'local',
    createdByAutomation: false,
    marks: chatAutomationMarks(undefined),
    ...scope
  }
}

function keysOf(items: { paneKey: string }[]): string[] {
  return items.map((item) => item.paneKey)
}

describe('open chats as branches', () => {
  it('lists every chat of one workspace as its own branch, including split panes', () => {
    const left = tab('tab-1')
    const right = tab('tab-2')
    const rows = [
      liveRow(`tab-1:${LEAF_1}`, left),
      liveRow(`tab-1:${LEAF_2}`, left),
      liveRow(`tab-2:${LEAF_3}`, right)
    ]
    const items = buildOpenChatBranches({
      worktreeId: WT_A,
      liveRows: rows,
      ...inputs([left, right])
    })
    expect(keysOf(items)).toEqual([`tab-1:${LEAF_1}`, `tab-1:${LEAF_2}`, `tab-2:${LEAF_3}`])
    expect(items.every((item) => item.live)).toBe(true)
  })

  it('keeps idle and sleeping chats listed and skips plain shell tabs', () => {
    const idle = tab('tab-idle', { launchAgent: 'claude' })
    const sleeping = tab('tab-sleep')
    const shell = tab('tab-shell')
    const items = buildOpenChatBranches({
      worktreeId: WT_A,
      liveRows: [],
      ...inputs(
        [idle, sleeping, shell],
        {
          'tab-idle': layout(LEAF_1),
          'tab-sleep': layout(LEAF_2),
          'tab-shell': layout(LEAF_3)
        },
        { [`tab-sleep:${LEAF_2}`]: sleepingRecord(`tab-sleep:${LEAF_2}`, WT_A) }
      )
    })
    expect(keysOf(items)).toEqual([`tab-idle:${LEAF_1}`, `tab-sleep:${LEAF_2}`])
    expect(items.map((item) => item.live)).toEqual([false, false])
  })

  it('lists a chat tab that was never opened, and keeps the count once its layout arrives', () => {
    const unopened = tab('tab-1', { launchAgent: 'claude' })
    const build = (layouts: Record<string, TerminalLayoutSnapshot | undefined>) =>
      buildOpenChatBranches({
        worktreeId: WT_A,
        liveRows: [],
        ...inputs([unopened, tab('tab-2')], layouts)
      })
    const before = build({})
    expect(before.map((item) => item.row.tab.id)).toEqual(['tab-1'])
    expect(parsePaneKey(before[0].paneKey)?.tabId).toBe('tab-1')
    expect(keysOf(build({ 'tab-1': layout(LEAF_1) }))).toEqual([`tab-1:${LEAF_1}`])
  })

  it('returns the same chats whichever workspace is active', () => {
    const first = tab('tab-1', { launchAgent: 'claude' })
    const second = tab('tab-2', { launchAgent: 'codex' })
    const data = {
      worktreeId: WT_A,
      liveRows: [liveRow(`tab-2:${LEAF_2}`, second, 'working')],
      ...inputs([first, second], { 'tab-1': layout(LEAF_1), 'tab-2': layout(LEAF_2) })
    }
    const onFirst = buildOpenChatBranches({ ...data, activeTabId: 'tab-1' })
    const onSecond = buildOpenChatBranches({ ...data, activeTabId: 'tab-2' })
    expect(keysOf(onFirst)).toEqual(keysOf(onSecond))
    expect(onFirst).toHaveLength(2)
    expect(onFirst.find((item) => item.active)?.paneKey).toBe(`tab-1:${LEAF_1}`)
    expect(onSecond.find((item) => item.active)?.paneKey).toBe(`tab-2:${LEAF_2}`)
  })

  it('drops a chat once its tab is closed', () => {
    const chat = tab('tab-1', { launchAgent: 'claude' })
    const open = buildOpenChatBranches({
      worktreeId: WT_A,
      liveRows: [],
      ...inputs([chat], { 'tab-1': layout(LEAF_1) })
    })
    const closed = buildOpenChatBranches({
      worktreeId: WT_A,
      liveRows: [],
      ...inputs([], { 'tab-1': layout(LEAF_1) })
    })
    expect(open).toHaveLength(1)
    expect(closed).toHaveLength(0)
  })

  it('keeps different workspaces separate, even when they are split together', () => {
    const chatB = tab('tab-b', { worktreeId: WT_B, launchAgent: 'claude' })
    const items = buildOpenChatBranches({
      worktreeId: WT_A,
      liveRows: [],
      ...inputs([], {}, { [`tab-b:${LEAF_1}`]: sleepingRecord(`tab-b:${LEAF_1}`, WT_B) })
    })
    expect(items).toHaveLength(0)
    expect(chatB.worktreeId).toBe(WT_B)
  })

  it('gates the feature on the explicit setting only', () => {
    expect(isOpenChatBranchesEnabled(undefined)).toBe(false)
    expect(isOpenChatBranchesEnabled({})).toBe(false)
    expect(isOpenChatBranchesEnabled({ openChatsAsBranches: false })).toBe(false)
    expect(isOpenChatBranchesEnabled({ openChatsAsBranches: true })).toBe(true)
  })

  it('does not re-run a workspace selector when another workspace changes status or layout', () => {
    const chatA = tab('tab-a', { launchAgent: 'claude' })
    const chatB = tab('tab-b', { worktreeId: WT_B, launchAgent: 'claude' })
    const selectInputs = createOpenChatStoreInputsSelector(WT_B)
    const selectBranches = createOpenChatBranchSelector(WT_B)
    const rowsB = [liveRow(`tab-b:${LEAF_1}`, chatB)]
    const layoutB = layout(LEAF_1)
    const baseState = {
      tabsByWorktree: { [WT_A]: [chatA], [WT_B]: [chatB] },
      terminalLayoutsByTabId: { 'tab-a': layout(LEAF_2), 'tab-b': layoutB },
      sleepingAgentSessionsByPaneKey: {},
      repos: [],
      settings: null,
      worktreesByRepo: {},
      activeTabIdByWorktree: { [WT_B]: 'tab-b' }
    } as unknown as Parameters<typeof selectInputs>[0]
    const first = selectBranches(rowsB, selectInputs(baseState))
    const changedState = {
      ...baseState,
      terminalLayoutsByTabId: { 'tab-a': layout(LEAF_3), 'tab-b': layoutB }
    } as unknown as Parameters<typeof selectInputs>[0]
    const second = selectBranches(rowsB, selectInputs(changedState))
    expect(second).toBe(first)
  })

  it('keeps the same chats and count when the active workspace changes', () => {
    const chats = Array.from({ length: 5 }, (_, index) =>
      tab(`tab-${index + 1}`, { launchAgent: 'claude', createdAt: index + 1 })
    )
    const layouts = Object.fromEntries(chats.map((chat) => [chat.id, layout(LEAF_1)]))
    const rows = chats.map((chat) => liveRow(`${chat.id}:${LEAF_1}`, chat))
    const selectInputs = createOpenChatStoreInputsSelector(WT_A)
    const selectBranches = createOpenChatBranchSelector(WT_A)
    const base = {
      tabsByWorktree: { [WT_A]: chats, [WT_B]: [tab('tab-b', { worktreeId: WT_B })] },
      terminalLayoutsByTabId: layouts,
      sleepingAgentSessionsByPaneKey: {},
      repos: [],
      settings: null,
      worktreesByRepo: {},
      activeTabIdByWorktree: { [WT_A]: 'tab-1', [WT_B]: 'tab-b' }
    } as unknown as Parameters<typeof selectInputs>[0]
    const onA = selectBranches(rows, selectInputs(base))
    expect(onA).toHaveLength(5)
    // Switching to another workspace moves only that workspace's active tab; this card keeps its list.
    const switched = {
      ...base,
      activeTabIdByWorktree: { [WT_A]: 'tab-1', [WT_B]: 'tab-b' }
    } as unknown as Parameters<typeof selectInputs>[0]
    expect(selectBranches(rows, selectInputs(switched))).toBe(onA)
    // The card's own active chat moves the active flag, not the count.
    const focusedHere = {
      ...base,
      activeTabIdByWorktree: { [WT_A]: 'tab-4', [WT_B]: 'tab-b' }
    } as unknown as Parameters<typeof selectInputs>[0]
    const moved = selectBranches(rows, selectInputs(focusedHere))
    expect(moved).toHaveLength(5)
    expect(moved.find((item) => item.active)?.paneKey).toBe(`tab-4:${LEAF_1}`)
  })

  it('does not re-run this workspace when another workspace tab changes status or title', () => {
    const chatA = tab('tab-a', { launchAgent: 'claude' })
    const chatB = tab('tab-b', { worktreeId: WT_B, launchAgent: 'claude' })
    const selectInputs = createOpenChatStoreInputsSelector(WT_A)
    const selectBranches = createOpenChatBranchSelector(WT_A)
    const rowsA = [liveRow(`tab-a:${LEAF_1}`, chatA)]
    const baseState = {
      tabsByWorktree: { [WT_A]: [chatA], [WT_B]: [chatB] },
      terminalLayoutsByTabId: { 'tab-a': layout(LEAF_1), 'tab-b': layout(LEAF_1) },
      sleepingAgentSessionsByPaneKey: {},
      repos: [],
      settings: null,
      worktreesByRepo: {},
      activeTabIdByWorktree: { [WT_A]: 'tab-a' }
    } as unknown as Parameters<typeof selectInputs>[0]
    const first = selectBranches(rowsA, selectInputs(baseState))
    // Another workspace's tab is retitled and its layout moves; this workspace's inputs are the same objects.
    const otherChanged = {
      ...baseState,
      tabsByWorktree: { ...baseState.tabsByWorktree, [WT_B]: [{ ...chatB, title: 'renamed' }] },
      terminalLayoutsByTabId: { ...baseState.terminalLayoutsByTabId, 'tab-b': layout(LEAF_2) }
    } as unknown as Parameters<typeof selectInputs>[0]
    const second = selectBranches(rowsA, selectInputs(otherChanged))
    expect(second).toBe(first)
  })

  it('lists every chat in tab order, whichever chat is active or working', () => {
    const chats = Array.from({ length: 10 }, (_, index) =>
      tab(`tab-${index + 1}`, { launchAgent: 'claude', createdAt: index + 1 })
    )
    const layouts = Object.fromEntries(chats.map((chat) => [chat.id, layout(LEAF_1)]))
    const rows = chats.map((chat, index) =>
      liveRow(`${chat.id}:${LEAF_1}`, chat, index === 8 ? 'working' : 'idle', 500 + index)
    )
    const items = buildOpenChatBranches({
      worktreeId: WT_A,
      liveRows: rows,
      ...inputs(chats, layouts, {}, 'tab-2')
    })
    expect(items.map((item) => item.paneKey)).toEqual(chats.map((chat) => `${chat.id}:${LEAF_1}`))
  })

  it('keeps the same objects for unchanged chats when one chat updates', () => {
    const chats = Array.from({ length: 82 }, (_, index) =>
      tab(`tab-${index + 1}`, { launchAgent: 'claude', createdAt: index + 1 })
    )
    const layouts = Object.fromEntries(chats.map((chat) => [chat.id, layout(LEAF_1)]))
    const rows = chats.map((chat, index) =>
      liveRow(`tab-${index + 1}:${LEAF_1}`, chat, 'idle', 1000 + index)
    )
    const first = buildOpenChatBranches({
      worktreeId: WT_A,
      liveRows: rows,
      ...inputs(chats, layouts)
    })
    const changedRows = rows.map((row, index) =>
      index === 40 ? liveRow(row.paneKey, row.tab, 'idle', 1) : row
    )
    const second = reuseOpenChatBranchesIfEqual(
      first,
      buildOpenChatBranches({
        worktreeId: WT_A,
        liveRows: changedRows,
        ...inputs(chats, layouts)
      })
    )
    expect(second).toHaveLength(82)
    expect(second.filter((item, index) => item !== first[index])).toHaveLength(1)
  })

  it('hides an automation tab from the list and the count', () => {
    const scheduled = tab('tab-1')
    const items = buildOpenChatBranches({
      worktreeId: WT_A,
      liveRows: [liveRow(`tab-1:${LEAF_1}`, scheduled)],
      ...inputs([scheduled], {}, {}, null, {
        marks: chatAutomationMarks({ automationChats: [chatFallbackId('local', 'tab-1')] })
      })
    })
    expect(items).toHaveLength(0)
  })

  it('keeps a manual sibling tab in the same workspace', () => {
    const scheduled = tab('tab-1')
    const manual = tab('tab-2')
    const items = buildOpenChatBranches({
      worktreeId: WT_A,
      liveRows: [liveRow(`tab-1:${LEAF_1}`, scheduled), liveRow(`tab-2:${LEAF_2}`, manual)],
      ...inputs([scheduled, manual], {}, {}, null, {
        marks: chatAutomationMarks({ automationChats: [chatFallbackId('local', 'tab-1')] })
      })
    })
    expect(keysOf(items)).toEqual([`tab-2:${LEAF_2}`])
  })

  it('shows a split pane a person works in while hiding its automation pane', () => {
    const split = tab('tab-1')
    const items = buildOpenChatBranches({
      worktreeId: WT_A,
      liveRows: [liveRow(`tab-1:${LEAF_1}`, split), liveRow(`tab-1:${LEAF_2}`, split)],
      ...inputs([split], {}, {}, null, {
        marks: chatAutomationMarks({
          automationChats: [
            chatFallbackId('local', `tab-1:${LEAF_1}`),
            chatFallbackId('local', `tab-1:${LEAF_2}`)
          ],
          humanChats: [chatFallbackId('local', `tab-1:${LEAF_2}`)]
        })
      })
    })
    expect(keysOf(items)).toEqual([`tab-1:${LEAF_2}`])
  })

  it('shows a human-marked or user-resumed chat even when an automation marker matches it', () => {
    const messaged = tab('tab-1', { launchAgent: 'claude' })
    const reopened = tab('tab-2', { launchAgent: 'claude' })
    const items = buildOpenChatBranches({
      worktreeId: WT_A,
      liveRows: [],
      ...inputs(
        [messaged, reopened],
        { 'tab-1': layout(LEAF_1), 'tab-2': layout(LEAF_2) },
        {},
        null,
        {
          marks: chatAutomationMarks({
            automationChats: [chatFallbackId('local', 'tab-1'), chatFallbackId('local', 'tab-2')],
            humanChats: [chatFallbackId('local', 'tab-1')],
            userResumedTabs: [chatFallbackId('local', 'tab-2')]
          })
        }
      )
    })
    expect(keysOf(items)).toEqual([`tab-1:${LEAF_1}`, `tab-2:${LEAF_2}`])
  })

  it('hides every chat of an automation-created workspace unless a person owns it', () => {
    const first = tab('tab-1', { launchAgent: 'claude' })
    const second = tab('tab-2', { launchAgent: 'claude' })
    const items = buildOpenChatBranches({
      worktreeId: WT_A,
      liveRows: [],
      ...inputs([first, second], { 'tab-1': layout(LEAF_1), 'tab-2': layout(LEAF_1) }, {}, null, {
        createdByAutomation: true,
        marks: chatAutomationMarks({ humanChats: [chatFallbackId('local', 'tab-2')] })
      })
    })
    expect(keysOf(items)).toEqual([`tab-2:${LEAF_1}`])
  })

  it('reads the automation-created flag of this workspace from the store', () => {
    const worktree = {
      id: WT_A,
      repoId: 'repo',
      automationProvenance: { kind: 'created-by-automation' }
    } as unknown as Worktree
    const selectInputs = createOpenChatStoreInputsSelector(WT_A)
    const state = {
      tabsByWorktree: {},
      terminalLayoutsByTabId: {},
      sleepingAgentSessionsByPaneKey: {},
      activeTabIdByWorktree: {},
      repos: [],
      settings: null,
      worktreesByRepo: { repo: [worktree] }
    } as unknown as Parameters<typeof selectInputs>[0]
    expect(selectInputs(state).createdByAutomation).toBe(true)
  })

  it('returns the same chats when an unrelated setting changes', () => {
    const chats = [
      tab('tab-1', { launchAgent: 'claude' }),
      tab('tab-2', { launchAgent: 'claude', createdAt: 2 })
    ]
    const rows = chats.map((chat) => liveRow(`${chat.id}:${LEAF_1}`, chat))
    const automationChats = [chatFallbackId('local', 'tab-x')]
    const selectInputs = createOpenChatStoreInputsSelector(WT_A)
    const selectBranches = createOpenChatBranchSelector(WT_A)
    const base = {
      tabsByWorktree: { [WT_A]: chats },
      terminalLayoutsByTabId: { 'tab-1': layout(LEAF_1), 'tab-2': layout(LEAF_1) },
      sleepingAgentSessionsByPaneKey: {},
      repos: [],
      worktreesByRepo: {},
      activeTabIdByWorktree: {}
    }
    const withSettings = (chatSidebar: Record<string, unknown>) =>
      ({ ...base, settings: { chatSidebar } }) as unknown as Parameters<typeof selectInputs>[0]
    const first = selectBranches(
      rows,
      selectInputs(withSettings({ automationChats, view: 'chats' }))
    )
    const second = selectBranches(
      rows,
      selectInputs(withSettings({ automationChats, view: 'workspaces' }))
    )
    expect(first).toHaveLength(2)
    expect(second).toBe(first)
  })
})

function occurrenceOf(
  id: string,
  depth: number,
  childCount: number,
  parent?: WorktreeOccurrence<Worktree>
): WorktreeOccurrence<Worktree> {
  return {
    key: `all:${id}`,
    row: { id, repoId: 'repo-a', path: `/w/${id}` } as unknown as Worktree,
    sectionKey: 'all',
    placement: 'natural',
    sectionPath: { key: 'all' },
    parent,
    depth,
    childCount,
    isLastChild: true,
    showProjectName: false
  }
}

function planOf(occurrences: WorktreeOccurrence<Worktree>[]): WorktreeOccurrencePlan<Worktree> {
  return { bySection: new Map([['all', occurrences]]), preferredByIdentity: new Map() }
}

describe('foldEveryLineageGroup', () => {
  it('folds every nested group that has children, and never changes the set it was given', () => {
    const grandparent = occurrenceOf('gp', 0, 1)
    const parent = occurrenceOf('p', 1, 1, grandparent)
    const leaf = occurrenceOf('leaf', 2, 0, parent)
    const collapsed = new Set<string>(['lineage:other'])
    const folded = foldEveryLineageGroup(planOf([grandparent, parent, leaf]), collapsed)
    expect([...folded].sort()).toEqual(['lineage:gp', 'lineage:other', 'lineage:p'])
    expect([...collapsed]).toEqual(['lineage:other'])
  })

  it('returns the same set object when no workspace has children', () => {
    const collapsed = new Set<string>()
    expect(foldEveryLineageGroup(planOf([occurrenceOf('solo', 0, 0)]), collapsed)).toBe(collapsed)
  })

  it('returns the same set object when every parent is already folded', () => {
    const parent = occurrenceOf('p', 0, 1)
    const collapsed = new Set<string>(['lineage:p'])
    const plan = planOf([parent, occurrenceOf('c', 1, 0, parent)])
    expect(foldEveryLineageGroup(plan, collapsed)).toBe(collapsed)
  })
})
