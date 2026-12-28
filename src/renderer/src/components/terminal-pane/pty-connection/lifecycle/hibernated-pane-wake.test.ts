import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SleepingAgentSessionRecord } from '../../../../../../shared/agent-session/lifecycle/agent-session-resume'
import { POST_REPLAY_MODE_RESET } from '../../../../../../shared/terminal/protocol/input-modes/terminal-mode-reset-profiles'
import { deliverPtyExitToHandlers } from '../../pty-transport/delivery/pty-exit-delivery'
import { createPanePtyBinding } from '../pane-pty-binding'
import { deepPaneSessionStub } from '../test-fixtures/deep-pane-session-stub'
import { installHibernatedPaneWake } from './hibernated-pane-wake'
import { bindPanePtyExit } from './pane-pty-exit'
import type { ConnectPanePtySession } from '../connect-pane-pty-session'

const storeState: {
  suppressedPtyExitIds: Record<string, boolean>
  terminalLayoutsByTabId: Record<string, { ptyIdsByLeafId?: Record<string, string> }>
  ptyIdsByTabId: Record<string, string[]>
  sleepingAgentSessionsByPaneKey: Record<string, SleepingAgentSessionRecord>
  retireAgentStatusProcess: ReturnType<typeof vi.fn>
  clearPaneForegroundAgent: ReturnType<typeof vi.fn>
  recordTerminalInput: ReturnType<typeof vi.fn>
} = {
  suppressedPtyExitIds: {},
  terminalLayoutsByTabId: {},
  ptyIdsByTabId: {},
  sleepingAgentSessionsByPaneKey: {},
  retireAgentStatusProcess: vi.fn(),
  clearPaneForegroundAgent: vi.fn(),
  recordTerminalInput: vi.fn()
}

vi.mock('@/store', () => ({ useAppStore: { getState: () => storeState } }))
vi.mock('@/store/index', () => ({ useAppStore: { getState: () => storeState } }))
vi.mock('@/runtime/sync-runtime-graph/graph-sync-scheduler', () => ({
  scheduleRuntimeGraphSync: vi.fn()
}))
vi.mock('@/lib/agent-session/resume/sleeping-agent-pane-ownership', () => ({}))

const TAB_ID = 'tab-1'
const LEAF_ID = '22222222-2222-4222-8222-222222222222'
const PANE_KEY = `${TAB_ID}:${LEAF_ID}`
const PTY_ID = 'tab-pty'
const CLAIM_KEY = 'wt-1\0claude\0session_id\0sess-hibernated'

function sleepingRecord(origin: SleepingAgentSessionRecord['origin']): SleepingAgentSessionRecord {
  return {
    paneKey: PANE_KEY,
    tabId: TAB_ID,
    worktreeId: 'wt-1',
    agent: 'claude',
    providerSession: { key: 'session_id', id: 'sess-hibernated' },
    prompt: 'test prompt',
    state: 'done',
    capturedAt: 1,
    updatedAt: 1,
    origin
  }
}

async function flushMicrotasks(): Promise<void> {
  for (let i = 0; i < 5; i += 1) {
    await Promise.resolve()
  }
  await new Promise((resolve) => setTimeout(resolve, 0))
}

/** A mounted hidden-or-visible pane bound to PTY_ID, with the hibernation wake installed like connectPanePty does. */
function createMountedPane(options: {
  visible: boolean
  origin: SleepingAgentSessionRecord['origin']
}) {
  const record = sleepingRecord(options.origin)
  storeState.sleepingAgentSessionsByPaneKey = { [PANE_KEY]: record }
  storeState.suppressedPtyExitIds = { [PTY_ID]: true }
  const live = { connected: false, ptyId: PTY_ID as string | null }
  const transport = deepPaneSessionStub({
    isConnected: () => live.connected,
    getPtyId: () => live.ptyId,
    ownsRecovery: () => false,
    getRecoveryState: () => ({ phase: 'idle' })
  })
  const isVisibleRef = { current: options.visible }
  const paneTransportsRef = { current: new Map<number, unknown>([[2, transport]]) }
  const wakeHibernatedAgentPane = vi.fn(async (): Promise<string | null> => 'pty-resumed')
  const sessionValues: Record<PropertyKey, unknown> = {
    pane: { id: 2, leafId: LEAF_ID },
    cacheKey: PANE_KEY,
    pendingSpawnKey: PANE_KEY,
    tabGeneration: 1,
    disposed: false,
    deferredSpawn: null,
    runtimeEnvironmentId: null,
    transport,
    handledExitPtyId: null,
    writeInputModeGround: vi.fn(),
    spawnedFreshPtyId: null,
    manager: deepPaneSessionStub({ closePane: vi.fn(), getPanes: () => [{}, {}] }),
    lastTerminalInputAt: Number.NEGATIVE_INFINITY,
    hadExistingPaneTransportAtConnect: false,
    processExitStateByPtyId: new Map(),
    currentProcessExitState: { inputAttempt: { attempted: false } },
    deps: deepPaneSessionStub({
      tabId: TAB_ID,
      worktreeId: 'wt-1',
      isVisibleRef,
      paneTransportsRef,
      consumeSuppressedPtyExit: () => true,
      isPtyShutdownPending: () => false,
      clearExitedPanePtyLayoutBinding: vi.fn()
    }),
    getSleepingRecordForPane: (state: typeof storeState) => {
      const stored = state.sleepingAgentSessionsByPaneKey[PANE_KEY]
      return stored ? { paneKey: PANE_KEY, record: stored } : undefined
    }
  }
  const session = deepPaneSessionStub(sessionValues)
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the stub supplies every member the wake and exit paths read.
  const sessionBag = session as unknown as ConnectPanePtySession
  installHibernatedPaneWake(sessionBag)
  sessionValues.wakeHibernatedAgentPane = wakeHibernatedAgentPane
  bindPanePtyExit(sessionBag)
  const binding = createPanePtyBinding(sessionBag)
  return {
    session,
    binding,
    live,
    isVisibleRef,
    wakeHibernatedAgentPane,
    record,
    paneTransportsRef
  }
}

describe('hibernated pane wake through the current pane binding and exit handler', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    storeState.sleepingAgentSessionsByPaneKey = {}
    storeState.suppressedPtyExitIds = {}
    storeState.terminalLayoutsByTabId = {}
    storeState.ptyIdsByTabId = {}
  })

  afterEach(() => {
    vi.clearAllMocks()
  })

  it('latches a wake that lands while the hibernation kill is still in flight, then resumes once when the exit arms the pane', async () => {
    // Race: the wake arrives while the PTY is still connected and suppressed, before the kill's exit arms the pane. Without a latch the wake would be dropped and the frame would stay frozen.
    const { session, binding, live, wakeHibernatedAgentPane } = createMountedPane({
      visible: false,
      origin: 'worktree-sleep'
    })
    // Still connected: the kill has not yet exited, so the navigation-free branch must not arm directly.
    live.connected = true

    expect(binding.wakeHibernatedAgentIfArmed(new Set(), PANE_KEY)).toBe(CLAIM_KEY)
    await flushMicrotasks()
    expect(wakeHibernatedAgentPane).not.toHaveBeenCalled()
    expect(session.pendingHibernatedWakeTarget).not.toBeNull()

    live.connected = false
    session.onExit(PTY_ID, 0)
    await flushMicrotasks()

    // Arming consumed the latched wake: one resume, no reveal and no second wake event.
    expect(wakeHibernatedAgentPane).toHaveBeenCalledTimes(1)
    expect(session.hibernatedWakeTarget).toBeNull()
    expect(session.pendingHibernatedWakeTarget).toBeNull()

    // The resume consumed the sleeping record; a later wake must not spawn again.
    storeState.sleepingAgentSessionsByPaneKey = {}
    binding.wakeHibernatedAgentIfArmed(new Set(), PANE_KEY)
    await flushMicrotasks()
    expect(wakeHibernatedAgentPane).toHaveBeenCalledTimes(1)
  })

  it('auto-resumes a hibernated pane whose kill lands after the pane is already revealed', async () => {
    // Race: the reveal ran before the kill's exit armed the wake, so the exit itself must resume the pane instead of stranding a dead frame.
    const { session, live, isVisibleRef, wakeHibernatedAgentPane } = createMountedPane({
      visible: true,
      origin: 'worktree-sleep'
    })
    live.connected = false
    isVisibleRef.current = true

    session.onExit(PTY_ID, 0)
    await flushMicrotasks()

    // The frozen frame's input-eating modes are disarmed at hibernation exit, before the resume.
    expect(session.writeInputModeGround).toHaveBeenCalledWith(POST_REPLAY_MODE_RESET)
    expect(wakeHibernatedAgentPane).toHaveBeenCalledTimes(1)
    expect(session.hibernatedWakeTarget).toBeNull()
  })

  it('does not latch a stale sleeping record beside a live unsuppressed PTY', async () => {
    // A contentless live PTY that supersedes a stale record must not inherit a hibernation wake.
    const { session, binding, live, wakeHibernatedAgentPane } = createMountedPane({
      visible: false,
      origin: 'worktree-sleep'
    })
    live.connected = true
    live.ptyId = 'pty-live'
    storeState.suppressedPtyExitIds = {}

    expect(binding.wakeHibernatedAgentIfArmed(new Set(), PANE_KEY)).toBeNull()
    await flushMicrotasks()

    expect(session.hibernatedWakeTarget).toBeNull()
    expect(session.pendingHibernatedWakeTarget).toBeNull()
    expect(wakeHibernatedAgentPane).not.toHaveBeenCalled()
  })

  it('arms an in-place resume from a finished turn idle anchor on a suppressed exit', async () => {
    // Why: a live note with a finished turn is still hibernation evidence; the reveal after the suppressed exit must resume it.
    const { session, live, binding, isVisibleRef, wakeHibernatedAgentPane } = createMountedPane({
      visible: false,
      origin: 'live'
    })
    live.connected = false

    session.onExit(PTY_ID, 0)
    await flushMicrotasks()
    expect(wakeHibernatedAgentPane).not.toHaveBeenCalled()

    isVisibleRef.current = true
    binding.noteVisibilityResume()
    await flushMicrotasks()

    expect(wakeHibernatedAgentPane).toHaveBeenCalledTimes(1)
  })

  it('discards the hibernation wake when another flow rebinds the pane before reveal', async () => {
    // Why: a rebind while hidden owns the pane, so the armed wake is dropped on reveal and never revived by a later death.
    const { session, live, binding, isVisibleRef, wakeHibernatedAgentPane } = createMountedPane({
      visible: false,
      origin: 'worktree-sleep'
    })
    live.connected = false

    session.onExit(PTY_ID, 0)
    await flushMicrotasks()
    live.ptyId = 'pty-restarted'
    isVisibleRef.current = true
    binding.noteVisibilityResume()
    await flushMicrotasks()
    expect(wakeHibernatedAgentPane).not.toHaveBeenCalled()
    expect(session.hibernatedWakeTarget).toBeNull()

    live.ptyId = null
    binding.noteVisibilityResume()
    await flushMicrotasks()
    expect(wakeHibernatedAgentPane).not.toHaveBeenCalled()
  })

  it('keeps an established split pane mounted when main labels its exit as a restart replacement', () => {
    // Why: a confirmed restart replacement is taken back by the pane when shown; the exit must not close the split pane.
    const { session } = createMountedPane({ visible: true, origin: 'worktree-sleep' })
    const closePane = session.manager.closePane
    const clearExitedPanePtyLayoutBinding = session.deps.clearExitedPanePtyLayoutBinding

    deliverPtyExitToHandlers({
      ptyId: PTY_ID,
      code: 0,
      replacedByRestart: true,
      primary: (code) => session.onExit(PTY_ID, code),
      sidecars: []
    })

    expect(closePane).not.toHaveBeenCalled()
    expect(clearExitedPanePtyLayoutBinding).not.toHaveBeenCalled()
  })
})
