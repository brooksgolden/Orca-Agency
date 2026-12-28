// Pure commands change layout only; runtime owns catalog/path/host-support/liveness refusals requiring external facts.

import type { LayoutClientVisibility } from './client-views/workspace-layout-client-visibility'
import type { LayoutEffects, PaneOutcomeChanges } from './commands/workspace-layout-pane-outcomes'
export type { LayoutEffects, LayoutStoppedPty } from './commands/workspace-layout-pane-outcomes'
import type { LayoutRefusalCode, LayoutCommandResult } from './workspace-layout-command-types'

export type LayoutApplyOutcome =
  | { ok: true; result: LayoutCommandResult }
  | { ok: false; code: LayoutRefusalCode }

/** Refuse foreign ownership/partition moves and paused WSL moves; older windows log pauses as refusals.
 * Optional frameSeq identifies the stream position holding the effect; older hosts omit it. */
export type LayoutApplyReply = (
  | LayoutApplyOutcome
  | {
      ok: false
      code: 'host_not_owned' | 'other_partition' | 'wsl_move_in_progress' | 'window_not_owned'
    }
) & { frameSeq?: number }

export type LayoutContext = {
  visibility?: LayoutClientVisibility
  mintId: () => string
  /** Pane ids must be UUIDs (pane keys and PTY env carry them). */
  mintLeafId: () => string
  now: () => number
  /** True while a start of this pane is in flight; such a pane is not started again. */
  isStarting?: (leafId: string) => boolean
  /** Why panes this commit drops are closed: only a live edit's drops run the dropped-leaf step.
   *  Absent (load, restore, peer merge, moves) records nothing. */
  droppedLeafReason?: DroppedLeafReason
  /** Missing callback means live; dead/start-status bindings instead identify what a pane restores from. */
  isBindingLive?: (paneKey: string, ptyId: string) => boolean
  /** Whether the live bound terminal is an empty shell a hibernated agent left: startPane replaces it. */
  retiresBinding?: (paneKey: string, ptyId: string) => boolean
  /** The pane's start ran its course on this terminal (it ended on its own): only restartPane or a resume record runs it again. */
  isStartConsumed?: (paneKey: string, ptyId: string | undefined) => boolean
  /** The chat that leads its group in a workspace (a bot's Home); a pin change keeps it first. */
  leadChatOf?: (workspace: string) => string | null
}

export type DroppedLeafReason = 'live-edit'

export type LayoutApplyResult<Model> =
  | {
      ok: true
      model: Model
      result: LayoutCommandResult
      effects: LayoutEffects
      /** Leaf id → its new last outcome; null clears it. */
      outcomes?: PaneOutcomeChanges
    }
  | { ok: false; code: LayoutRefusalCode }
