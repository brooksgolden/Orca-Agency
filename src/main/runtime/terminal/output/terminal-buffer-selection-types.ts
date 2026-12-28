import type { TerminalOscLinkRange } from '../../../../shared/terminal/links/terminal-osc-link-ranges'
import type { RuntimeTerminalBufferSnapshot } from '../records/runtime-terminal-state-records'
import type { OrcaRuntimeWithCreatePtyHeadlessTerminalState } from './headless-terminal-state'

export type ReframeSource = {
  data: string
  cols: number
  rows: number
  scrollbackAnsi?: string
  seq?: number
  cwd?: string | null
  oscLinks?: TerminalOscLinkRange[]
  kittyKeyboardFlags?: number
} | null

export type HeadlessSerializedTerminalBuffer = Awaited<
  ReturnType<OrcaRuntimeWithCreatePtyHeadlessTerminalState['serializeHeadlessTerminalBuffer']>
>

export type AvailableTerminalBufferSnapshot = RuntimeTerminalBufferSnapshot & {
  terminalOwner?: 'shell'
}
