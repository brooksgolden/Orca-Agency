import { beforeEach, describe, expect, it, vi } from 'vitest'
import { deepPaneSessionStub } from '../test-fixtures/deep-pane-session-stub'
import {
  bindAcceptedTerminalInputActivity,
  initializeTerminalInputActivityState,
  installTerminalInputActivity
} from './terminal-input-activity'
import type { ConnectPanePtySession } from '../connect-pane-pty-session'

const storeState = vi.hoisted(() => ({ recordTerminalInput: vi.fn() }))

vi.mock('@/store', () => ({ useAppStore: { getState: () => storeState } }))
vi.mock('@/lib/pane-manager/terminal-output/terminal-write-pipeline-health', () => ({
  requestTerminalWritePipelineProbe: vi.fn()
}))

const CACHE_KEY = 'tab-1:leaf-2'

/** Mirrors xterm's private core user-input signal: listeners fire on real typing, never on onData replies. */
function createTerminal(withCoreSignal: boolean) {
  const listeners = new Set<() => void>()
  const terminal = withCoreSignal
    ? {
        _core: {
          coreService: {
            onUserInput: vi.fn((listener: () => void) => {
              listeners.add(listener)
              return { dispose: () => listeners.delete(listener) }
            })
          }
        }
      }
    : {}
  return { terminal, listeners }
}

function createSession(terminal: object) {
  const values = {
    disposed: false,
    cacheKey: CACHE_KEY,
    pane: { id: 2, leafId: 'leaf-2', terminal },
    synchronizedForegroundOutputActive: false
  }
  const session = deepPaneSessionStub(values)
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the input-activity installers read only the members the stub supplies.
  const bag = session as unknown as ConnectPanePtySession
  initializeTerminalInputActivityState(bag)
  installTerminalInputActivity(bag)
  bindAcceptedTerminalInputActivity(bag)
  return { session, values }
}

describe('hibernation input activity source', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('records hibernation activity from the core user-input signal, not from accepted input alone', async () => {
    // Regression: xterm auto-replies share the onData stream with typing; recording them as input made the planner see "input after done" and never hibernate.
    const { terminal, listeners } = createTerminal(true)
    const { session } = createSession(terminal)
    expect(session.userInputActivityDisposable).not.toBeNull()
    expect(listeners.size).toBe(1)

    // Real typing fires the core signal; the record is written on the next microtask.
    for (const listener of listeners) {
      listener()
    }
    await Promise.resolve()
    expect(storeState.recordTerminalInput).toHaveBeenCalledTimes(1)
    expect(storeState.recordTerminalInput).toHaveBeenCalledWith(CACHE_KEY)

    // A synthetic reply that reaches the PTY through the accepted-input path must not count as activity while the core signal is live.
    session.markAcceptedTerminalInputSent()
    await Promise.resolve()
    expect(storeState.recordTerminalInput).toHaveBeenCalledTimes(1)
  })

  it('falls back to recording accepted input when the core user-input signal is unavailable', () => {
    // If an xterm upgrade removes the internal signal, activity recording must degrade to the historical onData behavior, never to no tracking at all.
    const { terminal } = createTerminal(false)
    const { session } = createSession(terminal)
    expect(session.userInputActivityDisposable).toBeNull()

    session.markAcceptedTerminalInputSent()

    expect(storeState.recordTerminalInput).toHaveBeenCalledTimes(1)
    expect(storeState.recordTerminalInput).toHaveBeenCalledWith(CACHE_KEY)
  })

  it('does not record a core input signal that arrives after the pane is disposed', async () => {
    const { terminal, listeners } = createTerminal(true)
    const { values } = createSession(terminal)
    values.disposed = true

    for (const listener of listeners) {
      listener()
    }
    await Promise.resolve()

    expect(storeState.recordTerminalInput).not.toHaveBeenCalled()
  })
})
