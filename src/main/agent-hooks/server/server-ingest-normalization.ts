import { parsePaneKey } from '../../../shared/workspace-layout/stable-pane-id'

import {
  buildSpoolHookBody,
  type SpoolRecord
} from '../../../shared/agent-hook-listener/transport/agent-hook-spool'

import {
  isAgentHookSource,
  type AgentHookSource
} from '../../../shared/agent-hook-listener/transport/agent-hook-relay'

import type { NormalizedLocalHook } from './server-types'

import type { PrefetchedHookScope } from './server-hook-transcript-prefetch'
import { AgentHookServerIngestNormalizationBase } from './server-ingest-normalization-base'

export abstract class AgentHookServerIngestNormalization extends AgentHookServerIngestNormalizationBase {
  /** Normalizes and applies one local hook; returns the row that owns its tool call, if any. */
  protected ingestLocalHook(
    source: AgentHookSource,
    aliasedBody: unknown
  ): NormalizedLocalHook['event'] {
    const normalized = this.normalizeLocalHookPayload(source, aliasedBody)
    if (source === 'muse' && !normalized.event) {
      this.rearmIgnoredMuseHook(aliasedBody)
    }
    const { disposition: statusDisposition, liftRestartTokenFence } = normalized.event
      ? this.resolveLocalHookStatusDisposition(
          source,
          normalized.event,
          this.readHookRootEvidence === undefined
        )
      : { disposition: 'suppress' as const, liftRestartTokenFence: undefined }
    let toolCallOwner: NormalizedLocalHook['event'] = null
    if (normalized.event && statusDisposition !== 'suppress') {
      const restartedAuthority =
        statusDisposition === 'restart' && source === 'omp'
          ? this.restoreRetiredStatusRestart(normalized.event.paneKey)
          : undefined
      const event =
        statusDisposition === 'restart'
          ? {
              ...normalized.event,
              launchToken: undefined,
              ...(restartedAuthority
                ? {
                    ...restartedAuthority,
                    tabId: parsePaneKey(restartedAuthority.paneKey)?.tabId
                  }
                : {})
            }
          : normalized.event
      if (statusDisposition === 'restart') {
        // A new session must not inherit the retired one's observation order.
        this.observations.rebind(event.paneKey)
      }
      this.recordCurrentAuthorityObservation(event)
      toolCallOwner = event
      const enriched = this.applyLocalHookAndReply(
        source,
        aliasedBody,
        liftRestartTokenFence ? { ...event, liftRestartTokenFence } : event,
        normalized
      )
      if (enriched) {
        this.checkAgentPresenceAfterHook(event, enriched)
        this.scheduleTranscriptPoll(source, aliasedBody, enriched)
      }
    }
    return toolCallOwner
  }

  // Spool records are durable replay evidence, not a live observation.
  protected ingestSpoolRecord(record: SpoolRecord, answerBy?: number): Promise<void> | void {
    if (!isAgentHookSource(record.source)) {
      return
    }
    const token = this.token
    const statusHookGeneration = this.statusHookGeneration
    const apply = (prefetched?: PrefetchedHookScope) => {
      try {
        if (
          !this.statusHooksEnabled ||
          this.token !== token ||
          this.statusHookGeneration !== statusHookGeneration
        ) {
          throw new Error('Status hook spool replay interrupted')
        }
        const run = () => this.applySpoolHook(record, body)
        ;(prefetched?.run ?? ((fn: () => void) => fn()))(run)
      } finally {
        prefetched?.release()
      }
    }
    const source = record.source
    const body = this.normalizeHookBodyPaneKeyAlias(buildSpoolHookBody(record))
    const pending = this.checkHookOwner(source, body, answerBy)
    if (source === 'codex' || source === 'antigravity') {
      return Promise.resolve(pending)
        .then(() => this.hookTranscriptPrefetch.prefetchSpool(this.state, source, body))
        .then(apply)
    }
    return pending ? pending.then(() => apply()) : apply()
  }

  private applySpoolHook(record: SpoolRecord, body: unknown): void {
    if (!isAgentHookSource(record.source)) {
      return
    }
    const normalized = this.normalizeLocalHookPayload(record.source, body, true)
    if (!normalized.event) {
      return
    }
    const exit = this.agentExitedAtByPaneKey.get(this.resolvePaneKeyAlias(normalized.event.paneKey))
    // Whole-second spool timestamps prove pre-exit ownership only with a full second of separation.
    if (exit && record.receivedAt + 1000 <= exit.at) {
      return
    }
    const replay = { ...normalized.event, isReplay: true as const }
    const statusDisposition = this.getAgentStatusDisposition(replay.paneKey, {
      source: record.source,
      hookEventName: replay.hookEventName,
      isReplay: true,
      hasExplicitPrompt: replay.hasExplicitPrompt,
      launchToken: replay.launchToken
    })
    if (statusDisposition === 'suppress') {
      return
    }
    const event = statusDisposition === 'restart' ? { ...replay, launchToken: undefined } : replay
    if (statusDisposition === 'restart') {
      this.observations.rebind(event.paneKey)
    }
    this.recordCurrentAuthorityObservation(event)
    const enriched = this.applyReplayedHookAndReply(event, normalized, record.receivedAt)
    // Replay defers children whose rollout path is unresolved; only the poll finds and reads them.
    if (enriched && record.source === 'codex') {
      this.requestReplayTranscriptPoll(body, enriched)
    }
    if (event.payload.state !== 'done') {
      this.withdrawReplayObservation(this.resolvePaneKeyAlias(event.paneKey))
    }
  }
}
