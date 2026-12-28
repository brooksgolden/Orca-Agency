import { describe, expect, it, vi } from 'vitest'
import { AI_VAULT_ANTIGRAVITY_SESSION_TITLES_RUNTIME_CAPABILITY } from '../../../../../../shared/ai-vault/contracts/ai-vault-runtime-capabilities'
import type { AiVaultSessionTitleRequest } from '../../../../../../shared/ai-vault/contracts/ai-vault-session-title'
import type { RuntimeStatus } from '../../../../../../shared/remote-runtime/session-graph/runtime-session-contracts'
import type { RuntimeStatuses } from '@/store/slices/runtime-status/views/runtime-status-owner'
import { startAiVaultTabTitleSync } from './ai-vault-tab-title-sync'
import { makeState } from './ai-vault-tab-title-test-fixture'

function runtimeStatus(capabilities: string[]): RuntimeStatus {
  return {
    runtimeId: 'runtime-1',
    rendererGraphEpoch: 1,
    graphStatus: 'ready',
    authoritativeWindowId: null,
    liveTabCount: 0,
    liveLeafCount: 0,
    capabilities
  }
}

import { buildChatSidebarRows } from '@/components/sidebar/chat-sidebar-rows'
import { chatSidebarListItems } from '@/components/sidebar/chat-sidebar-groups'
import {
  chatSession,
  chatState,
  chatTab,
  chatWorktree
} from '@/components/sidebar/chat-sidebar-test-fixtures'
import { clearTransientTerminalState } from '@/store/terminals/hydration/terminal-transient-state'

describe('AI Vault tab title sync', () => {
  it.each(['claude', 'codex'] as const)(
    'keeps an idle %s tab nested after restart before any title lookup finishes',
    async (agent) => {
      const store = makeState({
        agent,
        executionHostId: 'ssh:dev-box',
        worktreeId: chatWorktree.id,
        path: chatWorktree.path
      })
      let runScheduled: (() => void) | undefined
      const stop = startAiVaultTabTitleSync({
        getState: store.getState,
        subscribe: (listener) =>
          store.subscribe((next, previous) => listener(next, previous, new Map(), new Map())),
        readStatuses: () => new Map(),
        scheduleReconcile: (callback) => {
          runScheduled = callback
          return () => {}
        },
        resolveSessionTitles: async () => ({ titles: [] })
      })
      try {
        const tab = store.getState().tabsByWorktree[chatWorktree.id][0]
        expect(tab.aiVaultTitle).toEqual({ agent, sessionId: `${agent}-session`, title: '' })
        const state = chatState({
          tabsByWorktree: {
            [chatWorktree.id]: [
              chatTab('main', { createdAt: 0 }),
              clearTransientTerminalState(JSON.parse(JSON.stringify(tab)), 1)
            ]
          }
        })
        state.repos[0].executionHostId = 'ssh:dev-box'
        state.settings!.chatSidebar = { historySince: 0 }
        const session = chatSession(`${agent}-session`, { agent, executionHostId: 'ssh:dev-box' })
        const rows = buildChatSidebarRows(state, [session], 10_000)
        expect(rows.find((row) => row.session?.sessionId === session.sessionId)).toMatchObject({
          tabId: tab.id,
          state: 'idle',
          timestamp: 2_000,
          agentType: agent
        })
        const items = chatSidebarListItems(rows, state, '').filter((item) => item.kind === 'chat')
        expect(items.map((item) => item.subTab)).toEqual([false, true])
        // A provider id with no conversation must still stay out of the list.
        expect(buildChatSidebarRows(state, [], 10_000)).toHaveLength(1)
        runScheduled?.()
        await Promise.resolve()
      } finally {
        stop()
      }
    }
  )

  // Older hosts named /clear's transcript with its command caveat, and tabs saved it.
  it('drops a saved harness-markup title even when an older host still returns it', async () => {
    const caveatTitle = {
      agent: 'claude' as const,
      sessionId: 'claude-session',
      title: '<local-command-caveat>The command below was run directly in Claude Code...',
      kind: 'fallback' as const
    }
    const store = makeState({
      agent: 'claude',
      aiVaultTitle: caveatTitle,
      executionHostId: 'local',
      path: '/repo',
      sleeping: true,
      worktreeId: 'wt-1'
    })
    const resolveSessionTitles = vi.fn(async () => ({ titles: [caveatTitle] }))
    const stop = startAiVaultTabTitleSync({
      getState: store.getState,
      subscribe: (listener) =>
        store.subscribe((next, previous) => listener(next, previous, new Map(), new Map())),
      readStatuses: () => new Map(),
      resolveSessionTitles
    })
    try {
      await vi.waitFor(() => expect(resolveSessionTitles).toHaveBeenCalled())
      expect(store.getState().tabsByWorktree['wt-1'][0].aiVaultTitle).toBeNull()
    } finally {
      stop()
    }
  })

  it('re-resolves only the changed session when a live pane switches provider sessions', async () => {
    const store = makeState({
      agent: 'codex',
      executionHostId: 'local',
      path: '/repo',
      worktreeId: 'wt-1'
    })
    const resolveSessionTitles = vi.fn(async ({ requests }) => ({
      titles: requests.map((r: AiVaultSessionTitleRequest) => ({
        agent: r.agent,
        sessionId: r.sessionId,
        title: `Title for ${r.sessionId}`,
        kind: 'named' as const
      }))
    }))
    const stop = startAiVaultTabTitleSync({
      getState: store.getState,
      subscribe: (listener) =>
        store.subscribe((next, previous) => listener(next, previous, new Map(), new Map())),
      readStatuses: () => new Map(),
      resolveSessionTitles
    })
    try {
      await vi.waitFor(() =>
        expect(store.getState().tabsByWorktree['wt-1'][0].aiVaultTitle?.title).toBe(
          'Title for codex-session'
        )
      )
      store.setProviderSessionId('codex-session-2')
      await vi.waitFor(() =>
        expect(store.getState().tabsByWorktree['wt-1'][0].aiVaultTitle?.title).toBe(
          'Title for codex-session-2'
        )
      )
    } finally {
      stop()
    }
  })

  it('resolves Antigravity tab titles locally and gates remote hosts on capability', async () => {
    const localStore = makeState({
      agent: 'antigravity',
      executionHostId: 'local',
      path: '/repo',
      worktreeId: 'wt-1'
    })
    const localResolve = vi.fn(async ({ requests }) => ({
      titles: requests.map((r: AiVaultSessionTitleRequest) => ({
        agent: r.agent,
        sessionId: r.sessionId,
        title: 'Antigravity Session Title',
        kind: 'named' as const
      }))
    }))
    const stopLocal = startAiVaultTabTitleSync({
      getState: localStore.getState,
      subscribe: (listener) =>
        localStore.subscribe((next, previous) => listener(next, previous, new Map(), new Map())),
      readStatuses: () => new Map(),
      resolveSessionTitles: localResolve
    })
    try {
      await vi.waitFor(() =>
        expect(localStore.getState().tabsByWorktree['wt-1'][0].aiVaultTitle).toEqual({
          agent: 'antigravity',
          sessionId: 'antigravity-session',
          title: 'Antigravity Session Title',
          kind: 'named'
        })
      )
    } finally {
      stopLocal()
    }

    const remoteStore = makeState({
      agent: 'antigravity',
      executionHostId: 'runtime:server-1',
      path: '/repo',
      worktreeId: 'wt-1'
    })
    const makeStatuses = (checkedAt: number, capabilities: string[]): RuntimeStatuses =>
      new Map([
        [
          'server-1',
          {
            checkedAt,
            status: runtimeStatus(capabilities)
          }
        ]
      ])
    let statuses = makeStatuses(1, ['aiVault.session-titles.v1'])
    const remoteResolve = vi.fn(async ({ requests }) => ({
      titles: requests.map((r: AiVaultSessionTitleRequest) => ({
        agent: r.agent,
        sessionId: r.sessionId,
        title: 'Remote Agy Title',
        kind: 'named' as const
      }))
    }))
    const statusListeners: ((next: RuntimeStatuses, previous: RuntimeStatuses) => void)[] = []
    const stopRemote = startAiVaultTabTitleSync({
      getState: remoteStore.getState,
      subscribe: (listener) => {
        statusListeners.push((next, previous) =>
          listener(remoteStore.getState(), remoteStore.getState(), next, previous)
        )
        return remoteStore.subscribe((next, previous) =>
          listener(next, previous, statuses, statuses)
        )
      },
      readStatuses: () => statuses,
      resolveSessionTitles: remoteResolve
    })
    try {
      await Promise.resolve()
      await Promise.resolve()
      expect(remoteResolve).not.toHaveBeenCalled()

      const previousStatuses = statuses
      statuses = makeStatuses(2, [
        'aiVault.session-titles.v1',
        AI_VAULT_ANTIGRAVITY_SESSION_TITLES_RUNTIME_CAPABILITY
      ])
      for (const notify of statusListeners) {
        notify(statuses, previousStatuses)
      }
      await vi.waitFor(() =>
        expect(remoteStore.getState().tabsByWorktree['wt-1'][0].aiVaultTitle?.title).toBe(
          'Remote Agy Title'
        )
      )
    } finally {
      stopRemote()
    }
  })
})
