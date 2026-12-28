import { acceptedAgentStatuses } from '@/store/slices/agent-status/status-ownership/accepted-agent-statuses'
import { createStore } from 'zustand/vanilla'
import { describe, expect, it, vi } from 'vitest'
import type { AgentStatusEntry } from '../../../shared/agent-status/contracts/agent-status-types'
import type { RuntimeStatuses } from '@/store/slices/runtime-status/views/runtime-status-owner'
import type { AppState } from '@/store/types'
import type { AgentProviderSessionMetadata } from '../../../shared/agent-session/lifecycle/agent-session-resume'
import type { TerminalTab } from '../../../shared/workspace-layout/terminal-tab-types'
import { aiVaultTitleSyncInputsChanged } from './agent-session/history/title-sync/ai-vault-tab-title-sync-inputs'
import { startAiVaultTabTitleSync } from './agent-session/history/title-sync/ai-vault-tab-title-sync'

const COLLECTIONS = [
  'agentStatusByPaneKey',
  'agentConversationsByPaneKey',
  'sleepingAgentSessionsByPaneKey'
] as const
type Collection = (typeof COLLECTIONS)[number]

function makeState(count = 1): AppState {
  const live: Record<string, AgentStatusEntry> = {}
  const retained: AppState['agentConversationsByPaneKey'] = {}
  const sleeping: AppState['sleepingAgentSessionsByPaneKey'] = {}
  const tabs: TerminalTab[] = []
  for (let index = 0; index < count * 3; index++) {
    const tab: TerminalTab = {
      id: `tab-${index}`,
      worktreeId: 'wt-title',
      ptyId: null,
      title: 'Agent',
      customTitle: null,
      color: null,
      sortOrder: index,
      createdAt: 1
    }
    const entry = {
      paneKey: `${tab.id}:00000000-0000-4000-8000-000000000001`,
      tabId: tab.id,
      worktreeId: tab.worktreeId,
      agentType: 'codex' as const,
      providerSession: { key: 'session_id' as const, id: `session-${index}` },
      state: 'done' as const,
      prompt: '',
      updatedAt: 1,
      stateStartedAt: 1,
      stateHistory: []
    }
    tabs.push(tab)
    if (index < count) {
      live[entry.paneKey] = entry
    } else if (index < count * 2) {
      retained[entry.paneKey] = {
        paneKey: entry.paneKey,
        worktreeId: tab.worktreeId,
        executionHostId: 'local',
        connectionId: null,
        agent: 'codex',
        providerSession: entry.providerSession
      }
    } else {
      sleeping[entry.paneKey] = {
        ...entry,
        agent: 'codex',
        capturedAt: 1,
        origin: 'worktree-sleep'
      }
    }
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only the populated title-sync collections and setter are read by this fixture.
  return {
    agentStatusByPaneKey: acceptedAgentStatuses(Object.entries(live)),
    agentConversationsByPaneKey: retained,
    sleepingAgentSessionsByPaneKey: sleeping,
    tabsByWorktree: { 'wt-title': tabs },
    terminalLayoutsByTabId: {},
    activeWorktreeId: 'wt-title',
    activeWorkspaceExecutionHostId: 'local',
    worktreesByRepo: { fixture: [{ id: 'wt-title', repoId: 'fixture', hostId: 'local' }] },
    detectedWorktreesByRepo: {},
    folderWorkspaces: [],
    repos: [],
    settings: {},
    setAiVaultTabTitle: vi.fn()
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the subscription reads only the explicitly populated collections and mocked title setter in this fixture.
  } as unknown as AppState
}

function records(state: AppState, collection: Collection) {
  return collection === 'agentStatusByPaneKey'
    ? Object.fromEntries(state.agentStatusByPaneKey)
    : state[collection]
}

function replaceRecord(
  state: AppState,
  collection: Collection,
  paneKey: string,
  value: object | null
): AppState {
  if (collection === 'agentStatusByPaneKey') {
    const next = state.agentStatusByPaneKey.replace([[paneKey, value as AgentStatusEntry | null]])
    next.prepare()()
    return { ...state, agentStatusByPaneKey: next }
  }
  const next = { ...state[collection] }
  if (value === null) {
    delete next[paneKey]
  } else {
    Object.assign(next, { [paneKey]: value })
  }
  return { ...state, [collection]: next }
}

function replaceProvider(
  state: AppState,
  collection: Collection,
  providerSession: AgentProviderSessionMetadata
): AppState {
  const entries = records(state, collection)
  const paneKey = Object.keys(entries)[0]
  return replaceRecord(state, collection, paneKey, { ...entries[paneKey], providerSession })
}

async function collectGarbage(): Promise<void> {
  if (typeof globalThis.gc !== 'function') {
    throw new Error('Run with the repository Vitest --expose-gc config')
  }
  for (let round = 0; round < 3; round++) {
    await new Promise<void>((resolve) => setImmediate(resolve))
    globalThis.gc()
  }
}

describe('AI Vault title subscription inputs', () => {
  it('does not enumerate unchanged retained and sleeping maps during live status writes', () => {
    const state = makeState(500)
    let unchangedEnumerations = 0
    const observeEnumerations = <T extends object>(records: T): T =>
      new Proxy(records, {
        ownKeys(target) {
          unchangedEnumerations++
          return Reflect.ownKeys(target)
        }
      })
    state.agentConversationsByPaneKey = observeEnumerations(state.agentConversationsByPaneKey)
    state.sleepingAgentSessionsByPaneKey = observeEnumerations(state.sleepingAgentSessionsByPaneKey)
    const store = createStore<AppState>(() => state)
    const statuses: RuntimeStatuses = new Map()
    const scheduleReconcile = vi.fn(() => () => {})
    const stop = startAiVaultTabTitleSync({
      getState: store.getState,
      subscribe: (listener) =>
        store.subscribe((current, previous) => listener(current, previous, statuses, statuses)),
      readStatuses: () => statuses,
      scheduleReconcile,
      resolveSessionTitles: vi.fn()
    })
    // Initial ownership recovery scans all records once; unchanged live writes must not repeat it.
    unchangedEnumerations = 0
    try {
      const paneKey = [...state.agentStatusByPaneKey.keys()][0]
      for (let index = 0; index < 50; index++) {
        store.setState((current) =>
          replaceRecord(current, 'agentStatusByPaneKey', paneKey, {
            ...current.agentStatusByPaneKey.get(paneKey)!,
            updatedAt: index + 2
          })
        )
      }
      expect(unchangedEnumerations).toBe(0)
      expect(scheduleReconcile).toHaveBeenCalledTimes(1)
    } finally {
      stop()
    }
  })

  it.each(COLLECTIONS)(
    'still detects provider changes in %s with other maps reused',
    (collection) => {
      for (const patch of [
        { id: 'changed' },
        { key: 'conversation_id' as const },
        { transcriptPath: '/changed/session' }
      ]) {
        const state = makeState()
        const provider = Object.values(records(state, collection))[0].providerSession!
        expect(
          aiVaultTitleSyncInputsChanged(
            replaceProvider(state, collection, { ...provider, ...patch }),
            state
          )
        ).toBe(true)
      }
      const state = makeState()
      const provider = Object.values(records(state, collection))[0].providerSession!
      expect(
        aiVaultTitleSyncInputsChanged(replaceProvider(state, collection, { ...provider }), state)
      ).toBe(false)
    }
  )

  it.each(COLLECTIONS)('detects additions and removals in %s', (collection) => {
    const state = makeState()
    const entries = records(state, collection)
    const paneKey = Object.keys(entries)[0]
    const empty = replaceRecord(state, collection, paneKey, null)
    expect(aiVaultTitleSyncInputsChanged(empty, state)).toBe(true)
    const restored = replaceRecord(empty, collection, paneKey, entries[paneKey])
    expect(aiVaultTitleSyncInputsChanged(restored, empty)).toBe(true)
  })

  it.each(COLLECTIONS)('detects agent and pane ownership changes in %s', (collection) => {
    const agentField = collection === 'agentStatusByPaneKey' ? 'agentType' : 'agent'
    for (const patch of [
      { [agentField]: 'claude' },
      { [agentField]: 'gemini' },
      { worktreeId: 'other' },
      { paneKey: 'other' }
    ]) {
      const state = makeState()
      const entries = records(state, collection)
      const paneKey = Object.keys(entries)[0]
      const changed = replaceRecord(state, collection, paneKey, { ...entries[paneKey], ...patch })
      expect(aiVaultTitleSyncInputsChanged(changed, state)).toBe(true)
    }
  })

  it('still checks workspace ownership after unchanged record collections', () => {
    const state = makeState()
    for (const host of ['ssh:host-1', 'runtime:server-1'] as const) {
      expect(
        aiVaultTitleSyncInputsChanged(
          {
            ...state,
            agentStatusByPaneKey: state.agentStatusByPaneKey,
            activeWorkspaceExecutionHostId: host
          },
          state
        )
      ).toBe(true)
    }
  })

  it('skips owner rescans for rank-only rows but reports a conversation workspace moving host', () => {
    // No active selection, so the row's host decides ownership.
    const state = {
      ...makeState(200),
      activeWorktreeId: null,
      activeWorkspaceExecutionHostId: null
    }
    const row = state.worktreesByRepo.fixture[0]
    const tabs = Object.values(state.tabsByWorktree).flat()
    const tabValues = vi.spyOn(state.tabsByWorktree, 'wt-title', 'get').mockReturnValue(tabs)
    // A rank/unread patch replaces the row map without changing who owns any row.
    const ranked: AppState = {
      ...state,
      worktreesByRepo: { fixture: [{ ...row, sortOrder: 5, isUnread: true }] }
    }
    expect(aiVaultTitleSyncInputsChanged(ranked, state)).toBe(false)
    expect(tabValues).not.toHaveBeenCalled()

    const settingsOnly: AppState = { ...ranked, settings: structuredClone(ranked.settings) }
    expect(aiVaultTitleSyncInputsChanged(settingsOnly, ranked)).toBe(false)
    const initialReads = tabValues.mock.calls.length
    expect(initialReads).toBeLessThanOrEqual(2)
    expect(aiVaultTitleSyncInputsChanged({ ...settingsOnly }, settingsOnly)).toBe(false)
    // The shared owner index and request collection each read a bucket once, then reuse it.
    expect(tabValues.mock.calls.length).toBe(initialReads)

    const moved: AppState = {
      ...settingsOnly,
      worktreesByRepo: {
        fixture: [{ ...row, hostId: 'runtime:server-1', runtimeOwnerEnvironmentId: 'server-1' }]
      }
    }
    expect(aiVaultTitleSyncInputsChanged(moved, settingsOnly)).toBe(true)
  })

  it("releases a closed tab's status and tab maps after an update that skips the owner comparison", async () => {
    function cacheThenCloseTab() {
      const open = makeState(3)
      // An owner-only update caches request membership for the open tabs.
      const ownerOnly: AppState = { ...open, settings: structuredClone(open.settings) }
      expect(aiVaultTitleSyncInputsChanged(ownerOnly, open)).toBe(false)
      // Closing a tab replaces membership maps and returns before any owner comparison.
      const [closedPane] = open.agentStatusByPaneKey.keys()
      const agentStatusByPaneKey = acceptedAgentStatuses(
        [...open.agentStatusByPaneKey].filter(([key]) => key !== closedPane)
      )
      const closed: AppState = {
        ...ownerOnly,
        agentStatusByPaneKey,
        tabsByWorktree: { 'wt-title': open.tabsByWorktree['wt-title'].slice(1) }
      }
      expect(aiVaultTitleSyncInputsChanged(closed, ownerOnly)).toBe(true)
      return {
        closed,
        retired: [new WeakRef(open.agentStatusByPaneKey), new WeakRef(open.tabsByWorktree)]
      }
    }

    const { closed, retired } = cacheThenCloseTab()
    await collectGarbage()

    expect(retired.map((ref) => ref.deref())).toEqual([undefined, undefined])
    expect(
      aiVaultTitleSyncInputsChanged(
        { ...closed, settings: structuredClone(closed.settings) },
        closed
      )
    ).toBe(false)
  })

  it('still checks active panes and stored titles after unchanged record collections', () => {
    const state = makeState()
    const agentStatusByPaneKey = state.agentStatusByPaneKey
    expect(
      aiVaultTitleSyncInputsChanged(
        {
          ...state,
          agentStatusByPaneKey,
          terminalLayoutsByTabId: {
            'tab-0': { root: null, activeLeafId: 'other', expandedLeafId: null }
          }
        },
        state
      )
    ).toBe(true)
    const tabs = state.tabsByWorktree['wt-title']
    expect(
      aiVaultTitleSyncInputsChanged(
        {
          ...state,
          agentStatusByPaneKey,
          tabsByWorktree: {
            'wt-title': [
              {
                ...tabs[0],
                aiVaultTitle: { agent: 'codex', sessionId: 'session-0', title: 'New title' }
              },
              ...tabs.slice(1)
            ]
          }
        },
        state
      )
    ).toBe(true)
  })
})
