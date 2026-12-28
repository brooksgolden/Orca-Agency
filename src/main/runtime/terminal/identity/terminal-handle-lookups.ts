import type { TerminalIdentityReadContext } from '../query/terminal-identity-read-context'
import { OrcaRuntimeWithBuildPtyTerminalSummary } from '../query/pty-terminal-summary'

export abstract class OrcaRuntimeWithHandleLookups extends OrcaRuntimeWithBuildPtyTerminalSummary {
  protected findHandleForPtyRecord(
    ptyId: string,
    context?: TerminalIdentityReadContext
  ): string | null {
    const candidates = context ? context.syntheticHandles(ptyId) : this.handles.keys()
    for (const handle of candidates) {
      const record = this.handles.get(handle)
      if (!record) {
        continue
      }
      if (
        record.runtimeId === this.runtimeId &&
        record.ptyId === ptyId &&
        record.tabId.startsWith('pty:')
      ) {
        return handle
      }
    }
    return null
  }

  protected refreshWritableFlags(): void {
    const ready = this.graphStatus === 'ready'
    const groups = this.leavesByPtyId.values()
    for (const group of groups) {
      for (const leaf of group) {
        leaf.writable = ready && leaf.connected && leaf.ptyId !== null
      }
    }
  }
}
