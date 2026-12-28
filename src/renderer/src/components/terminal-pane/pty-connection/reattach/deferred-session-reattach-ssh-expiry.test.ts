// SSH expired-session fallback on a deferred reattach: a restored SSH pane whose remote session is
// gone starts a fresh agent with its saved resume command, and a disposed pane settles quietly.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ColdRestoreAgentResumeStartup } from '../startup/fresh-spawn-types'
import type { ConnectPanePtySession } from '../connect-pane-pty-session'
import { createDeferred } from '../test-fixtures/pty-connection-test-async'
import { settlePaneStartOwner } from '@/store/terminals/tabs/creation/pane-start-owner'
import { startDeferredSessionReattach } from './deferred-session-reattach-connect'

const storeState: Record<string, unknown> = vi.hoisted(() => ({
  deleteStateByWorktreeId: {},
  sleepingAgentSessionsByPaneKey: {},
  terminalLayoutsByTabId: {},
  ptyIdsByTabId: {},
  terminalPaneResumeOutcomesByPaneKey: {},
  worktreesByRepo: {},
  detectedWorktreesByRepo: {},
  folderWorkspaces: [],
  projectGroups: [],
  repos: []
}))

vi.mock('@/store/index', () => ({ useAppStore: { getState: () => storeState } }))
vi.mock('@/store', () => ({ useAppStore: { getState: () => storeState } }))
vi.mock('@/hooks/ipc-events/agent-status/agent-status-startup-snapshot', () => ({
  isAgentStatusStartupSnapshotReady: () => true,
  awaitAgentStatusStartupSnapshot: async () => {}
}))
vi.mock('@/runtime/hosts/connections/resume-host-automatic-restores', () => ({
  canResumeHostAutomaticRestores: async () => false,
  resumeHostAutomaticRestores: async () => {}
}))

const TAB_ID = 'tab-1'
const LEAF_ID = '22222222-2222-4222-8222-222222222222'
const PANE_KEY = `${TAB_ID}:${LEAF_ID}`
const WORKTREE = 'repo::/wt'
const EXPIRED_PTY = 'restored-session'

const RESUME_STARTUP = {
  agent: 'codex',
  command: "codex 'resume' 'codex-session-1'",
  env: {},
  launchConfig: undefined,
  resumeProviderSession: { key: 'session_id', id: 'codex-session-1' },
  resumeOrigin: 'saved',
  resumeSource: { cancelled: false },
  launchToken: 'tok-1',
  useLiveEntry: false,
  hasSleepingRecord: true,
  sleepingRecordEntry: undefined
} as unknown as ColdRestoreAgentResumeStartup

type ConnectOpts = {
  sessionId?: string
  callbacks: { onError: (message: string) => void }
}

/** The pane session a deferred reattach reads, with a daemon whose SSH session has expired. */
function makeSession(connectImpl: (opts: ConnectOpts) => unknown) {
  const connect = vi.fn(async (opts: ConnectOpts) => connectImpl(opts))
  const transport = {
    connect,
    disconnect: vi.fn(),
    getPtyId: () => null,
    isConnected: () => false
  }
  const paneTransportsRef = { current: new Map([[1, transport]]) }
  const deps = {
    worktreeId: WORKTREE,
    tabId: TAB_ID,
    isVisibleRef: { current: true },
    paneTransportsRef,
    clearTabPtyId: vi.fn()
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the reattach connect path reads only the pane, transport, deps and output callback surface set here.
  const session = {
    pane: { id: 1, leafId: LEAF_ID },
    cacheKey: PANE_KEY,
    pendingSpawnKey: PANE_KEY,
    runtimeEnvironmentId: null,
    tabGeneration: 1,
    transportStreamGeneration: 1,
    cols: 80,
    rows: 24,
    disposed: false,
    waitTeardowns: [],
    transport,
    deps,
    mainStartAttach: null,
    allowInitialIdleCacheSeed: false,
    pendingSpawnDeferral: null,
    transportConnectInFlightSince: null,
    deferredSpawn: null,
    buildColdRestoreAgentResumeStartup: () => RESUME_STARTUP,
    getSleepingRecordForPane: () => undefined,
    mergeStartupEnvWithPaneIdentity: (env: Record<string, string>) => env,
    shouldDeclareHiddenAtSpawn: () => false,
    beginReattachLiveDataDeferral: vi.fn(),
    finishReattachLiveDataDeferral: vi.fn(),
    settlePaneAttachAttempt: vi.fn(),
    reportError: vi.fn(),
    clearExitedPanePtyLayoutBinding: vi.fn(),
    syncPanePtyLayoutBinding: vi.fn(),
    handleReattachResult: vi.fn(async () => true),
    startFreshColdRestoreAgentResume: vi.fn(async () => 'fresh-ssh-pty'),
    captureTransportOutputCallbacks: (onMessage: (message: string) => void) => ({
      generation: 1,
      launchContext: {},
      callbacks: {
        onData: () => {},
        onExit: () => {},
        onError: (message: string) => onMessage(message)
      }
    })
  } as unknown as ConnectPanePtySession
  return { session, connect, transport, deps }
}

describe('deferred reattach after an SSH session expired', () => {
  const originalWindow = globalThis.window
  const clearPendingPaneSerializer = vi.fn(async () => {})

  beforeEach(() => {
    vi.clearAllMocks()
    // Why: a window-owned pane is the one whose expired reattach this window resumes itself.
    settlePaneStartOwner(PANE_KEY, 'window')
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only the pending-serializer IPC is read by startDeferredSessionReattach.
    globalThis.window = {
      api: {
        pty: {
          declarePendingPaneSerializer: async () => 1,
          clearPendingPaneSerializer: clearPendingPaneSerializer,
          settlePaneSerializer: async () => {}
        }
      }
    } as unknown as Window & typeof globalThis
  })

  afterEach(() => {
    globalThis.window = originalWindow
  })

  it('starts a fresh agent with the saved resume command after the expired-session error', async () => {
    const { session, connect, deps } = makeSession((opts) => {
      if (opts.sessionId) {
        opts.callbacks.onError(`SSH_SESSION_EXPIRED: ${EXPIRED_PTY}`)
        return undefined
      }
      return 'fresh-ssh-pty'
    })

    startDeferredSessionReattach(session, EXPIRED_PTY)

    await vi.waitFor(() =>
      expect(session.startFreshColdRestoreAgentResume).toHaveBeenCalledTimes(1)
    )
    expect(connect).toHaveBeenCalledTimes(1)
    expect(connect).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionId: EXPIRED_PTY,
        command: "codex 'resume' 'codex-session-1'",
        resumeProviderSession: { key: 'session_id', id: 'codex-session-1' }
      })
    )
    expect(session.startFreshColdRestoreAgentResume).toHaveBeenCalledWith(
      RESUME_STARTUP,
      expect.objectContaining({ forceBlankRestoredViewport: true })
    )
    expect(session.clearExitedPanePtyLayoutBinding).toHaveBeenCalledWith(EXPIRED_PTY)
    expect(deps.clearTabPtyId).toHaveBeenCalledWith(TAB_ID, EXPIRED_PTY)
    // The expired session is a handled fallback, not a pane error for the user.
    expect(session.reportError).not.toHaveBeenCalled()
  })

  it('settles the pending serializer and starts nothing when disposed before the expiry resolves', async () => {
    const reattach = createDeferred<undefined>()
    const { session, connect } = makeSession((opts) => {
      if (opts.sessionId) {
        opts.callbacks.onError(`SSH_SESSION_EXPIRED: ${EXPIRED_PTY}`)
        return reattach.promise
      }
      return 'fresh-ssh-pty'
    })

    startDeferredSessionReattach(session, EXPIRED_PTY)
    await vi.waitFor(() => expect(connect).toHaveBeenCalledTimes(1))
    session.disposed = true
    reattach.resolve(undefined)

    await vi.waitFor(() => expect(clearPendingPaneSerializer).toHaveBeenCalledWith(PANE_KEY, 1))
    expect(session.startFreshColdRestoreAgentResume).not.toHaveBeenCalled()
    expect(connect).toHaveBeenCalledTimes(1)
  })
})
