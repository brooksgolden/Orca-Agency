import { deriveCliWriterTopology } from './cli-writer-observation'
import { leadReplyOf, withAcceptedReply } from './server-accepted-reply'

import { isCommandCodeNewTurnWhileWorking } from '../../../shared/agent-status/output/command-code-turn-boundary'
import { isNewTurnEvent } from '../../../shared/agent-hook-listener/provider-event-routing'
import { reduceHostTurnEnd } from '../../../shared/agent-hook-listener/state/agent-hook-turn-end-timing'
import type { AgentHookEventPayload } from '../../../shared/agent-hook-listener/listener-event'
import type {
  AgentStatusObservation,
  AgentStatusObservationOrigin
} from '../../../shared/agent-status/contracts/agent-status-observation'
import { AGENT_STATUS_2A_CURRENT_PRODUCER_MODE } from '../../../shared/agent-status/transport/agent-status-legacy-adapter'
import { previousCodexTurnContext } from '../../../shared/agent-hook-listener/providers/codex/codex-session-start'
import { admitLegacyAgentStatus } from '../../../shared/agent-hook-listener/listener-state'
import type { EnrichedAgentHookEventPayload } from './server-types'
import { AgentHookServerStatusPromptTelemetry } from './server-status-prompt-telemetry'
import { resolveTurnStartedAt } from './server-status-turn-start'

// Evicting remembered evidence makes later replay fall back to its arrival time.
const MAX_REMEMBERED_EVIDENCE_OBSERVATIONS = 1024

export abstract class AgentHookServerStatusApplication extends AgentHookServerStatusPromptTelemetry {
  protected refreshTerminalStatusEvidence(
    previous: EnrichedAgentHookEventPayload,
    mutationBefore?: EnrichedAgentHookEventPayload,
    /** restatesHookRow: a program lease renews and republishes only a hook row's evidence clock; receivedAt stays the last hook's time for precedence. */
    options: {
      emitEnrichedStatus?: boolean
      newRun?: boolean
      restatesHookRow?: boolean
      origin?: AgentStatusObservationOrigin
      confirmedTerminalHandle?: string
      nativeWorkingOnly?: boolean
    } = {}
  ): void {
    const {
      emitEnrichedStatus = false,
      newRun = false,
      restatesHookRow = false,
      origin,
      confirmedTerminalHandle,
      nativeWorkingOnly = false
    } = options
    if (!this.canWriteLegacyStatusRow(previous)) {
      return
    }
    const connectionClearWatermark = previous.connectionId
      ? this.connectionTimestampWatermarkById.get(previous.connectionId)
      : undefined
    const now = Math.max(
      Date.now(),
      (connectionClearWatermark ?? -1) + 1,
      previous.restoredUnconfirmed ? previous.receivedAt + 1 : -1
    )
    if (previous.connectionId) {
      this.connectionTimestampWatermarkById.set(previous.connectionId, now)
    }
    const {
      receivedAt: _receivedAt,
      evidenceObservedAt: _evidenceObservedAt,
      stateStartedAt,
      observation: _observation,
      restoredUnconfirmed: _restoredUnconfirmed,
      isReplay: _isReplay,
      ...payload
    } = previous
    // Reattached PTYs do not recover launch tokens. Their fresh native output proves the current
    // working state, not the saved hook's task or launch authority. Retain its known resume ID
    // (as normal OSC updates do), but do not advertise it as a live hook observation.
    const currentPayload: EnrichedAgentHookEventPayload = nativeWorkingOnly
      ? {
          paneKey: payload.paneKey,
          tabId: payload.tabId,
          worktreeId: payload.worktreeId,
          connectionId: payload.connectionId,
          providerSession: payload.providerSession,
          receivedAt: now,
          stateStartedAt,
          turnStartedAt: payload.turnStartedAt,
          payload: { state: 'working', prompt: '', agentType: 'codex' }
        }
      : { ...payload, receivedAt: now, stateStartedAt }
    const refreshed = deriveCliWriterTopology(
      {
        ...currentPayload,
        ...(confirmedTerminalHandle ? { terminalHandle: confirmedTerminalHandle } : {}),
        receivedAt: restatesHookRow ? previous.receivedAt : now,
        evidenceObservedAt: now,
        stateStartedAt,
        observation: restatesHookRow
          ? this.stampObservation({ ...payload, isReplay: true }, 'hook', now)
          : origin && origin !== 'osc'
            ? this.observations.observe(payload.paneKey, {
                origin,
                observedAt: now,
                kind: 'snapshot'
              })
            : this.stampObservation(
                currentPayload,
                origin ?? (previous.observation?.origin === 'launch' && !newRun ? 'launch' : 'osc'),
                now
              )
      },
      mutationBefore ?? previous,
      this.cliWriterExecutionMatches,
      newRun
    )
    const firstRuntimeObservation = !this.runtimeObservedStatusPaneKeys.has(refreshed.paneKey)
    this.runtimeObservedStatusPaneKeys.add(refreshed.paneKey)
    if (!this.writeLegacyStatusRow(refreshed)) {
      return
    }
    this.commitStatusRowMutation(mutationBefore ?? previous, refreshed)
    this.scheduleStatusPersist()
    // Hidden resume identity can still say working; it must not renew awake or mobile leases.
    if (refreshed.providerSessionOnly === true) {
      return
    }
    if (firstRuntimeObservation) {
      this.notifyStatusChangeListeners()
    }
    this.emitStatusFreshnessObservation({
      paneKey: refreshed.paneKey,
      state: refreshed.payload.state,
      receivedAt: now,
      observedInCurrentRuntime: true,
      ...(refreshed.worktreeId ? { worktreeId: refreshed.worktreeId } : {}),
      ...(refreshed.terminalHandle ? { terminalHandle: refreshed.terminalHandle } : {})
    })
    if (emitEnrichedStatus || restatesHookRow) {
      this.emitEnrichedStatus(refreshed)
    }
  }

  protected writeLegacyStatusRow(entry: EnrichedAgentHookEventPayload): boolean {
    return admitLegacyAgentStatus(
      this.state,
      'main-status-update',
      entry,
      AGENT_STATUS_2A_CURRENT_PRODUCER_MODE
    )
  }
  /** Producer clocks date evidence and state; receivedAt retains delivery order. */
  protected attachStatusTiming(
    payload: AgentHookEventPayload,
    now = Date.now(),
    observedAt?: number,
    /** The stored row is an ended agent's: its timing is not this run's. */
    freshRun = false
  ): EnrichedAgentHookEventPayload {
    // Only live submissions open a new turn; cached starts restate historical context.
    if (
      !payload.isReplay &&
      (payload.hookEventName === 'UserPromptSubmit' ||
        payload.hasExplicitPrompt === true ||
        payload.opensTurn === true)
    ) {
      this.activeHookTurnCompletedAtByPaneKey.delete(payload.paneKey)
    }
    const previous = freshRun
      ? undefined
      : (this.state.lastStatusByPaneKey.get(payload.paneKey) as
          | EnrichedAgentHookEventPayload
          | undefined)
    const previousTurn = previousCodexTurnContext(previous, payload)
    const commandCodeNewTurn =
      previous !== undefined &&
      isCommandCodeNewTurnWhileWorking({
        agentType: payload.payload.agentType,
        previousState: previous.payload.state,
        incomingState: payload.payload.state,
        previousPrompt: previous.payload.prompt,
        incomingPrompt: payload.payload.prompt,
        hasExplicitPrompt: payload.hasExplicitPrompt,
        previousPromptInteractionKey: previous.promptInteractionKey,
        incomingPromptInteractionKey: payload.promptInteractionKey
      })
    const stateStartedAt =
      previousTurn && previousTurn.payload.state === payload.payload.state && !commandCodeNewTurn
        ? previousTurn.stateStartedAt
        : (observedAt ?? now)
    const turnStartedAt = resolveTurnStartedAt(previousTurn, payload, observedAt ?? now)
    // Relay rows carry their execution host's turn-end evidence.
    const { hostTurn, ...turnEnd } = reduceHostTurnEnd(
      previousTurn,
      payload,
      observedAt ?? now,
      payload.connectionId === null
    )
    const {
      stopHookActive: _stopHookActive,
      nativeTurnKey: _nativeTurnKey,
      opensTurn: _opensTurn,
      turnEndedAt: _turnEndedAt,
      turnEndDisposition: _turnEndDisposition,
      hostTurn: _hostTurn,
      replyCandidate: _replyCandidate,
      ...event
    } = payload
    return withAcceptedReply(
      {
        ...event,
        receivedAt: now,
        evidenceObservedAt: observedAt ?? this.resolveEvidenceObservedAt(payload, previous, now),
        stateStartedAt,
        // Producers cannot declare a main-agent turn start.
        turnStartedAt,
        ...turnEnd,
        ...(hostTurn ? { hostTurn } : {})
      },
      previousTurn,
      leadReplyOf(payload),
      !!previousTurn && this.sameTerminalOwner(previousTurn, payload)
    )
  }

  /** Replay keeps evidence age separate from arrival order; unknown age falls back to now. */
  private resolveEvidenceObservedAt(
    payload: AgentHookEventPayload,
    previous: EnrichedAgentHookEventPayload | undefined,
    now: number
  ): number {
    const remembered =
      previous?.evidenceObservedAt ?? this.evidenceObservedAtByPaneKey.get(payload.paneKey)
    const observedAt = payload.isReplay === true && remembered !== undefined ? remembered : now
    this.evidenceObservedAtByPaneKey.delete(payload.paneKey)
    this.evidenceObservedAtByPaneKey.set(payload.paneKey, observedAt)
    while (this.evidenceObservedAtByPaneKey.size > MAX_REMEMBERED_EVIDENCE_OBSERVATIONS) {
      const oldest = this.evidenceObservedAtByPaneKey.keys().next().value
      if (typeof oldest !== 'string') {
        break
      }
      this.evidenceObservedAtByPaneKey.delete(oldest)
    }
    return observedAt
  }

  /** Sequence every ingress with runtime provenance, including hook/OSC precedence. */
  protected stampObservation(
    payload: AgentHookEventPayload,
    origin: AgentStatusObservationOrigin,
    observedAt: number
  ): AgentStatusObservation {
    return this.observations.observe(payload.paneKey, {
      origin,
      observedAt,
      // Use provider classifiers; boundary event names vary.
      boundary:
        payload.opensTurn === true ||
        (payload.source !== undefined && isNewTurnEvent(payload.source, payload.hookEventName)),
      kind: payload.providerSessionOnly
        ? 'identity-only'
        : // Replay and OSC restate status rather than establish a fresh transition.
          payload.isReplay === true || origin === 'osc'
          ? 'snapshot'
          : 'transition'
    })
  }
}
