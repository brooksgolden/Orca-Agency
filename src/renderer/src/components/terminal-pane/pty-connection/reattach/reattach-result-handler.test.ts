// Reattach result policy: what a contentless daemon reattach means for a hibernated or live pane,
// and when main's refusal of an agent resume must show the resume-unavailable banner.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SleepingAgentSessionRecord } from '../../../../../../shared/agent-session/lifecycle/agent-session-resume'
import type { ColdRestoreAgentResumeStartup } from '../startup/fresh-spawn-types'
import type { ConnectPanePtySession } from '../connect-pane-pty-session'
import { settlePaneStartOwner } from '@/store/terminals/tabs/creation/pane-start-owner'
import { RESET_GRAPHIC_RENDITION } from '../../../../../../shared/terminal/protocol/input-modes/terminal-mode-reset-profiles'
import { bindHandleReattachResult } from './reattach-result-handler'

const storeState = vi.hoisted(() => ({
  agentLaunchConfigByPaneKey: {} as Record<string, unknown>,
  agentStatusByPaneKey: new Map<string, unknown>(),
  tabsByWorktree: {} as Record<string, unknown[]>,
  terminalLayoutsByTabId: {} as Record<string, unknown>,
  terminalPaneLaunchStatusesByPaneKey: {} as Record<string, unknown>
}))

vi.mock('@/store/index', () => ({
  useAppStore: { getState: () => storeState }
}))
vi.mock('@/runtime/sync-runtime-graph/graph-sync-scheduler', () => ({
  scheduleRuntimeGraphSync: () => {}
}))

const TAB_ID = 'tab-1'
const LEAF_ID = '22222222-2222-4222-8222-222222222222'
const PANE_KEY = `${TAB_ID}:${LEAF_ID}`
const WORKTREE_ID = 'repo1::C:/tmp/wt-1'
const DEAD_PTY = 'restored-session'

const HIBERNATED_RECORD: SleepingAgentSessionRecord = {
  paneKey: PANE_KEY,
  tabId: TAB_ID,
  worktreeId: WORKTREE_ID,
  agent: 'codex',
  providerSession: { key: 'session_id', id: 'codex-session-1' },
  prompt: 'finish the task',
  state: 'done',
  origin: 'worktree-sleep',
  capturedAt: 1,
  updatedAt: 1
}

function hibernatedStartup(): ColdRestoreAgentResumeStartup {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the handler reads only command, provider session, record entry and useLiveEntry from the startup.
  return {
    agent: 'codex',
    command: "codex 'resume' 'codex-session-1'",
    env: {},
    launchConfig: undefined,
    resumeProviderSession: { key: 'session_id', id: 'codex-session-1' },
    resumeOrigin: 'saved',
    resumeSource: { cancelled: false, record: HIBERNATED_RECORD },
    launchToken: 'tok-1',
    useLiveEntry: false,
    hasSleepingRecord: true,
    sleepingRecordEntry: { paneKey: PANE_KEY, record: HIBERNATED_RECORD }
  } as unknown as ColdRestoreAgentResumeStartup
}

function liveNoteStartup(state: 'working' | 'done'): ColdRestoreAgentResumeStartup {
  const record = { ...HIBERNATED_RECORD, origin: 'live' as const, state }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the handler reads only command, provider session, record entry and useLiveEntry from the startup.
  return {
    ...hibernatedStartup(),
    hasSleepingRecord: true,
    sleepingRecordEntry: { paneKey: PANE_KEY, record }
  } as unknown as ColdRestoreAgentResumeStartup
}

function liveStatusStartup(): ColdRestoreAgentResumeStartup {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the handler reads only command, provider session, record entry and useLiveEntry from the startup.
  return {
    ...hibernatedStartup(),
    useLiveEntry: true,
    sleepingRecordEntry: undefined
  } as unknown as ColdRestoreAgentResumeStartup
}

/** A callable whose calls and properties are again deep spies; never a thenable. */
function deepSpy(): unknown {
  const fn = vi.fn(() => deepSpy())
  return new Proxy(fn as unknown as Record<string | symbol, unknown>, {
    get(target, prop, receiver) {
      if (prop === 'then' || typeof prop === 'symbol') {
        return undefined
      }
      if (prop in target) {
        return Reflect.get(target, prop, receiver)
      }
      const child = deepSpy()
      target[prop] = child
      return child
    }
  })
}

/** Returns fields as set, and a fresh spy for any other method the handler calls. */
function spyProxy<T extends object>(target: T): T {
  return new Proxy(target as Record<string | symbol, unknown>, {
    get(obj, prop, receiver) {
      if (prop in obj || typeof prop === 'symbol') {
        return Reflect.get(obj, prop, receiver)
      }
      const spy = deepSpy()
      obj[prop] = spy
      return spy
    }
  }) as T
}

/**
 * A session bag with real state for the reattach fields and spies for everything the handler
 * delegates. Any other method the handler calls resolves to a spy, so the test asserts only the
 * decisions under test.
 */
function makeBag(transportPtyId: string | null = DEAD_PTY) {
  const transport = {
    disconnect: vi.fn(),
    getPtyId: vi.fn(() => transportPtyId),
    getRuntimeEnvironmentId: () => null
  }
  const deps = spyProxy({
    tabId: TAB_ID,
    worktreeId: WORKTREE_ID,
    restoredLeafId: LEAF_ID,
    isVisibleRef: { current: true },
    paneTransportsRef: { current: new Map([[1, transport]]) },
    clearTabPtyId: vi.fn()
  })
  const base = {
    pane: {
      id: 1,
      leafId: LEAF_ID,
      terminal: { write: vi.fn((_data: string, done?: () => void) => done?.()) }
    },
    cacheKey: PANE_KEY,
    deps,
    transport,
    disposed: false,
    transportStreamGeneration: 1,
    authoritativeReattachGeneration: 0,
    activePanePtyBinding: null as string | null,
    activePanePtyBindingBoundAt: 0,
    mainStartAttach: null,
    runtimeEnvironmentId: null,
    paneStartup: undefined,
    startFreshColdRestoreAgentResume: vi.fn(async () => null),
    clearExitedPanePtyLayoutBinding: vi.fn(),
    syncPanePtyLayoutBinding: vi.fn(),
    showSessionRestoredBanner: vi.fn(),
    applyColdRestoreAgentResumeStartup: vi.fn(() => true),
    writeReplayData: vi.fn(),
    settlePaneAttachAttempt: vi.fn(),
    buildColdRestoreAgentResumeStartup: () => null,
    agentCompletionCoordinator: spyProxy({}),
    // Why: run the structural replay inline; the real coordinator only gates it on paint.
    structuralReplayCoordinator: { run: async (apply: () => Promise<void>) => apply() },
    getSleepingRecordForPane: () => undefined
  }
  const bag = spyProxy(base)
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the bag implements only the session surface the reattach result policy touches.
  const session = bag as unknown as ConnectPanePtySession
  bindHandleReattachResult(session)
  return { session, transport, deps, bag: base }
}

describe('reattach result for a contentless daemon reattach', () => {
  const originalWindow = globalThis.window

  afterEach(() => {
    globalThis.window = originalWindow
  })

  beforeEach(() => {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only the cold-restore ack IPC is read by the handler.
    globalThis.window = { api: { pty: { ackColdRestore: vi.fn() } } } as unknown as Window &
      typeof globalThis
    storeState.agentLaunchConfigByPaneKey = {}
    storeState.agentStatusByPaneKey = new Map()
    storeState.tabsByWorktree = {}
    storeState.terminalLayoutsByTabId = {}
    // Why: a window-owned pane is the one whose empty reattach this window retires and resumes itself.
    settlePaneStartOwner(PANE_KEY, 'window')
  })

  it('retires an empty hibernated shell and re-runs its resume command in place', async () => {
    const { session, transport, deps, bag } = makeBag()
    const startup = hibernatedStartup()

    const accepted = await session.handleReattachResult(
      { id: DEAD_PTY, isReattach: true },
      DEAD_PTY,
      startup,
      1
    )

    expect(accepted).toBe(false)
    expect(transport.disconnect).toHaveBeenCalledTimes(1)
    expect(bag.clearExitedPanePtyLayoutBinding).toHaveBeenCalledWith(DEAD_PTY)
    expect(deps.clearTabPtyId).toHaveBeenCalledWith(TAB_ID, DEAD_PTY)
    expect(bag.startFreshColdRestoreAgentResume).toHaveBeenCalledWith(startup, {
      forceBlankRestoredViewport: true
    })
    expect(bag.activePanePtyBinding).toBeNull()
  })

  it.each(['working', 'done'] as const)(
    'keeps a contentless reattach when a live-origin %s note represents a running session',
    async (state) => {
      const { session, transport, bag } = makeBag()

      const accepted = await session.handleReattachResult(
        { id: DEAD_PTY, isReattach: true },
        DEAD_PTY,
        liveNoteStartup(state),
        1
      )

      expect(accepted).toBe(true)
      expect(transport.disconnect).not.toHaveBeenCalled()
      expect(bag.startFreshColdRestoreAgentResume).not.toHaveBeenCalled()
      expect(bag.activePanePtyBinding).toBe(DEAD_PTY)
    }
  )

  it('keeps a contentless reattach when a live status supersedes passive sleep evidence', async () => {
    const { session, transport, bag } = makeBag()

    const accepted = await session.handleReattachResult(
      { id: DEAD_PTY, isReattach: true },
      DEAD_PTY,
      liveStatusStartup(),
      1
    )

    expect(accepted).toBe(true)
    expect(transport.disconnect).not.toHaveBeenCalled()
    expect(bag.startFreshColdRestoreAgentResume).not.toHaveBeenCalled()
    expect(bag.activePanePtyBinding).toBe(DEAD_PTY)
  })

  it('writes the cold-restore scrollback after a fresh resume and shows the restored banner once', async () => {
    const { session, bag } = makeBag('fresh-pty')

    await session.handleReattachResult(
      { id: 'fresh-pty', coldRestore: { scrollback: 'cold-payload', cwd: '/tmp/wt-1' } },
      null,
      hibernatedStartup(),
      1
    )

    // Why: the payload is applied after the handler returns, so wait for its replay write.
    await vi.waitFor(() =>
      expect(bag.writeReplayData).toHaveBeenCalledWith(`${RESET_GRAPHIC_RENDITION}cold-payload`)
    )
    await vi.waitFor(() => expect(bag.showSessionRestoredBanner).toHaveBeenCalledTimes(1))
    expect(bag.showSessionRestoredBanner).toHaveBeenCalledWith()
  })

  it('shows the resume-unavailable banner when main declined an unverifiable agent resume', async () => {
    const { session, bag } = makeBag('fresh-pty')

    await session.handleReattachResult(
      {
        id: 'fresh-pty',
        coldRestore: { scrollback: 'cold-payload', cwd: '/tmp/wt-1' },
        agentResumeUnavailable: true
      },
      null,
      null,
      1
    )

    expect(bag.showSessionRestoredBanner).toHaveBeenCalledWith('resume-unavailable')
    expect(bag.showSessionRestoredBanner).not.toHaveBeenCalledWith('restored')
  })
})
