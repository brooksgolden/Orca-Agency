import { AcceptedAgentStatuses } from '@/store/slices/agent-status/status-ownership/accepted-agent-statuses'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AGENT_STATUS_STALE_AFTER_MS } from '../../../../shared/agent-status/contracts/agent-status-freshness'
import type { AgentStatusEntry } from '../../../../shared/agent-status/contracts/agent-status-types'
import type { TerminalTab } from '../../../../shared/workspace-layout/terminal-tab-types'
import type { PaneForegroundAgentEntry } from '../../store/slices/agent-status/pane-authority/pane-foreground-agent'
import { selectForegroundAgentPaneIdsForWorktree } from '../sidebar/workspace-card/activity/worktree-card-status-inputs'
import {
  hasUnreadAgentCompletionForTerminalTab,
  resolveTerminalTabActivityStatus,
  resolveTerminalTabAttentionBadge,
  terminalTabActivityToAgentDotState,
  terminalTabHasUnreadActivity
} from './terminal-tabs/terminal-tab-activity-status'

const TAB_ID = 'tab-1'
const FIRST_LEAF_ID = '11111111-1111-4111-8111-111111111111'
const SECOND_LEAF_ID = '22222222-2222-4222-8222-222222222222'
const NOW = 10_000

const TAB: Pick<TerminalTab, 'id' | 'title'> = { id: TAB_ID, title: 'Codex' }

function entry(
  leafId: string,
  state: AgentStatusEntry['state'],
  overrides: Partial<AgentStatusEntry> = {}
): AgentStatusEntry {
  const paneKey = `${TAB_ID}:${leafId}`
  return {
    paneKey,
    state,
    prompt: '',
    updatedAt: NOW,
    stateStartedAt: NOW,
    stateHistory: [],
    agentType: 'codex',
    ...overrides
  }
}

/** One live PTY for the tab so title/liveness gates pass. */
const LIVE_PTY = { [TAB_ID]: ['pty-1'] }
const WORKTREE_ID = 'worktree-1'

function foregroundPaneIdsFor(
  paneEntries: Record<string, PaneForegroundAgentEntry>,
  leafIds: string[] = [FIRST_LEAF_ID]
): ReadonlySet<string> | undefined {
  const layout =
    leafIds.length === 1
      ? { type: 'leaf' as const, leafId: leafIds[0] }
      : {
          type: 'split' as const,
          direction: 'vertical' as const,
          first: { type: 'leaf' as const, leafId: leafIds[0] },
          second: { type: 'leaf' as const, leafId: leafIds[1] }
        }
  const state: Parameters<typeof selectForegroundAgentPaneIdsForWorktree>[0] = {
    tabsByWorktree: { [WORKTREE_ID]: [{ id: TAB_ID }] },
    terminalLayoutsByTabId: {
      [TAB_ID]: {
        root: layout,
        activeLeafId: leafIds[0],
        expandedLeafId: null,
        ptyIdsByLeafId: Object.fromEntries(leafIds.map((leafId, index) => [leafId, `pty-${index}`]))
      }
    },
    paneForegroundAgentByPaneKey: paneEntries
  }
  return selectForegroundAgentPaneIdsForWorktree(state, WORKTREE_ID)[TAB_ID]
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(NOW)
})

afterEach(() => {
  vi.useRealTimers()
})

describe('resolveTerminalTabActivityStatus', () => {
  // Stale hook identity must suppress Orca’s own permission title instead of reviving it as current needs-input evidence.
  it('does not paint a stale self-authored action-required title as a live question', () => {
    const done = entry(FIRST_LEAF_ID, 'done', {
      updatedAt: NOW - AGENT_STATUS_STALE_AFTER_MS - 1,
      stateStartedAt: NOW - AGENT_STATUS_STALE_AFTER_MS - 1
    })
    expect(
      resolveTerminalTabActivityStatus({
        tab: { id: TAB_ID, title: 'Codex - action required' },
        agentStatusByPaneKey: new AcceptedAgentStatuses(
          new Map(Object.entries({ [done.paneKey]: done }))
        ),
        ptyIdsByTabId: LIVE_PTY
      })
    ).toBe('active')
  })

  it('reports a fresh hook working state', () => {
    const working = entry(FIRST_LEAF_ID, 'working')
    expect(
      resolveTerminalTabActivityStatus({
        tab: TAB,
        agentStatusByPaneKey: new AcceptedAgentStatuses(
          new Map(Object.entries({ [working.paneKey]: working }))
        ),
        ptyIdsByTabId: LIVE_PTY
      })
    ).toBe('working')
  })

  it.each(['tab', 'pane'] as const)(
    'keeps native permission %s titles after hook freshness expires',
    (surface) => {
      const stale = entry(FIRST_LEAF_ID, 'working', {
        agentType: 'gemini',
        updatedAt: NOW - AGENT_STATUS_STALE_AFTER_MS - 1
      })
      expect(
        resolveTerminalTabActivityStatus({
          tab: { id: TAB_ID, title: '✋ Gemini CLI' },
          agentStatusByPaneKey: new AcceptedAgentStatuses(
            new Map(Object.entries({ [stale.paneKey]: stale }))
          ),
          ptyIdsByTabId: LIVE_PTY,
          runtimePaneTitlesByTabId: surface === 'pane' ? { [TAB_ID]: { 1: '✋ Gemini CLI' } } : {}
        })
      ).toBe('permission')
    }
  )

  it('reports monitoring without hiding active or actionable siblings', () => {
    const monitoring = entry(FIRST_LEAF_ID, 'working', { workingMode: 'monitoring' })
    const working = entry(SECOND_LEAF_ID, 'working')
    expect(
      resolveTerminalTabActivityStatus({
        tab: TAB,
        agentStatusByPaneKey: new AcceptedAgentStatuses(
          new Map(Object.entries({ [monitoring.paneKey]: monitoring }))
        ),
        ptyIdsByTabId: LIVE_PTY
      })
    ).toBe('monitoring')
    expect(
      resolveTerminalTabActivityStatus({
        tab: TAB,
        agentStatusByPaneKey: new AcceptedAgentStatuses(
          new Map(
            Object.entries({
              [monitoring.paneKey]: monitoring,
              [working.paneKey]: working
            })
          )
        ),
        ptyIdsByTabId: LIVE_PTY
      })
    ).toBe('working')
  })

  it('lets a needs-input pane outrank a working sibling', () => {
    const working = entry(FIRST_LEAF_ID, 'working')
    const waiting = entry(SECOND_LEAF_ID, 'waiting')
    expect(
      resolveTerminalTabActivityStatus({
        tab: TAB,
        agentStatusByPaneKey: new AcceptedAgentStatuses(
          new Map(
            Object.entries({
              [working.paneKey]: working,
              [waiting.paneKey]: waiting
            })
          )
        ),
        ptyIdsByTabId: LIVE_PTY
      })
    ).toBe('permission')
  })

  it('reports a completed turn as done', () => {
    const done = entry(FIRST_LEAF_ID, 'done')
    expect(
      resolveTerminalTabActivityStatus({
        tab: TAB,
        agentStatusByPaneKey: new AcceptedAgentStatuses(
          new Map(Object.entries({ [done.paneKey]: done }))
        ),
        ptyIdsByTabId: LIVE_PTY
      })
    ).toBe('done')
  })

  it.each([
    ['success', 'done'],
    ['failure', 'failed'],
    // A user's Stop reads interrupted; a turn anything else cut short is a fault, like a failure.
    ['cancellation', 'interrupted'],
    ['interruption', 'failed'],
    ['unconfirmed', 'unconfirmed']
  ] as const)('reports a %s done as %s, matching the worktree card', (outcome, status) => {
    const ended = entry(FIRST_LEAF_ID, 'done', {
      mainAgent: { state: 'done', outcome, stateStartedAt: NOW }
    })
    expect(
      resolveTerminalTabActivityStatus({
        tab: TAB,
        agentStatusByPaneKey: new AcceptedAgentStatuses(
          new Map(Object.entries({ [ended.paneKey]: ended }))
        ),
        ptyIdsByTabId: LIVE_PTY
      })
    ).toBe(status)
  })

  it("reads an old host's user-stop flag as interrupted", () => {
    const stopped = entry(FIRST_LEAF_ID, 'done', { interrupted: true })
    expect(
      resolveTerminalTabActivityStatus({
        tab: TAB,
        agentStatusByPaneKey: new AcceptedAgentStatuses(
          new Map(Object.entries({ [stopped.paneKey]: stopped }))
        ),
        ptyIdsByTabId: LIVE_PTY
      })
    ).toBe('interrupted')
  })

  it('reports a failed done as failed, and not as a clean finish', () => {
    const failed = entry(FIRST_LEAF_ID, 'done', {
      mainAgent: { state: 'done', outcome: 'failure', stateStartedAt: NOW }
    })
    const finished = entry(SECOND_LEAF_ID, 'done')
    expect(
      resolveTerminalTabActivityStatus({
        tab: TAB,
        agentStatusByPaneKey: new AcceptedAgentStatuses(
          new Map(Object.entries({ [failed.paneKey]: failed, [finished.paneKey]: finished }))
        ),
        ptyIdsByTabId: LIVE_PTY
      })
    ).toBe('failed')
  })

  it('reads a main agent that failed while its subagent works as failed; success or stop as working', () => {
    const status = (outcome: 'failure' | 'success' | 'cancellation') => {
      const held = entry(FIRST_LEAF_ID, 'working', {
        mainAgent: { state: 'done', outcome, stateStartedAt: NOW }
      })
      return resolveTerminalTabActivityStatus({
        tab: TAB,
        agentStatusByPaneKey: new AcceptedAgentStatuses(
          new Map(Object.entries({ [held.paneKey]: held }))
        ),
        ptyIdsByTabId: LIVE_PTY
      })
    }
    expect(status('failure')).toBe('failed')
    expect(resolveTerminalTabAttentionBadge({ status: status('failure'), hasUnread: false })).toBe(
      'failed'
    )
    expect(status('success')).toBe('working')
    expect(status('cancellation')).toBe('working')
  })

  it("does not let a finished sibling mask a user's Stop", () => {
    const interrupted = entry(FIRST_LEAF_ID, 'done', {
      mainAgent: { state: 'done', outcome: 'cancellation', stateStartedAt: NOW }
    })
    const finished = entry(SECOND_LEAF_ID, 'done')
    expect(
      resolveTerminalTabActivityStatus({
        tab: TAB,
        agentStatusByPaneKey: new AcceptedAgentStatuses(
          new Map(
            Object.entries({
              [interrupted.paneKey]: interrupted,
              [finished.paneKey]: finished
            })
          )
        ),
        ptyIdsByTabId: LIVE_PTY
      })
    ).toBe('interrupted')
  })

  it('falls back to a live working title when hook status is stale', () => {
    const stale = entry(FIRST_LEAF_ID, 'done', { updatedAt: 0 })
    vi.setSystemTime(31 * 60 * 1000)
    expect(
      resolveTerminalTabActivityStatus({
        tab: { id: TAB_ID, title: 'Codex working' },
        agentStatusByPaneKey: new AcceptedAgentStatuses(
          new Map(Object.entries({ [stale.paneKey]: stale }))
        ),
        ptyIdsByTabId: LIVE_PTY
      })
    ).toBe('working')
  })

  it('attributes a providerless spinner to a process-read foreground pane without hook rows', () => {
    const foregroundAgentPaneIds = foregroundPaneIdsFor({
      [`${TAB_ID}:${FIRST_LEAF_ID}`]: {
        agent: 'claude',
        agentEvidence: 'process-read',
        shellForeground: false
      }
    })
    expect(foregroundAgentPaneIds?.has(FIRST_LEAF_ID)).toBe(true)
    expect(
      resolveTerminalTabActivityStatus({
        tab: { id: TAB_ID, title: 'Terminal 1' },
        agentStatusByPaneKey: new AcceptedAgentStatuses(new Map(Object.entries({}))),
        runtimePaneTitlesByTabId: { [TAB_ID]: { 1: '\u283c demo-repo' } },
        ptyIdsByTabId: LIVE_PTY,
        terminalLayout: {
          root: { type: 'leaf', leafId: FIRST_LEAF_ID },
          activeLeafId: FIRST_LEAF_ID,
          expandedLeafId: null
        },
        foregroundAgentPaneIds
      })
    ).toBe('working')
  })

  it.each([
    ['absent', {}],
    [
      'untrusted launch-record evidence',
      {
        [`${TAB_ID}:${FIRST_LEAF_ID}`]: {
          agent: 'claude' as const,
          agentEvidence: 'launch-record' as const,
          shellForeground: false
        }
      }
    ],
    [
      'shell foreground evidence',
      {
        [`${TAB_ID}:${FIRST_LEAF_ID}`]: {
          agent: 'claude' as const,
          agentEvidence: 'process-read' as const,
          shellForeground: true
        }
      }
    ]
  ])('does not promote a providerless spinner with %s', (_label, paneEntries) => {
    const foregroundAgentPaneIds = foregroundPaneIdsFor(paneEntries)
    expect(
      resolveTerminalTabActivityStatus({
        tab: { id: TAB_ID, title: 'Terminal 1' },
        agentStatusByPaneKey: new AcceptedAgentStatuses(new Map(Object.entries({}))),
        runtimePaneTitlesByTabId: { [TAB_ID]: { 1: '\u283c demo-repo' } },
        ptyIdsByTabId: LIVE_PTY,
        terminalLayout: {
          root: { type: 'leaf', leafId: FIRST_LEAF_ID },
          activeLeafId: FIRST_LEAF_ID,
          expandedLeafId: null
        },
        foregroundAgentPaneIds
      })
    ).toBe('active')
  })

  it('does not let sibling-pane foreground ownership promote an anonymous spinner', () => {
    const foregroundAgentPaneIds = foregroundPaneIdsFor(
      {
        [`${TAB_ID}:${SECOND_LEAF_ID}`]: {
          agent: 'claude',
          agentEvidence: 'process-read',
          shellForeground: false
        }
      },
      [FIRST_LEAF_ID, SECOND_LEAF_ID]
    )
    expect(foregroundAgentPaneIds?.has(FIRST_LEAF_ID)).toBe(false)
    expect(foregroundAgentPaneIds?.has(SECOND_LEAF_ID)).toBe(true)
    expect(
      resolveTerminalTabActivityStatus({
        tab: { id: TAB_ID, title: 'Terminal 1' },
        agentStatusByPaneKey: new AcceptedAgentStatuses(new Map(Object.entries({}))),
        runtimePaneTitlesByTabId: { [TAB_ID]: { 1: '\u283c demo-repo', 2: 'repository' } },
        ptyIdsByTabId: LIVE_PTY,
        terminalLayout: {
          root: {
            type: 'split',
            direction: 'vertical',
            first: { type: 'leaf', leafId: FIRST_LEAF_ID },
            second: { type: 'leaf', leafId: SECOND_LEAF_ID }
          },
          activeLeafId: FIRST_LEAF_ID,
          expandedLeafId: null
        },
        foregroundAgentPaneIds
      })
    ).toBe('active')
  })

  it('does not revive an unconfirmed restored row from its preserved title', () => {
    const restored = entry(FIRST_LEAF_ID, 'working', { restoredUnconfirmed: true })
    expect(
      resolveTerminalTabActivityStatus({
        tab: { id: TAB_ID, title: 'Codex working' },
        agentStatusByPaneKey: new AcceptedAgentStatuses(
          new Map(Object.entries({ [restored.paneKey]: restored }))
        ),
        ptyIdsByTabId: LIVE_PTY
      })
    ).toBe('active')
  })

  it('keeps an independently live sibling title visible beside an unconfirmed row', () => {
    const restored = entry(FIRST_LEAF_ID, 'working', { restoredUnconfirmed: true })
    expect(
      resolveTerminalTabActivityStatus({
        tab: TAB,
        agentStatusByPaneKey: new AcceptedAgentStatuses(
          new Map(Object.entries({ [restored.paneKey]: restored }))
        ),
        runtimePaneTitlesByTabId: { [TAB_ID]: { 1: 'Codex working', 2: 'Claude working' } },
        ptyIdsByTabId: LIVE_PTY,
        terminalLayout: {
          root: {
            type: 'split',
            direction: 'vertical',
            first: { type: 'leaf', leafId: FIRST_LEAF_ID },
            second: { type: 'leaf', leafId: SECOND_LEAF_ID }
          },
          activeLeafId: FIRST_LEAF_ID,
          expandedLeafId: null
        }
      })
    ).toBe('working')
  })

  it('de-spins a stale working tab on an epoch bump without a new map reference', () => {
    // Freshness epochs can stale a row without replacing its map; invalidate cached flags so abandoned tabs stop spinning.
    const working = entry(FIRST_LEAF_ID, 'working')
    const agentStatusByPaneKey = new AcceptedAgentStatuses(
      new Map(Object.entries({ [working.paneKey]: working }))
    )
    expect(
      resolveTerminalTabActivityStatus({
        tab: TAB,
        agentStatusByPaneKey,
        agentStatusEpoch: 0,
        ptyIdsByTabId: LIVE_PTY
      })
    ).toBe('working')

    vi.setSystemTime(31 * 60 * 1000)
    expect(
      resolveTerminalTabActivityStatus({
        tab: TAB,
        agentStatusByPaneKey,
        agentStatusEpoch: 1,
        ptyIdsByTabId: LIVE_PTY
      })
    ).toBe('active')
  })

  it('does not treat a preserved title on a sleeping tab as activity', () => {
    expect(
      resolveTerminalTabActivityStatus({
        tab: { id: TAB_ID, title: 'Codex working' },
        runtimePaneTitlesByTabId: { [TAB_ID]: { 1: 'Codex working' } },
        ptyIdsByTabId: { [TAB_ID]: [] }
      })
    ).toBe('inactive')
  })

  it('reads a needs-input hook as permission', () => {
    const blocked = entry(FIRST_LEAF_ID, 'blocked')
    expect(
      resolveTerminalTabActivityStatus({
        tab: TAB,
        agentStatusByPaneKey: new AcceptedAgentStatuses(
          new Map(Object.entries({ [blocked.paneKey]: blocked }))
        ),
        ptyIdsByTabId: LIVE_PTY
      })
    ).toBe('permission')
  })

  it('reads a legacy numeric pane key, matching the sidebar summary', () => {
    const working = entry(FIRST_LEAF_ID, 'working', { paneKey: `${TAB_ID}:3` })
    expect(
      resolveTerminalTabActivityStatus({
        tab: TAB,
        agentStatusByPaneKey: new AcceptedAgentStatuses(
          new Map(Object.entries({ [working.paneKey]: working }))
        ),
        ptyIdsByTabId: LIVE_PTY
      })
    ).toBe('working')
  })

  it('reports a live shell with no agent as active (no activity glyph)', () => {
    expect(
      resolveTerminalTabActivityStatus({
        tab: { id: TAB_ID, title: 'zsh' },
        ptyIdsByTabId: LIVE_PTY
      })
    ).toBe('active')
  })
})

describe('hasUnreadAgentCompletionForTerminalTab', () => {
  it('matches unread completion panes to their owning tab', () => {
    expect(
      hasUnreadAgentCompletionForTerminalTab(
        {
          [`${TAB_ID}:${FIRST_LEAF_ID}`]: true,
          [`tab-2:${SECOND_LEAF_ID}`]: true
        },
        TAB_ID
      )
    ).toBe(true)
  })

  it('ignores completion panes owned by other tabs', () => {
    expect(
      hasUnreadAgentCompletionForTerminalTab({ [`tab-2:${SECOND_LEAF_ID}`]: true }, TAB_ID)
    ).toBe(false)
    expect(hasUnreadAgentCompletionForTerminalTab(undefined, TAB_ID)).toBe(false)
  })

  // Why: the param accepts boolean maps, so a cleared-to-`false` marker must not read as unread.
  it('ignores a falsy marker left on the owning tab', () => {
    expect(
      hasUnreadAgentCompletionForTerminalTab({ [`${TAB_ID}:${FIRST_LEAF_ID}`]: false }, TAB_ID)
    ).toBe(false)
  })

  it('preserves first-colon ownership for legacy and malformed pane keys', () => {
    expect(hasUnreadAgentCompletionForTerminalTab({ [TAB_ID]: true }, TAB_ID)).toBe(true)
    expect(hasUnreadAgentCompletionForTerminalTab({ [`${TAB_ID}:3`]: true }, TAB_ID)).toBe(true)
    expect(
      hasUnreadAgentCompletionForTerminalTab(
        { [`${TAB_ID}:${FIRST_LEAF_ID}:suffix`]: true },
        TAB_ID
      )
    ).toBe(true)
    expect(
      hasUnreadAgentCompletionForTerminalTab({ [`${TAB_ID}0:${SECOND_LEAF_ID}`]: true }, TAB_ID)
    ).toBe(false)
  })

  it('changes only the owning tab when immutable marker snapshots add and clear unread', () => {
    const before = { [`tab-2:${SECOND_LEAF_ID}`]: true }
    const added = { ...before, [`${TAB_ID}:${FIRST_LEAF_ID}`]: true }
    const cleared = { ...added, [`${TAB_ID}:${FIRST_LEAF_ID}`]: undefined }

    expect(hasUnreadAgentCompletionForTerminalTab(before, TAB_ID)).toBe(false)
    expect(hasUnreadAgentCompletionForTerminalTab(added, TAB_ID)).toBe(true)
    expect(hasUnreadAgentCompletionForTerminalTab(cleared, TAB_ID)).toBe(false)
    expect(hasUnreadAgentCompletionForTerminalTab(before, 'tab-2')).toBe(true)
    expect(hasUnreadAgentCompletionForTerminalTab(added, 'tab-2')).toBe(true)
    expect(hasUnreadAgentCompletionForTerminalTab(cleared, 'tab-2')).toBe(true)
  })

  it('indexes one immutable marker snapshot once across all mounted tab lookups', () => {
    const ownKeys = vi.fn(Reflect.ownKeys)
    let valueReads = 0
    const markers: Record<string, true> = Object.fromEntries(
      Array.from({ length: 1_000 }, (_, index) => [`owner-${index}:leaf`, true] as const)
    )
    const unread = new Proxy<Record<string, true>>(markers, {
      ownKeys,
      get: (target, property, receiver) => {
        valueReads += 1
        // oxlint-disable-next-line anti-slop/no-reflect-get -- Proxy `get` trap: only Reflect.get forwards a raw string|symbol key with the proxy receiver.
        return Reflect.get(target, property, receiver)
      }
    })

    for (let publication = 0; publication < 5; publication += 1) {
      for (let tab = 0; tab < 500; tab += 1) {
        expect(hasUnreadAgentCompletionForTerminalTab(unread, `absent-${tab}`)).toBe(false)
      }
    }

    expect(ownKeys).toHaveBeenCalledTimes(1)
    expect(valueReads).toBe(1_000)
  })
})

describe('resolveTerminalTabAttentionBadge', () => {
  it('prefers working, then permission, then unread, then done', () => {
    expect(resolveTerminalTabAttentionBadge({ status: 'working', hasUnread: true })).toBe('working')
    expect(resolveTerminalTabAttentionBadge({ status: 'permission', hasUnread: true })).toBe(
      'permission'
    )
    expect(resolveTerminalTabAttentionBadge({ status: 'monitoring', hasUnread: true })).toBe(
      'monitoring'
    )
    expect(resolveTerminalTabAttentionBadge({ status: 'done', hasUnread: true })).toBe('unread')
    expect(resolveTerminalTabAttentionBadge({ status: 'done', hasUnread: false })).toBe('done')
    expect(resolveTerminalTabAttentionBadge({ status: 'interrupted', hasUnread: false })).toBe(
      'interrupted'
    )
    expect(resolveTerminalTabAttentionBadge({ status: 'active', hasUnread: false })).toBeNull()
  })
})

describe('terminalTabHasUnreadActivity', () => {
  it.each(['terminal-bell', 'agent-completion', 'manual-mark-unread', 'legacy'] as const)(
    'recognizes a classified %s tab marker without a completion pane',
    (reason) => {
      expect(
        terminalTabHasUnreadActivity({
          terminalTabId: TAB_ID,
          unreadTerminalTabs: { [TAB_ID]: reason },
          unreadAgentCompletionPanes: {}
        })
      ).toBe(true)
    }
  )

  it.each([false, undefined])('ignores a cleared tab marker (%s)', (marker) => {
    expect(
      terminalTabHasUnreadActivity({
        terminalTabId: TAB_ID,
        unreadTerminalTabs: { [TAB_ID]: marker },
        unreadAgentCompletionPanes: {}
      })
    ).toBe(false)
  })

  it('is true for a tab bell or completion pane', () => {
    expect(
      terminalTabHasUnreadActivity({
        terminalTabId: TAB_ID,
        unreadTerminalTabs: { [TAB_ID]: true },
        unreadAgentCompletionPanes: {}
      })
    ).toBe(true)
    expect(
      terminalTabHasUnreadActivity({
        terminalTabId: TAB_ID,
        unreadTerminalTabs: {},
        unreadAgentCompletionPanes: { [`${TAB_ID}:${FIRST_LEAF_ID}`]: true }
      })
    ).toBe(true)
  })
})

describe('terminalTabActivityToAgentDotState', () => {
  it('maps glyph statuses and drops quiet ones', () => {
    expect(terminalTabActivityToAgentDotState('working')).toBe('working')
    expect(terminalTabActivityToAgentDotState('monitoring')).toBe('monitoring')
    expect(terminalTabActivityToAgentDotState('permission')).toBe('permission')
    expect(terminalTabActivityToAgentDotState('done')).toBe('done')
    expect(terminalTabActivityToAgentDotState('interrupted')).toBe('interrupted')
    expect(terminalTabActivityToAgentDotState('active')).toBeNull()
    expect(terminalTabActivityToAgentDotState('inactive')).toBeNull()
  })
})
