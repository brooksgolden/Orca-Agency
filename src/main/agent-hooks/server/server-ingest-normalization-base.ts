import {
  retainOpenCodeWriterTopology,
  retainTmuxHookWriterTopology
} from './cli-writer-observation'
import { AgentHookAttributionDiagnostics } from '../../../shared/agent-hook-listener/state/agent-hook-attribution-diagnostics'
import {
  checkHookOwnerPresence,
  restateHookRoot
} from '../../../shared/agent-hook-listener/presence/agent-hook-owner-presence'
import { normalizeHookPayload } from '../../../shared/agent-hook-listener/normalization/normalize-hook-payload'
import { withStopTranscriptReadsSkipped } from '../../../shared/agent-hook-listener/transcript-lines'
import { droidStopTranscriptPath } from '../../../shared/agent-hook-listener/providers/droid/droid-turn-outcome'
import type { AgentHookSource } from '../../../shared/agent-hook-listener/transport/agent-hook-relay'
import { resolveAgentStatusIdentity } from '../../../shared/agent-status/identity/agent-status-identity'
import {
  bindOpenCodeTuiSession,
  isOpenCodeSharedServerPost
} from '../../../shared/agent-hook-listener/opencode-session-registry'
import type { EnrichedAgentHookEventPayload, NormalizedLocalHook } from './server-types'
import type { AgentHookServerTmuxStatus } from './server-tmux-status'
import { getClaudeObservedConfigDirs } from '../../claude-accounts/profiles/routing/claude-profile-installed-router'
import { ServerHookTranscriptPrefetch } from './server-hook-transcript-prefetch'
import { AgentHookServerHookRowFiling } from './server-hook-row-filing'

export abstract class AgentHookServerIngestNormalizationBase extends AgentHookServerHookRowFiling {
  protected readonly hookTranscriptPrefetch = new ServerHookTranscriptPrefetch()

  protected readonly attributionDiagnostics = new AgentHookAttributionDiagnostics()
  /** Panes whose owner an undecided hook challenged: until that hook is admitted or refused, the
   *  owner's exit neither answers for the pane nor is forgotten. */
  protected readonly undecidedOwnerChallenges = new Map<string, number>()

  /** HTTP and spool hooks share one ownership preflight before provider folds; a drain passes
   *  the one answer deadline all its records share. */
  protected checkHookOwner(
    source: AgentHookSource,
    body: unknown,
    answerBy?: number
  ): Promise<unknown> | undefined {
    const challenges = this.undecidedOwnerChallenges
    let challenged: string | undefined
    const read = this.readHookRootEvidence
    const pending = checkHookOwnerPresence(
      this.state,
      source,
      body,
      this.env,
      (paneKey) => {
        challenged = this.resolvePaneKeyAlias(paneKey)
        challenges.set(challenged, (challenges.get(challenged) ?? 0) + 1)
        return this.checkAgentPresence(paneKey)
      },
      read && {
        read,
        answerBy,
        // A late answer re-applies the pane's current row with the authority it settles.
        reconcile: (completion) => {
          const event = this.statusHooksEnabled
            ? restateHookRoot(this.state, completion)
            : undefined
          if (event) {
            this.applyNormalizedStatus(event)
          }
        }
      }
    )
    // The caller admits or refuses the hook as soon as this settles, with no await in between.
    return pending?.finally(() => {
      if (!challenged) {
        return
      }
      const remaining = (challenges.get(challenged) ?? 1) - 1
      if (remaining > 0) {
        challenges.set(challenged, remaining)
      } else {
        challenges.delete(challenged)
      }
    })
  }

  protected override applyNormalizedStatus(
    ...args: Parameters<AgentHookServerTmuxStatus['applyNormalizedStatus']>
  ): EnrichedAgentHookEventPayload | undefined {
    const applied = super.applyNormalizedStatus(...args)
    const [incoming, , origin = 'hook'] = args
    // Claude can still block the prompt after this hook, and its idle may already have landed.
    if (
      applied?.payload.agentType === 'claude' &&
      origin === 'hook' &&
      incoming.hookEventName === 'UserPromptSubmit' &&
      this.programStatusFacets.claimPrompt(applied.paneKey)
    ) {
      this.settleClaudePromptBlocked(applied)
    }
    return applied
  }

  protected setClaudeBackgroundEvidence(
    paneKey: string,
    runningTasks: readonly string[] | undefined,
    hasActiveCron: boolean
  ): void {
    if (runningTasks) {
      this.state.claudeRunningNonAgentTasksByPaneKey.set(paneKey, runningTasks)
    } else {
      this.state.claudeRunningNonAgentTasksByPaneKey.delete(paneKey)
    }
    if (hasActiveCron) {
      this.state.claudeActiveSessionCronPaneKeys.add(paneKey)
    } else {
      this.state.claudeActiveSessionCronPaneKeys.delete(paneKey)
    }
  }

  /** Never scans a transcript on the event loop: a skipped Stop-text read comes back as a path. */
  protected normalizeLocalHookPayload(
    source: AgentHookSource,
    body: unknown,
    isReplay = false
  ): NormalizedLocalHook {
    const { value, skipped } = withStopTranscriptReadsSkipped(() =>
      this.normalizeLocalHookPayloadNow(source, body, isReplay)
    )
    const event = this.fileLocalHookRow(value.event, source, body)
    retainTmuxHookWriterTopology(event, body)
    const droidVerdictTranscriptPath = droidStopTranscriptPath(source, event, body)
    return { ...value, event, stopTranscriptPath: skipped.at(-1), droidVerdictTranscriptPath }
  }

  private normalizeLocalHookPayloadNow(
    source: AgentHookSource,
    body: unknown,
    isReplay: boolean
  ): NormalizedLocalHook {
    if ((source === 'claude' || source === 'codex') && typeof body === 'object' && body !== null) {
      const rawPaneKey = (body as Record<string, unknown>).paneKey
      const paneKey = typeof rawPaneKey === 'string' ? rawPaneKey.trim() : ''
      const canonicalPaneKey = this.resolvePaneKeyAlias(paneKey)
      const localAgent = paneKey ? this.localTerminalAgentResolver?.(canonicalPaneKey) : null
      const previous = paneKey
        ? this.getStatusSnapshotForPane(canonicalPaneKey).find(
            (entry) => !entry.providerSessionOnly && !entry.structuredHost
          )
        : undefined
      if (
        (localAgent && localAgent !== source) ||
        (!localAgent &&
          previous &&
          (previous.connectionId ?? null) === null &&
          resolveAgentStatusIdentity({
            existing: {
              agentType: previous.agentType,
              state: previous.state,
              updatedAt: previous.receivedAt,
              restoredUnconfirmed: previous.restoredUnconfirmed
            },
            incoming: source,
            now: Date.now()
          }).inheritedFromActivePane)
      ) {
        // Reject before normalization mutates the parent's prompt and tool caches.
        return { event: null }
      }
    }
    if (source !== 'claude' || typeof body !== 'object' || body === null) {
      const event = normalizeHookPayload(this.state, source, body, this.env, {
        isReplay,
        admitOpenCodeTui: (identity) => {
          const disposition = this.getAgentStatusDisposition(identity.paneKey, {
            ...identity,
            source,
            isReplay
          })
          if (disposition === 'restart') {
            this.observations.rebind(identity.paneKey)
          }
          return disposition !== 'suppress'
        }
      })
      retainOpenCodeWriterTopology(event, source, body)
      if (event?.hookEventName === 'SessionStart' && isOpenCodeSharedServerPost(source, body)) {
        this.kickOpenCodeBinder()
      }
      return {
        event,
        onAccepted: () =>
          bindOpenCodeTuiSession(this.state, source, body, event?.providerSession?.id)
      }
    }
    const rawPaneKey = (body as Record<string, unknown>).paneKey
    const paneKey = typeof rawPaneKey === 'string' ? rawPaneKey.trim() : ''
    if (!paneKey) {
      return { event: normalizeHookPayload(this.state, source, body, this.env, { isReplay }) }
    }
    const previousRunningTask = this.state.claudeRunningNonAgentTasksByPaneKey.get(paneKey)
    const previousActiveCron = this.state.claudeActiveSessionCronPaneKeys.has(paneKey)
    const event = normalizeHookPayload(this.state, source, body, this.env, { isReplay })
    const transcriptPath = event?.providerSession?.transcriptPath
    if (transcriptPath) {
      // A wrapper's CLAUDE_CONFIG_DIR is only visible here; History scans it too (#23505).
      getClaudeObservedConfigDirs()?.observeTranscriptPath(transcriptPath)
    }
    const nextRunningTask = this.state.claudeRunningNonAgentTasksByPaneKey.get(paneKey)
    const nextActiveCron = this.state.claudeActiveSessionCronPaneKeys.has(paneKey)
    this.setClaudeBackgroundEvidence(paneKey, previousRunningTask, previousActiveCron)
    if (!event || event.paneKey !== paneKey) {
      return { event }
    }
    // Nested CLIs inherit pane keys; rejected status must not change the owner's background-work gate.
    return {
      event,
      onAccepted: () => this.setClaudeBackgroundEvidence(paneKey, nextRunningTask, nextActiveCron)
    }
  }
}
