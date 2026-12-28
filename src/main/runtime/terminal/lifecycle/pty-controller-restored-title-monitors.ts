import { OrcaRuntimeWithPtyControllerInventoryListing } from './pty-controller-inventory-listing'

import { resolveAgentStatusBinding } from '../../../ipc/agent-hooks/agent-status-ipc-boundary'
import { pruneOldestMapEntry } from './pty-controller-inventory-listing'

export abstract class OrcaRuntimeWithRestoredWorkingTitleMonitors extends OrcaRuntimeWithPtyControllerInventoryListing {
  private readonly restoredWorkingTitleMonitors = new Map<string, string>()

  /** Agency: a restored Codex working title is confirmed only after its inventory-proven local PTY is reattached. */
  protected reconcileRestoredWorkingTitleMonitor(ptyId: string, attempt = 0): void {
    const pty = this.ptysById.get(ptyId)
    if (!pty?.connected || pty.connectionId !== null || !pty.paneKey || !pty.incarnationId) {
      return
    }
    const row = (this.getAgentProviderSessionRowsForPaneFn?.(pty.paneKey) ?? []).find(
      (candidate) =>
        candidate.agentType === 'codex' &&
        candidate.state === 'working' &&
        candidate.restoredUnconfirmed === true &&
        (candidate.connectionId ?? null) === null
    )
    const receipt = this.restoredOrchestrationAuthorityByPtyId.get(ptyId)
    const binding = resolveAgentStatusBinding(pty.paneKey, this)
    if (
      !row ||
      this.graphStatus !== 'ready' ||
      binding.kind !== 'pane' ||
      receipt?.paneKey !== pty.paneKey ||
      receipt?.terminalHandle !== binding.terminalHandle ||
      receipt?.processIncarnation !== binding.processIncarnation ||
      !this.isKnownUnattachedLocalDaemonPty(ptyId) ||
      (row.terminalHandle && row.terminalHandle !== binding.terminalHandle) ||
      this.restoredWorkingTitleMonitors.get(ptyId) === binding.processIncarnation
    ) {
      return
    }
    const attachment = this.mainDaemonAttachments.ensure(ptyId)
    if (!attachment) {
      return
    }
    const incarnation = binding.processIncarnation
    this.restoredWorkingTitleMonitors.set(ptyId, incarnation)
    pruneOldestMapEntry(this.restoredWorkingTitleMonitors, 512)
    // Observe the shared stream acquisition; fresh native bytes alone confirm status.
    void attachment.then((attached) => {
      if (!attached && this.restoredWorkingTitleMonitors.get(ptyId) === incarnation) {
        this.restoredWorkingTitleMonitors.delete(ptyId)
        if (attempt < 2) {
          const retry = setTimeout(
            () => {
              if (this.getTerminalProcessIncarnation(binding.terminalHandle) === incarnation) {
                this.reconcileRestoredWorkingTitleMonitor(ptyId, attempt + 1)
              }
            },
            500 * (attempt + 1)
          )
          retry.unref()
        }
      }
    })
  }
}
