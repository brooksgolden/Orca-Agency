import {
  isFinalAutomationRunStatus,
  type AutomationRun,
  type AutomationRunStatus
} from '../../../shared/automations/history/automation-run'
import { automationRunRecency } from '../../../shared/automations/history/automation-session-reuse'
import type { RunTerminalUse } from '../../runtime/terminal/lifecycle/run-terminal-client-use'

export const RUN_TERMINAL_GRACE_MS = 10 * 60_000
/** A reattached process's earlier typing is unknowable, so its viewed terminal waits a day. */
export const RUN_TERMINAL_REATTACHED_VIEW_MS = 24 * 60 * 60_000
export const RUN_TERMINALS_KEPT_PER_AUTOMATION = 3

export type RunTerminalRetentionDeps = {
  listRuns: (automationId?: string) => readonly AutomationRun[]
  /** Driven and viewing terminals belong to the user and never close. */
  terminalClientUse: (run: AutomationRun) => RunTerminalUse
  /** A newer run has claimed this pane while its prompt or terminal record is still in flight. */
  terminalClaimedByAnotherRun?: (run: AutomationRun) => boolean
  /** Whether the run's pane still holds the run's own PTY; a dead or replaced one is forgotten. */
  runTerminalAlive: (run: AutomationRun) => boolean
  /** A missing handle alone cannot prove the recorded PTY stopped. */
  runTerminalGone?: (run: AutomationRun) => boolean
  /** True while the workspace layout still binds the run's pane to its PTY, as a sleep does to
   *  resume. */
  runPaneKept: (run: AutomationRun) => boolean
  /** A run completes at its turn's end; shells it left, or the turn they wake, may still be working. */
  runPaneHoldsLiveWork: (run: AutomationRun) => boolean
  /** Require fresh proof that only an idle shell remains in the PTY. */
  shellAloneAtPrompt: (run: AutomationRun) => Promise<boolean>
  /** Close only this run's pane and PTY; preserve user-created splits. */
  closeRunTerminal: (run: AutomationRun) => Promise<boolean>
  /** Close a finished run's pane only while it is bound to the exited PTY, or unbound and not
   *  asleep. */
  closeExitedRunTerminal: (run: PanedRun) => Promise<boolean>
  runOwnsWorkspace: (run: AutomationRun) => boolean
  /** Finished terminals an automation keeps open; defaults to the newest few. */
  keepCompletedTerminals?: (automationId: string) => number
  /** Preserve the resumable tab; return false if another terminal is live or sleep fails. */
  sleepRunWorkspace: (run: AutomationRun) => Promise<boolean>
  /** Clear terminal references while preserving status, error and output; keepPane clears only
   *  the PTY. */
  forgetRunTerminal: (run: AutomationRun, keepPane?: boolean) => Promise<void>
  /** Serialize retention with dispatch to protect reused panes. */
  inAutomationLane: <T>(automationId: string, operation: () => Promise<T>) => Promise<T>
  now?: () => number
}

const STARTING: ReadonlySet<AutomationRunStatus> = new Set(['pending', 'dispatching'])

export type RunTerminalRetention = {
  sweep: () => Promise<void>
  /** Release terminals before an update, bypassing grace and newest-run retention. */
  drain: () => Promise<number>
}

export function createRunTerminalRetention(deps: RunTerminalRetentionDeps): RunTerminalRetention {
  const now = deps.now ?? Date.now
  // Grace starts when the terminal first becomes a candidate.
  const firstSeenAt = new Map<string, number>()
  let sweeping: Promise<void> | null = null

  const forget = async (run: AutomationRun, keepPane = false): Promise<void> => {
    await deps.forgetRunTerminal(run, keepPane)
    firstSeenAt.delete(run.id)
  }

  /** Driven and viewing never close; viewed waits on its last view, unused and unknown on grace. */
  const clientUseAllowsClose = (
    run: AutomationRun,
    use: RunTerminalUse,
    graceMs: number
  ): boolean => {
    const firstSeen = firstSeenAt.get(run.id) ?? now()
    switch (use.state) {
      case 'driven':
      case 'viewing':
        return false
      case 'viewed':
        return (
          now() - (use.lastViewedAt ?? firstSeen) >=
          (use.freshSpawn ? RUN_TERMINAL_GRACE_MS : RUN_TERMINAL_REATTACHED_VIEW_MS)
        )
      case 'unused':
      case 'unknown':
        return now() - firstSeen >= graceMs
    }
  }

  const mayClose = async (run: AutomationRun, graceMs: number): Promise<boolean> => {
    if (!clientUseAllowsClose(run, deps.terminalClientUse(run), graceMs)) {
      return false
    }
    return (
      (run.status === 'completed' && !deps.runPaneHoldsLiveWork(run)) ||
      (await deps.shellAloneAtPrompt(run))
    )
  }

  const sweepAutomation = async (
    automationId: string,
    policy: RetentionPolicy
  ): Promise<number> => {
    const keep = typeof policy.keep === 'function' ? policy.keep(automationId) : policy.keep
    // Why: a session the next run reuses, or a workspace the run owns, keeps its finished pane.
    const reusesSession = (deps.keepCompletedTerminals?.(automationId) ?? 0) > 0
    let releasedCount = 0
    let kept = 0
    const ownedPaneKeys = new Set<string>()
    const seenTerminals = new Set<string>()
    const allRuns = deps
      .listRuns(automationId)
      .filter((run) => run.automationId === automationId)
      .toSorted((a, b) => automationRunRecency(b) - automationRunRecency(a))
    // Why: only the newest run that used a pane may close its exited tab.
    const newestRunByPane = new Map<string, string>()
    for (const run of allRuns) {
      if (run.terminalPaneKey && !newestRunByPane.has(run.terminalPaneKey)) {
        newestRunByPane.set(run.terminalPaneKey, run.id)
      }
    }
    const closeExitedRun = async (run: PanedRun, graceMs: number): Promise<boolean> => {
      if (newestRunByPane.get(run.terminalPaneKey) !== run.id) {
        return false
      }
      // Why: the PTY is proven gone, so no live-work check applies to any final status.
      if (!clientUseAllowsClose(run, deps.terminalClientUse(run), graceMs)) {
        return false
      }
      if (!(await deps.closeExitedRunTerminal(run))) {
        return false
      }
      await forget(run)
      return true
    }
    const runs = allRuns.filter(
      (run): run is PanedRun =>
        Boolean(run.terminalPaneKey) &&
        // Slept panes must remain resumable after their PTY is released.
        Boolean(run.terminalPtyId) &&
        !STARTING.has(run.status)
    )
    for (const run of runs) {
      try {
        if (!firstSeenAt.has(run.id)) {
          firstSeenAt.set(run.id, now())
        }
        if (deps.terminalClaimedByAnotherRun?.(run)) {
          continue
        }
        const terminalKey = `${run.terminalPaneKey}:${run.terminalPtyId}`
        if (seenTerminals.has(terminalKey)) {
          if (isFinalAutomationRunStatus(run.status)) {
            await forget(run)
          }
          continue
        }
        seenTerminals.add(terminalKey)
        // The newest run controls a reused pane; older runs retain their links until it closes.
        if (ownedPaneKeys.has(run.terminalPaneKey)) {
          continue
        }
        ownedPaneKeys.add(run.terminalPaneKey)
        // A terminal already gone holds no keep slot; only live ones stay viewable.
        if (!deps.runTerminalAlive(run)) {
          if (isFinalAutomationRunStatus(run.status) && (deps.runTerminalGone?.(run) ?? true)) {
            if (reusesSession || deps.runOwnsWorkspace(run)) {
              // A slept pane stays resumable from its keys; a closed one leaves nothing to open.
              await forget(run, deps.runPaneKept(run))
            } else if (await closeExitedRun(run, policy.graceMs)) {
              releasedCount += 1
            }
          }
          continue
        }
        if (kept < keep) {
          kept += 1
          continue
        }
        if (!(await mayClose(run, policy.graceMs))) {
          continue
        }
        if (deps.terminalClaimedByAnotherRun?.(run)) {
          continue
        }
        // Closing a completed run's own workspace would lose its resumable session.
        if (run.status === 'completed' && deps.runOwnsWorkspace(run)) {
          if (await deps.sleepRunWorkspace(run)) {
            firstSeenAt.delete(run.id)
            releasedCount += 1
          }
          continue
        }
        if (await deps.closeRunTerminal(run)) {
          releasedCount += 1
          await forget(run)
        }
      } catch (error) {
        console.error('[automations] could not close a run terminal:', error)
      }
    }
    // Backlog: a finished run whose pane outlived its forgotten PTY.
    const backlog = allRuns.filter(
      (run): run is PanedRun =>
        Boolean(run.terminalPaneKey) && !run.terminalPtyId && isFinalAutomationRunStatus(run.status)
    )
    for (const run of backlog) {
      try {
        if (!firstSeenAt.has(run.id)) {
          firstSeenAt.set(run.id, now())
        }
        if (
          reusesSession ||
          deps.runOwnsWorkspace(run) ||
          deps.terminalClaimedByAnotherRun?.(run)
        ) {
          continue
        }
        if (await closeExitedRun(run, policy.graceMs)) {
          releasedCount += 1
        }
      } catch (error) {
        console.error('[automations] could not close a finished run pane:', error)
      }
    }
    return releasedCount
  }

  const sweepOnce = async (policy: RetentionPolicy): Promise<number> => {
    let releasedCount = 0
    for (const automationId of new Set(deps.listRuns().map((run) => run.automationId))) {
      releasedCount += await deps.inAutomationLane(automationId, () =>
        sweepAutomation(automationId, policy)
      )
    }
    return releasedCount
  }

  const sweep = (): Promise<void> => {
    sweeping ??= sweepOnce({
      keep: deps.keepCompletedTerminals ?? RUN_TERMINALS_KEPT_PER_AUTOMATION,
      graceMs: RUN_TERMINAL_GRACE_MS
    })
      .then(() => {})
      .finally(() => {
        sweeping = null
      })
    return sweeping
  }

  const drain = async (): Promise<number> => {
    // Avoid closing a terminal twice during an active sweep.
    await sweeping?.catch(() => {})
    return sweepOnce({ keep: 0, graceMs: 0 })
  }

  return { sweep, drain }
}

type RetentionPolicy = { keep: number | ((automationId: string) => number); graceMs: number }

type PanedRun = AutomationRun & { terminalPaneKey: string }
