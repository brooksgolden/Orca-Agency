import type { ProcessedAgentStatusChunk } from '../../../../shared/agent-status/transport/agent-status-osc'
import type { RuntimeTerminalAgentStatusProvenance } from './terminal-agent-status-events'
import type {
  RuntimePtyWorktreeRecord,
  RuntimeLeafRecord,
  RuntimePtyTitleTrackerEntry
} from '../records/runtime-terminal-state-records'
import type { RuntimeSyncedLeaf } from '../../../../shared/remote-runtime/session-graph/runtime-session-contracts'
import { OrcaRuntimeWithPreparePtyExecutionContext } from '../launch/terminal-execution-context'
import type { CommandPaintMarks } from '../input/terminal-command-paint'
import type { PreScannedHeadlessTerminalChunk } from './pty-chunk-osc-title-prescan'

/** Abstract hooks the PTY output path calls. Split out to keep pty-output-ingestion.ts under its line cap. */
export abstract class OrcaRuntimeWithPtyOutputHooks extends OrcaRuntimeWithPreparePtyExecutionContext {
  protected abstract recordOsc7MetadataForPty(
    ptyId: string,
    data: string
  ): { cwd: string | null; cwdChanged: boolean }
  protected abstract processAgentStatusOscForPty(
    ptyId: string,
    data: string
  ): ProcessedAgentStatusChunk
  protected abstract recordRecentPtyOutput(ptyId: string, data: string): void
  protected abstract noteCommandPaintMarks(ptyId: string, marks: CommandPaintMarks): void
  protected abstract shouldAnswerQueriesForLiveChunk(ptyId: string): boolean
  abstract maybeHydrateHeadlessFromRenderer(
    ptyId: string,
    beforeChunkSequence?: number
  ): Promise<boolean> | null
  protected abstract trackHeadlessTerminalData(
    ptyId: string,
    data: string,
    outputSequence: number,
    forwardQueryReplies?: boolean,
    preScanned?: PreScannedHeadlessTerminalChunk,
    rawLength?: number,
    transformed?: boolean
  ): Promise<void>
  protected abstract getOrCreatePtyWorktreeRecord(ptyId: string): RuntimePtyWorktreeRecord | null
  protected abstract scheduleWaitBlockedCheck(ptyId: string, appendedText: string, at: number): void
  protected abstract getLeavesForPty(ptyId: string): readonly RuntimeLeafRecord[]
  protected abstract recordPtyWorktree(
    ptyId: string,
    worktreeId: string,
    state?: Partial<
      Pick<
        RuntimePtyWorktreeRecord,
        | 'connected'
        | 'lastOutputAt'
        | 'tabId'
        | 'paneKey'
        | 'surfaceRecordedAtGraphSequence'
        | 'title'
        | 'connectionId'
        | 'runtimeSessionOwned'
        | 'isWsl'
        | 'wslDistro'
        | 'incarnationId'
        | 'agentSessionOwners'
      > & { preview: string }
    >
  ): RuntimePtyWorktreeRecord
  protected abstract makeRuntimePaneKey(
    leaf: Pick<RuntimeSyncedLeaf, 'tabId' | 'leafId' | 'paneRuntimeId'>
  ): string
  protected abstract getOrCreatePtyTitleTrackerEntry(ptyId: string): RuntimePtyTitleTrackerEntry
  protected abstract emitTerminalAgentStatusEvents(
    ptyId: string,
    chunk: Pick<ProcessedAgentStatusChunk, 'payloads'> & Partial<ProcessedAgentStatusChunk>,
    provenance?: RuntimeTerminalAgentStatusProvenance
  ): void
  protected abstract restoreAgentPromptLifecycleByteOrder(
    ptyId: string,
    titleInput: string,
    lastPayloadTitleOffset: number | null
  ): void
  protected abstract flushPendingTerminalSideEffectFacts(
    ptyId: string,
    entry: RuntimePtyTitleTrackerEntry
  ): void
}
