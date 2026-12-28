import { OrcaRuntimeWithAgentOrchestrationDependencies } from '../orchestration/crew/runtime-agent-orchestration-dependencies'
import type { RuntimePtyForegroundAgent } from '../terminal/lifecycle/runtime-pty-foreground-agent'
import { OpenCodeRunLifetimeStatus } from '../terminal/output/opencode-run-lifetime-status'
import { readLocalPtyForegroundCommandLine } from '../terminal/lifecycle/local-pty-foreground-command-line'
import { isAgentStatusHooksEnabledForAgent } from '../../../shared/agent-hook-listener/configuration/agent-status-hooks-setting'
import {
  observeLocalPtyAgentOwner,
  type LocalPtyAgentOwnerObservation
} from '../local-pty-agent-owner-observation'
import type { RuntimePtyWorktreeRecord } from '../terminal/records/runtime-terminal-state-records'

/** Local agent-run lifetime and owner observation, split out to keep runtime-service-state.ts under its line cap. */
export abstract class OrcaRuntimeWithOpenCodeRunLifetime extends OrcaRuntimeWithAgentOrchestrationDependencies {
  protected abstract readonly ptyForegroundAgent: RuntimePtyForegroundAgent

  protected observePtyLocalOwner(
    pty: RuntimePtyWorktreeRecord
  ): Promise<LocalPtyAgentOwnerObservation> {
    return observeLocalPtyAgentOwner(pty, this.getLocalProvider())
  }

  protected readonly openCodeRunLifetime = new OpenCodeRunLifetimeStatus({
    isStopping: (ptyId) =>
      this.intentionalPtyStops
        .claimExit(ptyId, this.ptysById.get(ptyId)?.incarnationId)
        .includes('reversible'),
    isObservablePty: (ptyId) => {
      const pty = this.ptysById.get(ptyId)
      // SSH/WSL foregrounds belong to the host/guest, not this process.
      return !!pty && !pty.connectionId && !pty.wslDistro && !this.wslDistroByPtyId.has(ptyId)
    },
    isStatusEnabled: (agent) =>
      isAgentStatusHooksEnabledForAgent(this.store?.getSettings?.(), agent),
    readForegroundProcessName: async (ptyId) => {
      const read = await this.ptyForegroundAgent.read(ptyId)
      return read?.available ? read.process : null
    },
    readForegroundCommandLine: (ptyId, foregroundProcess) =>
      readLocalPtyForegroundCommandLine(ptyId, foregroundProcess),
    // Renderer command-finished can drop unchanged status rows; publish Done after that fact.
    publish: (ptyId, payload, yieldsToHookSince) =>
      this.runAfterPendingTerminalSideEffectFacts(ptyId, () =>
        this.emitTerminalAgentStatusEvents(
          ptyId,
          { payloads: [payload] },
          { origin: 'process', yieldsToHookSince }
        )
      ),
    now: () => Date.now()
  })
}
