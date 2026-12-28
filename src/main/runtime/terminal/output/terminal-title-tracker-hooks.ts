import { OrcaRuntimeWithEmitDaemonPtyTransientFact } from './terminal-transient-facts'
import { getDecorativeTitleGateKey } from '../../../../shared/agent-status/title/agent-decorative-title-signature'
import type { RuntimePtyTitleTrackerEntry } from '../records/runtime-terminal-state-records'
import type { TerminalTitleFactMeta } from '../../../../shared/terminal/output/terminal-output-side-effects'
import type { AgentStatus } from '../../../../shared/agent-status/title/agent-title-core'

import type { AgentStatusRuntimeEnrichment } from '../../../ipc/agent-hooks/agent-status-ipc-boundary'
import type { TuiAgent } from '../../../../shared/agent-launch/catalog/tui-agent'

export abstract class OrcaRuntimeWithTitleTrackerHooks extends OrcaRuntimeWithEmitDaemonPtyTransientFact {
  abstract getAgentStatusTerminalHandleForPaneKey(
    ...args: Parameters<AgentStatusRuntimeEnrichment['getAgentStatusTerminalHandleForPaneKey']>
  ): ReturnType<AgentStatusRuntimeEnrichment['getAgentStatusTerminalHandleForPaneKey']>
  abstract getAgentStatusOrchestrationContextForPaneKey(
    ...args: Parameters<
      AgentStatusRuntimeEnrichment['getAgentStatusOrchestrationContextForPaneKey']
    >
  ): ReturnType<AgentStatusRuntimeEnrichment['getAgentStatusOrchestrationContextForPaneKey']>
  abstract getLocalTerminalAgentForPane(paneKey: string): TuiAgent | null
  protected abstract recheckHookAgentPresenceForPty(
    ptyId: string,
    exitedSince?: number
  ): Promise<'live' | 'unverifiable' | 'exited' | null>
  protected abstract applyTrackedPtyTitle(
    ptyId: string,
    rawTitle: string,
    normalizedTitle: string,
    meta?: TerminalTitleFactMeta
  ): boolean
  protected abstract confirmPtyAgentExit(ptyId: string, recoverCompletedHook?: boolean): void
  protected abstract classifyPtyTitleStatus(ptyId: string, rawTitle: string): AgentStatus | null
  protected abstract applyPtyProgramActivity(ptyId: string, activity: AgentStatus | null): void
  protected abstract createTerminalSideEffectCommandCodeDetector(
    ptyId: string
  ): NonNullable<RuntimePtyTitleTrackerEntry['commandCodeDetector']>

  protected getUnpersistedTrackedTitleForPty(ptyId: string | null): string | null {
    if (!ptyId || this.getTrackedRawTitleForPty(ptyId) !== null) {
      return null
    }
    // Why: a manual title is authoritative until explicitly cleared with null.
    const pty = this.ptysById.get(ptyId)
    if (pty && pty.title !== null) {
      return null
    }
    return this.ptyTitleTrackersByPtyId.get(ptyId)?.tracker.getLastNormalizedTitle() ?? null
  }

  /** Synthetic hook titles bypass both xterms; mobile snapshots must prefer main's tracker over serialized lastTitle. */
  protected preferTrackedLastTitle<T extends { lastTitle?: string }>(
    ptyId: string,
    snapshot: T
  ): T {
    const tracked = this.getTrackedDisplayTitleForPty(ptyId)
    if (!tracked) {
      return snapshot
    }
    return { ...snapshot, lastTitle: tracked }
  }

  /** Decorative comparison key: only recognized agent titles fold spinner frames. */
  protected makeDecorativeTitleGateKey(rawTitle: string, normalizedTitle: string): string {
    return getDecorativeTitleGateKey(rawTitle, normalizedTitle)
  }
}
