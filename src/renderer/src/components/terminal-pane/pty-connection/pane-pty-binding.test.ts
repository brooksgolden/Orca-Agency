import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPanePtyBinding } from './pane-pty-binding'
import { deepPaneSessionStub } from './test-fixtures/deep-pane-session-stub'
import type { ConnectPanePtySession } from './connect-pane-pty-session'

vi.mock(
  '@/lib/pane-manager/terminal-output/pane-terminal-output-queue-registry',
  async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    discardTerminalOutput: vi.fn()
  })
)
vi.mock('@/lib/agent-session/resume/sleeping-agent-pane-ownership', () => ({}))

/** A pane whose deferred connect has not yet claimed its replaced PTY; dispose must stop it. */
function createPendingRestartPane(replacedPtyId: string | null) {
  let pending: string | null = replacedPtyId
  const kill = vi.fn(() => Promise.resolve())
  vi.stubGlobal('window', { api: { pty: { kill } } })
  const session = deepPaneSessionStub({
    disposed: false,
    cacheKey: 'tab-restart-closed:leaf-2',
    pendingForegroundGridDriftCheckRaf: null,
    pendingGeometryReportRaf: null,
    shiftEnterReconfirmTimer: null,
    startupInjectTimer: null,
    connectFrame: null,
    connectFallbackTimer: null,
    ptySizeReconcileHandle: null,
    pendingHiddenSnapshotFit: null,
    pendingReattachFit: null,
    deferredReattachLiveData: null,
    deferredReattachLiveDataOwners: new Map(),
    reattachLiveDataDeferralDepth: 0,
    unregisterBacklogRecovery: null,
    unregisterDocumentVisibilityRecovery: null,
    unsubscribeWindowsDoneTerminalModeReset: null,
    agentTaskCompleteSettingsUnsubscribe: null,
    terminalKeyTargetSupportsEvents: false,
    terminalSelectionFitGuard: null,
    waitTeardowns: [],
    pane: deepPaneSessionStub({ id: 2, leafId: 'leaf-2' }),
    deps: deepPaneSessionStub({
      tabId: 'tab-restart-closed',
      paneTransportsRef: { current: new Map() }
    }),
    claimPendingReplacedPtyId: (): string | null => {
      const ptyId = pending
      pending = null
      return ptyId
    }
  })
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the stub supplies every member dispose reads.
  const binding = createPanePtyBinding(session as unknown as ConnectPanePtySession)
  return { binding, kill }
}

describe('pane PTY binding dispose and the replaced PTY', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('stops the replaced PTY itself when the pane is disposed before a spawn carried the stop', async () => {
    // Closing or parking the tab disposes the pane before its deferred connect runs; no spawn will stop the replaced PTY, so dispose must.
    const { binding, kill } = createPendingRestartPane('pty-replaced')

    binding.dispose()
    await Promise.resolve()
    await Promise.resolve()

    expect(kill).toHaveBeenCalledTimes(1)
    expect(kill).toHaveBeenCalledWith('pty-replaced', { replaced: true })
  })

  it('does not stop the replaced PTY on dispose once a spawn has claimed it', async () => {
    // The spawn request carries the stop to main, so a later dispose must not kill the same PTY again.
    const { binding, kill } = createPendingRestartPane(null)

    binding.dispose()
    await Promise.resolve()
    await Promise.resolve()

    expect(kill).not.toHaveBeenCalled()
  })
})
