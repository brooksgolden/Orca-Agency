import { OrcaRuntimeWithCreatePtyHeadlessTerminalState } from './headless-terminal-state'
import type {
  PtyProviderBufferSnapshot,
  PtyProviderBufferSnapshotOptions
} from '../../../providers/pty/provider-contract'
import type { OrcaRuntimeWithWaitForLeafPtyId } from '../view/renderer-terminal-snapshot'

export abstract class OrcaRuntimeWithTerminalBufferSelectionHooks extends OrcaRuntimeWithCreatePtyHeadlessTerminalState {
  abstract replaceHeadlessTerminalFromRendererSnapshotForRecovery(
    ...args: Parameters<
      OrcaRuntimeWithWaitForLeafPtyId['replaceHeadlessTerminalFromRendererSnapshotForRecovery']
    >
  ): ReturnType<
    OrcaRuntimeWithWaitForLeafPtyId['replaceHeadlessTerminalFromRendererSnapshotForRecovery']
  >
  protected abstract captureProviderTerminalBuffer(
    ptyId: string,
    opts: PtyProviderBufferSnapshotOptions,
    generation: number
  ): Promise<PtyProviderBufferSnapshot | null>
}
