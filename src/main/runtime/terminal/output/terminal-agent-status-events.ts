import type { ParsedAgentStatusPayload } from '../../../../shared/agent-status/contracts/agent-status-types'
import type { ProgramStatusFacet } from '../../../../shared/program-status/facet'

export type RuntimeTerminalAgentStatusEvent = {
  ptyId: string
  source: 'mounted-leaf' | 'pty-record'
  paneKey: string
  tabId?: string
  worktreeId?: string
  connectionId?: string | null
  /** Persist live terminal handle so readers can rejoin after pane-key movement. */
  terminalHandle?: string
  payload: ParsedAgentStatusPayload
  /** Set by the process-lifetime producer; see AgentHookServer.ingestTerminalStatus. */
  origin?: 'process'
  yieldsToHookSince?: number
  /** Projected from OSC 7501; the store applies it only where hooks do not speak for the pane. */
  fromProgramStatus?: true
  /** The program left no records, so a row it owns is removed rather than written. */
  removesProgramStatusRow?: true
  /** Projected at a program end, or written before a finish mark in its chunk: not a running program's report. */
  fromEndedProgram?: true
  /** A repeat of the program's live report that renews its row's freshness lease. */
  renewsProgramStatusLease?: true
  /** The lease tick settled a child hold that no child refreshed in time. */
  lapsesProgramStatusChildHold?: true
  /** Main observed a live provider title, never a cached or synthetic frame. */
  evidenceOnly?: true
  observedTerminalHandle?: string
  /** Fresh native Codex output from the same retained local terminal. */
  confirmRestoredWorkingTitle?: true
  /** Same-process native Working after an inferred cancellation, verified by the local runtime. */
  recoverCancelledWorkingTitle?: true
  /** Fresh native Working contradicts a settled same-process Codex row with silent hooks. */
  recoverSettledWorkingTitle?: true
  /** Captured same-process native idle, never a replay or synthetic title. */
  settleNativeIdleTitle?: true
  /** Current local PTY launch authority; checked against any durable commitment. */
  restoredLaunchToken?: string
}

export type RuntimeTerminalAgentStatusProvenance = Pick<
  RuntimeTerminalAgentStatusEvent,
  | 'origin'
  | 'yieldsToHookSince'
  | 'renewsProgramStatusLease'
  | 'lapsesProgramStatusChildHold'
  | 'evidenceOnly'
  | 'observedTerminalHandle'
  | 'confirmRestoredWorkingTitle'
  | 'recoverCancelledWorkingTitle'
  | 'recoverSettledWorkingTitle'
  | 'settleNativeIdleTitle'
  | 'restoredLaunchToken'
>

/** A pane's OSC 7501 facet changed. `facet: null` means the program's root record is gone. */
export type RuntimeTerminalProgramStatusFacetEvent = {
  ptyId: string
  paneKey: string
  facet: ProgramStatusFacet | null
}
