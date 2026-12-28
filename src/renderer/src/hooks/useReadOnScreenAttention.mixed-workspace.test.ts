import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FLOATING_TERMINAL_WORKTREE_ID } from '../../../shared/workspace/identity/floating-workspace-id'
import { resolveAutoAckTabTargets } from '../attention/agent-auto-ack-targets'
import { acknowledgeViewedAutoAckTarget } from '../attention/agent-auto-ack-surfaces'
import { setPresenceGated } from '../attention/agent-auto-ack-presence'
import { onScreenAttentionTargets } from '../attention/on-screen-attention-scan'
import { createTerminalAttentionSurface } from '../components/terminal-pane/notifications/terminal-attention-surface'
import { createTestStore } from '../store/testing/app-store-test-fixture'
import { makeTab } from '../store/terminals/testing/terminal-tab.test-fixture'
import { makeTabGroup, makeUnifiedTab } from '../store/slices/tabs/tab-group.test-fixture'
import { makePaneKey } from '../../../shared/workspace-layout/stable-pane-id'
import { chatPaneKey } from '../../../shared/agent-session/view/chat-pane-address'
import { workspaceHasLiveMarker } from '../store/slices/workspace-attention/workspace-live-markers'

const WORKSPACE = 'wt-1'
const GROUP = 'group-1'
const TERMINAL_TAB = 'term-tab'
const LEAF = '11111111-1111-4111-8111-111111111111'
const TERMINAL_SUBJECT = makePaneKey(TERMINAL_TAB, LEAF)
const CHAT_TAB = 'chat-tab'
const SESSION = 'session-1'
const CHAT_SUBJECT = chatPaneKey(SESSION)

type TestStore = ReturnType<typeof createTestStore>

/** Choose terminal/chat visibility within one group while legacy activeTabId still names the terminal in either case. */
function seedMixedWorkspace(seed: {
  visible: 'terminal' | 'chat'
  unreadSubjectKeys: readonly string[]
}): { store: TestStore } {
  const store = createTestStore()
  store.setState({
    activeView: 'terminal',
    activeWorktreeId: WORKSPACE,
    activeTabId: TERMINAL_TAB,
    activeTabIdByWorktree: { [WORKSPACE]: TERMINAL_TAB },
    tabsByWorktree: { [WORKSPACE]: [makeTab({ id: TERMINAL_TAB, worktreeId: WORKSPACE })] },
    ptyIdsByTabId: { [TERMINAL_TAB]: ['pty-1'] },
    terminalLayoutsByTabId: {
      [TERMINAL_TAB]: {
        root: { type: 'leaf', leafId: LEAF },
        activeLeafId: LEAF,
        expandedLeafId: null,
        ptyIdsByLeafId: { [LEAF]: 'pty-1' }
      }
    },
    unifiedTabsByWorktree: {
      [WORKSPACE]: [
        makeUnifiedTab({ id: TERMINAL_TAB, worktreeId: WORKSPACE, groupId: GROUP }),
        makeUnifiedTab({
          id: CHAT_TAB,
          worktreeId: WORKSPACE,
          groupId: GROUP,
          contentType: 'agent-session',
          entityId: SESSION,
          agentSessionAgent: 'claude'
        })
      ]
    },
    groupsByWorktree: {
      [WORKSPACE]: [
        makeTabGroup({
          id: GROUP,
          worktreeId: WORKSPACE,
          activeTabId: seed.visible === 'chat' ? CHAT_TAB : TERMINAL_TAB,
          tabOrder: [TERMINAL_TAB, CHAT_TAB]
        })
      ]
    },
    activeGroupIdByWorktree: { [WORKSPACE]: GROUP },
    unreadAgentCompletionPanes: Object.fromEntries(
      seed.unreadSubjectKeys.map((key) => [key, 'agent-completion'])
    )
  })
  return { store }
}

function runAutoAckScan(store: TestStore): void {
  const targets = resolveAutoAckTabTargets(store.getState())
  for (const target of targets) {
    acknowledgeViewedAutoAckTarget(store.getState(), target)
  }
  store
    .getState()
    .readOnScreenAttention({ workspaceIds: [WORKSPACE], targets }, { screenArrived: true })
}

const workspaceStillHeld = (store: TestStore): boolean =>
  workspaceHasLiveMarker(store.getState(), WORKSPACE)

describe('the on-screen read in a workspace holding both a terminal and a structured chat', () => {
  it('acknowledges a focused terminal bell when it is read on screen', () => {
    const { store } = seedMixedWorkspace({ visible: 'terminal', unreadSubjectKeys: [] })
    store
      .getState()
      .markTerminalBell({ worktreeId: WORKSPACE, tabId: TERMINAL_TAB, paneKey: TERMINAL_SUBJECT })
    runAutoAckScan(store)
    expect(store.getState().unreadTerminalTabs[TERMINAL_TAB]).toBeUndefined()
    expect(workspaceStillHeld(store)).toBe(false)
  })

  it('acknowledges a selected grid card without clearing a floating terminal bell', () => {
    const { store } = seedMixedWorkspace({ visible: 'terminal', unreadSubjectKeys: [] })
    const floatingTab = 'floating-tab'
    store.setState({
      activeView: 'sessions',
      activeSessionGridTabId: TERMINAL_TAB,
      activeSessionGridWorktreeId: WORKSPACE,
      tabsByWorktree: {
        ...store.getState().tabsByWorktree,
        [FLOATING_TERMINAL_WORKTREE_ID]: [
          makeTab({ id: floatingTab, worktreeId: FLOATING_TERMINAL_WORKTREE_ID })
        ]
      },
      activeTabIdByWorktree: {
        ...store.getState().activeTabIdByWorktree,
        [FLOATING_TERMINAL_WORKTREE_ID]: floatingTab
      }
    })
    store
      .getState()
      .markTerminalBell({ worktreeId: WORKSPACE, tabId: TERMINAL_TAB, paneKey: TERMINAL_SUBJECT })
    store.getState().markTerminalBell({
      worktreeId: FLOATING_TERMINAL_WORKTREE_ID,
      tabId: floatingTab,
      paneKey: `${floatingTab}:0`
    })
    runAutoAckScan(store)
    expect(store.getState().unreadTerminalTabs[TERMINAL_TAB]).toBeUndefined()
    expect(store.getState().unreadTerminalTabs[floatingTab]).toBe('terminal-bell')
    store.setState({
      activeSessionGridTabId: floatingTab,
      activeSessionGridWorktreeId: FLOATING_TERMINAL_WORKTREE_ID
    })
    runAutoAckScan(store)
    expect(store.getState().unreadTerminalTabs[floatingTab]).toBeUndefined()
    store.getState().markTerminalBell({
      worktreeId: FLOATING_TERMINAL_WORKTREE_ID,
      tabId: floatingTab,
      paneKey: `${floatingTab}:0`
    })
    for (const target of resolveAutoAckTabTargets(store.getState(), {
      floatingPanelVisible: true
    })) {
      acknowledgeViewedAutoAckTarget(store.getState(), target)
    }
    expect(store.getState().unreadTerminalTabs[floatingTab]).toBe('terminal-bell')
  })

  it('sends the visible surface to the adapter that owns its address', () => {
    expect(
      resolveAutoAckTabTargets(
        seedMixedWorkspace({ visible: 'terminal', unreadSubjectKeys: [] }).store.getState()
      )
    ).toEqual([{ tabId: TERMINAL_TAB, worktreeId: WORKSPACE, surfaceKind: 'terminal' }])

    expect(
      resolveAutoAckTabTargets(
        seedMixedWorkspace({ visible: 'chat', unreadSubjectKeys: [] }).store.getState()
      )
    ).toEqual([
      { tabId: CHAT_TAB, worktreeId: WORKSPACE, surfaceKind: 'structured', sessionId: SESSION }
    ])
  })

  it('reading the visible terminal keeps the hidden chat unread', () => {
    const { store } = seedMixedWorkspace({
      visible: 'terminal',
      unreadSubjectKeys: [TERMINAL_SUBJECT, CHAT_SUBJECT]
    })

    runAutoAckScan(store)

    expect(store.getState().unreadAgentCompletionPanes[TERMINAL_SUBJECT]).toBeUndefined()
    expect(store.getState().unreadAgentCompletionPanes[CHAT_SUBJECT]).toBe('agent-completion')
    expect(workspaceStillHeld(store)).toBe(true)
  })

  it('reading the visible chat keeps the hidden terminal unread', () => {
    const { store } = seedMixedWorkspace({
      visible: 'chat',
      unreadSubjectKeys: [TERMINAL_SUBJECT, CHAT_SUBJECT]
    })

    runAutoAckScan(store)

    expect(store.getState().unreadAgentCompletionPanes[CHAT_SUBJECT]).toBeUndefined()
    expect(store.getState().unreadAgentCompletionPanes[TERMINAL_SUBJECT]).toBe('agent-completion')
    expect(workspaceStillHeld(store)).toBe(true)
  })

  it('clears workspace attention when the visible terminal held the only unread', () => {
    const { store } = seedMixedWorkspace({
      visible: 'terminal',
      unreadSubjectKeys: [TERMINAL_SUBJECT]
    })

    runAutoAckScan(store)

    expect(workspaceStillHeld(store)).toBe(false)
  })

  it('clears workspace attention when the visible chat held the only unread', () => {
    const { store } = seedMixedWorkspace({
      visible: 'chat',
      unreadSubjectKeys: [CHAT_SUBJECT]
    })

    runAutoAckScan(store)

    expect(workspaceStillHeld(store)).toBe(false)
  })

  it('keeps workspace attention while a hidden chat holds only its tab marker', () => {
    const { store } = seedMixedWorkspace({
      visible: 'terminal',
      unreadSubjectKeys: [TERMINAL_SUBJECT]
    })
    store.setState({ unreadTerminalTabs: { [CHAT_TAB]: 'agent-completion' } })

    runAutoAckScan(store)

    expect(store.getState().unreadTerminalTabs[CHAT_TAB]).toBe('agent-completion')
    expect(workspaceStillHeld(store)).toBe(true)
  })
})

describe('tab marker container addressing', () => {
  it('accepts a structured chat addressed by its unified tab id', () => {
    const { store } = seedMixedWorkspace({ visible: 'chat', unreadSubjectKeys: [] })

    store
      .getState()
      .markTerminalBell({ worktreeId: WORKSPACE, tabId: CHAT_TAB, paneKey: CHAT_SUBJECT })

    expect(store.getState().unreadTerminalTabs[CHAT_TAB]).toBe('terminal-bell')
  })

  it('still refuses an id no open tab owns', () => {
    const { store } = seedMixedWorkspace({ visible: 'chat', unreadSubjectKeys: [] })
    const UNKNOWN_TAB = 'tab-that-never-existed'

    // Why: the same visible chat, in the same store, is accepted below, so this refusal comes from
    // the tab ownership check rather than from an early return (on-screen, muted or unready).
    store.getState().markTerminalBell({
      worktreeId: WORKSPACE,
      tabId: UNKNOWN_TAB,
      paneKey: makePaneKey(UNKNOWN_TAB, LEAF)
    })
    store
      .getState()
      .markTerminalBell({ worktreeId: WORKSPACE, tabId: CHAT_TAB, paneKey: CHAT_SUBJECT })

    expect(store.getState().unreadTerminalTabs[CHAT_TAB]).toBe('terminal-bell')
    expect(store.getState().unreadTerminalTabs[UNKNOWN_TAB]).toBeUndefined()
  })
})

const SECOND_LEAF = '22222222-2222-4222-8222-222222222222'
const HIDDEN_SIBLING_PANE = makePaneKey(TERMINAL_TAB, SECOND_LEAF)

/** The terminal tab split in two, with the tab marker and a completion marker on each pane. */
function seedSplitTabWithMarkers(): TestStore {
  const { store } = seedMixedWorkspace({ visible: 'terminal', unreadSubjectKeys: [] })
  store.setState({
    terminalLayoutsByTabId: {
      [TERMINAL_TAB]: {
        root: {
          type: 'split',
          direction: 'vertical',
          first: { type: 'leaf', leafId: LEAF },
          second: { type: 'leaf', leafId: SECOND_LEAF }
        },
        activeLeafId: LEAF,
        expandedLeafId: null,
        ptyIdsByLeafId: { [LEAF]: 'pty-1', [SECOND_LEAF]: 'pty-2' }
      }
    },
    unreadTerminalTabs: { [TERMINAL_TAB]: 'terminal-bell' },
    unreadAgentCompletionPanes: {
      [TERMINAL_SUBJECT]: 'agent-completion',
      [HIDDEN_SIBLING_PANE]: 'agent-completion'
    }
  })
  return store
}

/** Runs the on-screen read for what is visible now, mapped the way the scan maps its targets. */
function readVisibleScreen(store: TestStore): string[] {
  const state = store.getState()
  const targets = onScreenAttentionTargets(state, resolveAutoAckTabTargets(state))
  const dismiss = vi.fn((_tabIds: string[], _paneKeys: string[]) => Promise.resolve())
  // Why: dismissReadNotifications reads window.api.notifications.dismiss; the node environment has no window.
  vi.stubGlobal('window', { api: { notifications: { dismiss } } })
  try {
    store
      .getState()
      .readOnScreenAttention(
        { workspaceIds: [WORKSPACE], targets },
        { screenArrived: false, markersRead: false }
      )
  } finally {
    vi.unstubAllGlobals()
  }
  return dismiss.mock.calls.flatMap(([, paneKeys]) => paneKeys)
}

describe('a session-grid card clears only the pane it shows', () => {
  beforeEach(() => {
    // Why: the node environment has no native idle query, so presence must not gate the viewed check.
    setPresenceGated(false)
  })

  afterEach(() => {
    setPresenceGated(true)
  })

  it('leaves a hidden sibling marker and its notification when the grid card is read', () => {
    const store = seedSplitTabWithMarkers()
    store.setState({
      activeView: 'sessions',
      activeSessionGridTabId: TERMINAL_TAB,
      activeSessionGridWorktreeId: WORKSPACE
    })

    const dismissed = readVisibleScreen(store)

    expect(store.getState().unreadTerminalTabs[TERMINAL_TAB]).toBeUndefined()
    expect(store.getState().unreadAgentCompletionPanes[TERMINAL_SUBJECT]).toBeUndefined()
    expect(store.getState().unreadAgentCompletionPanes[HIDDEN_SIBLING_PANE]).toBe(
      'agent-completion'
    )
    expect(workspaceStillHeld(store)).toBe(true)
    expect(dismissed).toContain(TERMINAL_SUBJECT)
    expect(dismissed).not.toContain(HIDDEN_SIBLING_PANE)
  })

  it('still clears the tab and every pane when the same tab is viewed in the terminal view', () => {
    const store = seedSplitTabWithMarkers()

    const dismissed = readVisibleScreen(store)

    expect(store.getState().unreadTerminalTabs[TERMINAL_TAB]).toBeUndefined()
    expect(store.getState().unreadAgentCompletionPanes).toEqual({})
    expect(dismissed).toEqual(expect.arrayContaining([TERMINAL_SUBJECT, HIDDEN_SIBLING_PANE]))
  })

  it('counts only the shown pane as viewed when the tab is a session-grid card', () => {
    const store = seedSplitTabWithMarkers()
    store.setState({
      activeView: 'sessions',
      activeSessionGridTabId: TERMINAL_TAB,
      activeSessionGridWorktreeId: WORKSPACE
    })
    const surface = createTerminalAttentionSurface(store.getState())

    expect(surface.isSurfaceViewed({ workspaceId: WORKSPACE, surfaceKey: TERMINAL_SUBJECT })).toBe(
      true
    )
    expect(
      surface.isSurfaceViewed({ workspaceId: WORKSPACE, surfaceKey: HIDDEN_SIBLING_PANE })
    ).toBe(false)
  })

  it('counts every split pane as viewed when the tab is shown in the terminal view', () => {
    const store = seedSplitTabWithMarkers()
    const surface = createTerminalAttentionSurface(store.getState())

    expect(surface.isSurfaceViewed({ workspaceId: WORKSPACE, surfaceKey: TERMINAL_SUBJECT })).toBe(
      true
    )
    expect(
      surface.isSurfaceViewed({ workspaceId: WORKSPACE, surfaceKey: HIDDEN_SIBLING_PANE })
    ).toBe(true)
  })
})
