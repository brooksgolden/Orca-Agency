import type { LocalPtyAgentOwnerObservation } from '../../local-pty-agent-owner-observation'
import type { RuntimePtyController } from './runtime-pty-controller-contract'
import type { RuntimePtyWorktreeRecord } from '../records/runtime-terminal-state-records'

export type Dependencies = {
  getController(): RuntimePtyController | null
  getPty(ptyId: string): RuntimePtyWorktreeRecord | null
  touchSnapshot(ptyId: string): void
  finishDelayedSnapshot(ptyId: string, changed: boolean): void
  /** Main's attach of a surviving session, while in flight; it can restore the launch's agent. */
  pendingAttach(ptyId: string): Promise<unknown> | undefined
  retireLaunchOwner(ptyId: string): void
  observeLocalOwner(pty: RuntimePtyWorktreeRecord): Promise<LocalPtyAgentOwnerObservation>
}
