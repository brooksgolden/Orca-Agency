import type { DaemonClient } from '../transport/client/daemon-client'
import { DAEMON_SHUTDOWN_TIMEOUT_MS } from './daemon-shutdown-deadline'

// Exceed the daemon's own shutdown deadline so an idle retiring daemon that hits its deadline finishes exiting first.
export const DAEMON_IDLE_RETIRE_WAIT_MS = DAEMON_SHUTDOWN_TIMEOUT_MS + 2_000
// Covers DaemonServerLifecycle.SHUTDOWN_REPLY_FLUSH_TIMEOUT_MS (1_000ms) plus listener close slack.
export const IDLE_RETIRE_LISTENER_DRAIN_MS = 1_500
export const IDLE_SHUTDOWN_RETRY_DELAY_MS = 50
export const IDLE_ERROR_EXIT_WAIT_MS = 2_500

export type IdleDaemonCleanupOutcome = 'retired' | 'busy' | 'replaced' | 'retiring-timeout'

export type OrphanedDaemonCleanupResult = {
  /** Reports shutdown or confirmed stale-process termination. */
  cleaned: boolean
  /** Number of live PTY sessions killed during cleanup (surfaced to the user). */
  killedCount: number
  /** Live chat relays the stop ended (v63+ daemons); kept apart so PTY counts read as before. */
  killedRelayCount?: number
  /** Distinguishes acknowledged retirement timeouts from busy daemons during idle-only cleanup. */
  idleOutcome?: IdleDaemonCleanupOutcome
}

export type DaemonProtocolCleanupOptions = {
  generation?: string | null
  isCanceled?: () => boolean
  /** Only a manual restart of this app's own authenticated launch can recover a hung hello. */
  ownedLaunchNonce?: string
  waitForProcessExit?: boolean
  onShutdownRequested?: () => void
  /** Atomically retire via `shutdownIfIdle`; never kill live sessions or fall back to PID kill. */ idleOnly?: boolean
  /** Reuse an already-connected adoption client so disconnecting it does not race idle self-retirement. */ existingClient?: DaemonClient
  /** Leave a reused adoption client connected when shutdownIfIdle declines (busy) so handover/preservation has no zero-client gap. */ keepClientOnBusy?: boolean
  /** Known incumbent PID used to verify process exit before treating an unconfirmed dead socket as retired. */ observedPid?: number
  /** Override idle-retire process exit wait (testing). */ idleRetireWaitMs?: number
}
