import { recognizeAgentProcess } from '../../../../shared/agent-status/process/agent-process-recognition'
import type { TerminalAgent } from '../../../../shared/agent-status/identity/terminal-agent'
import { withTimeoutResult } from '../../../../shared/concurrency/promise-timeout-fallback'

import type { LocalPtyAgentOwnerObservation } from '../../local-pty-agent-owner-observation'
import type { RuntimePtyController } from './runtime-pty-controller-contract'
import type {
  PtyForegroundProcessRead,
  PtyForegroundProcessReadEntry
} from './pty-foreground-observation-state'
import { RuntimePtyForegroundAgentBase } from './runtime-pty-foreground-agent-base'

const NATIVE_CLAUDE_VERSION_NAME = /^\d+\.\d+\.\d+$/
// Main attaches 4 surviving sessions at a time; past this a stuck attach no longer delays the scan.
const PENDING_ATTACH_WAIT_MS = 10_000

export class RuntimePtyForegroundAgent extends RuntimePtyForegroundAgentBase {
  protected async load(ptyId: string, afterTitle: number): Promise<boolean> {
    const controller = this.deps.getController()
    const pty = this.deps.getPty(ptyId)
    if (!controller || !pty?.connected) {
      return false
    }
    const incarnation = pty.incarnationId
    const launchAgent = pty.launchAgent
    const launchToken = pty.launchToken
    const result = await this.read(ptyId, afterTitle)
    if (
      !result ||
      result.controller !== this.deps.getController() ||
      !result.available ||
      this.deps.getPty(ptyId) !== pty ||
      pty.incarnationId !== incarnation ||
      pty.launchAgent !== launchAgent ||
      pty.launchToken !== launchToken ||
      !pty.connected
    ) {
      return false
    }
    const { agent: readAgent, superseded } = await this.agentOfRead(ptyId, result, {
      supersedesScan: true
    })
    if (
      superseded ||
      this.deps.getController() !== controller ||
      this.deps.getPty(ptyId) !== pty ||
      pty.incarnationId !== incarnation ||
      pty.launchAgent !== launchAgent ||
      pty.launchToken !== launchToken ||
      !pty.connected
    ) {
      return false
    }
    const nativeStatus = pty.lastAgentStatus
    const observedLaunch = this.observedLaunches.get(pty)
    const launchWasObserved =
      observedLaunch?.agent === launchAgent &&
      observedLaunch?.token === launchToken &&
      observedLaunch?.incarnation === incarnation
    const previousProof = this.ownerProofs.get(pty)
    const reusableProof =
      previousProof?.agent === launchAgent &&
      previousProof.token === launchToken &&
      previousProof.incarnation === incarnation &&
      previousProof.readAgent === readAgent &&
      previousProof.nativeStatus === nativeStatus &&
      previousProof.observation.available
    if (!reusableProof) {
      this.ownerProofs.delete(pty)
    }
    const needsOwnerProof = pty.launchAgent
      ? readAgent !== pty.launchAgent || !launchWasObserved
      : readAgent !== pty.foregroundAgent
    const localOwner: LocalPtyAgentOwnerObservation =
      reusableProof && (!launchAgent || launchWasObserved)
        ? previousProof.observation
        : needsOwnerProof
          ? await this.deps.observeLocalOwner(pty)
          : { available: false }
    if (
      this.deps.getPty(ptyId) !== pty ||
      pty.incarnationId !== incarnation ||
      pty.launchAgent !== launchAgent ||
      pty.launchToken !== launchToken ||
      pty.lastAgentStatus !== nativeStatus ||
      this.deps.getController() !== controller ||
      !pty.connected
    ) {
      return false
    }
    if (needsOwnerProof && localOwner.available) {
      this.ownerProofs.set(pty, {
        agent: launchAgent,
        token: launchToken,
        incarnation,
        readAgent,
        nativeStatus,
        observation: localOwner
      })
    }
    if (pty.launchAgent && localOwner.launchPresent) {
      this.observedLaunches.set(pty, { agent: launchAgent, token: launchToken, incarnation })
    }
    if (pty.launchAgent) {
      // A complete local inventory distinguishes the parent from its nested tools.
      if (readAgent !== pty.launchAgent) {
        if (
          !localOwner.available ||
          localOwner.launchPresent ||
          (pty.launchToken && !launchWasObserved && !localOwner.agent)
        ) {
          return false
        }
        if (!localOwner.agent && !(await controller.confirmShellForeground?.(ptyId))) {
          return false
        }
        if (
          this.deps.getPty(ptyId) !== pty ||
          pty.incarnationId !== incarnation ||
          pty.launchAgent !== launchAgent ||
          pty.launchToken !== launchToken ||
          pty.lastAgentStatus !== nativeStatus ||
          this.deps.getController() !== controller ||
          !pty.connected
        ) {
          return false
        }
        this.deps.retireLaunchOwner(ptyId)
      }
    }
    // An ambiguous or unreadable local lineage cannot transfer an existing owner.
    const agent = localOwner.available
      ? localOwner.agent
      : needsOwnerProof && localOwner.local && pty.foregroundAgent
        ? pty.foregroundAgent
        : readAgent
    if (pty.foregroundAgent === agent) {
      return false
    }
    pty.foregroundAgent = agent
    this.deps.touchSnapshot(ptyId)
    return true
  }

  /** The agent now in the PTY's foreground, whoever launched it. */
  async identifyForeground(ptyId: string): Promise<TerminalAgent | null> {
    const controller = this.deps.getController()
    const pty = this.deps.getPty(ptyId)
    if (!controller || !pty?.connected) {
      return null
    }
    const result = await this.read(ptyId)
    if (!result || result.controller !== this.deps.getController() || !result.available) {
      return null
    }
    return (await this.agentOfRead(ptyId, result, { supersedesScan: false })).agent
  }

  /** The agent a foreground read names; a native Claude's version name is confirmed by one scan
   *  unless the pane's launch names Claude. `superseded`: a newer load() read or forget() overtook the scan. */
  protected async agentOfRead(
    ptyId: string,
    result: PtyForegroundProcessRead,
    { supersedesScan }: { supersedesScan: boolean }
  ): Promise<{ agent: TerminalAgent | null; superseded: boolean }> {
    const foregroundName = result.process
    const agent = recognizeAgentProcess(foregroundName)?.agent ?? null
    const confirmed = this.confirmedByPtyId.get(ptyId)
    // Native Claude's p_comm is its versions/<semver> binary; only a process-table scan reads its argv.
    if (agent || !foregroundName || !NATIVE_CLAUDE_VERSION_NAME.test(foregroundName)) {
      // The tracker names `claude` for a second after a scan; that agrees with, not replaces, the scan.
      if (!agent || agent !== confirmed?.agent) {
        this.confirmedByPtyId.delete(ptyId)
        if (supersedesScan) {
          this.foregroundEpochs.delete(ptyId)
        }
      }
      return { agent, superseded: false }
    }
    if (confirmed?.foregroundName === foregroundName) {
      return { agent: confirmed.agent, superseded: false }
    }
    // Windows native Claude is claude.exe (recognized by name), and confirm there forces a full scan.
    if (process.platform === 'win32') {
      return { agent: null, superseded: false }
    }
    const epoch = this.foregroundEpochs.get(ptyId) ?? {}
    this.foregroundEpochs.set(ptyId, epoch)
    // A surviving session's attach restores the agent Orca launched in it, which then needs no scan.
    const attach = this.deps.pendingAttach(ptyId)
    if (attach) {
      await withTimeoutResult(attach, PENDING_ATTACH_WAIT_MS)
    }
    if (this.deps.getPty(ptyId)?.launchAgent === 'claude') {
      return { agent: 'claude', superseded: this.foregroundEpochs.get(ptyId) !== epoch }
    }
    const confirmedAgent =
      recognizeAgentProcess(await this.confirm(result.controller, ptyId))?.agent ?? null
    const superseded = this.foregroundEpochs.get(ptyId) !== epoch
    if (result.controller !== this.deps.getController()) {
      return { agent: null, superseded }
    }
    // Only a recognized agent is kept, so a "not an agent" verdict is rescanned on the next dialog.
    if (confirmedAgent && !superseded) {
      this.confirmedByPtyId.set(ptyId, { foregroundName, agent: confirmedAgent })
    }
    return { agent: confirmedAgent, superseded }
  }

  protected async confirm(controller: RuntimePtyController, ptyId: string): Promise<string | null> {
    try {
      return (await controller.confirmForegroundProcess?.(ptyId)) ?? null
    } catch {
      return null
    }
  }

  protected deleteRead(ptyId: string, entry: PtyForegroundProcessReadEntry): void {
    if (this.reads.get(ptyId) === entry) {
      this.reads.delete(ptyId)
    }
  }
}
