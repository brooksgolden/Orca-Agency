import type { DashboardCardTerminalInput } from '../../../../shared/agent-status/presentation/dashboard-snapshot'
import type { PreviewBoxFitAxis } from '../dashboard/terminal-preview/geometry/preview-terminal-box-fit'
import type { SessionGridItem } from '../../../../shared/session-grid-types'

export type PreviewTerminalWorkspace = Pick<
  SessionGridItem,
  'worktreeId' | 'tabId' | 'paneKey' | 'cwd' | 'executionHostId'
>

export type AgentTerminalPreviewProps = {
  ptyId: string
  workspace?: PreviewTerminalWorkspace
  /** Host-input facts relayed with the card; null routes bytes by client OS. */
  terminalInput?: DashboardCardTerminalInput | null
  /** Optional font size override (e.g. for grid session cards). */
  fontSize?: number
  /** Axes the scale-to-fit fallback may shrink on. Grid cards need 'both'. */
  fitAxis?: PreviewBoxFitAxis
  /** Focus the terminal on its first replay. Off for grids, where N previews would fight. */
  autoFocus?: boolean
  /** Filled with a focus callback so a surrounding card can hand over the keyboard. */
  focusRef?: React.MutableRefObject<(() => void) | null>
  /** Release with the next batch instead of at once; for surfaces that mount many previews. */
  detachBatched?: boolean
  /** Fired once main reports it knows no such pty; a host that can respawn the pane reacts here. */
  onPtyGone?: () => void
  /** Dismisses the hosting dialog on the pane-close chord (Cmd/Ctrl+W). */
  onRequestClose?: () => void
  className?: string
}
