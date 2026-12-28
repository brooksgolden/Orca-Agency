import type { AutomationRun } from '../../../shared/automations/history/automation-run'
import type { Store } from '../../persistence/loading-store/store'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import type { AutomationService } from '../automation-service'
import { createRunTerminalRetention, type RunTerminalRetention } from './run-terminal-retention'
import {
  runPaneBoundPtyId,
  runPaneKeepsRunPty,
  runTabFocusedAt,
  runTabOnScreen
} from './run-terminal-workspace-session'

export type RunOwnHandleRuntime = Pick<
  OrcaRuntimeService,
  'getTerminalHandleForPaneKey' | 'getTerminalPtyIdForHandle' | 'getPtyLivenessVerdict'
>

export function runOwnHandle(runtime: RunOwnHandleRuntime, run: AutomationRun): string | null {
  const handle = run.terminalPaneKey
    ? runtime.getTerminalHandleForPaneKey(run.terminalPaneKey)
    : null
  // A closed pane's handle still resolves to its PTY for exit waits; only the exit verdict tells.
  return handle &&
    run.terminalPtyId &&
    runtime.getTerminalPtyIdForHandle(handle) === run.terminalPtyId &&
    runtime.getPtyLivenessVerdict(run.terminalPtyId)?.status !== 'exited'
    ? handle
    : null
}

export function createRuntimeRunTerminalRetention(
  service: AutomationService,
  store: Store,
  runtime: OrcaRuntimeService
): RunTerminalRetention {
  return createRunTerminalRetention({
    listRuns: (automationId) => store.listAutomationRuns(automationId),
    // Why: only a session the next run reuses is worth its memory once a run finishes.
    keepCompletedTerminals: (automationId) =>
      store.listAutomations().some((entry) => entry.id === automationId && entry.reuseSession)
        ? 1
        : 0,
    terminalClientUse: (run) => {
      const focusedAt = runTabFocusedAt(runtime, run)
      const onScreen = runTabOnScreen(runtime, run)
      if (run.terminalPtyId) {
        return runtime.readRunTerminalUse(run.terminalPtyId, focusedAt, onScreen)
      }
      if (onScreen) {
        return { state: 'viewing' }
      }
      // Why: a forgotten PTY's typing is gone, so only its tab's focus can tell a viewed pane.
      return focusedAt === null
        ? { state: 'unknown' }
        : { state: 'viewed', freshSpawn: false, lastViewedAt: focusedAt }
    },
    runTerminalAlive: (run) => runOwnHandle(runtime, run) !== null,
    runTerminalGone: (run) =>
      !!run.terminalPtyId && runtime.getPtyLivenessVerdict(run.terminalPtyId)?.status === 'exited',
    runPaneKept: (run) => runPaneKeepsRunPty(runtime, run),
    runPaneHoldsLiveWork: (run) =>
      !!run.terminalPaneKey &&
      runtime
        .getAgentStatusRowsForPane(run.terminalPaneKey)
        .some((row) => !row.providerSessionOnly && row.state !== 'done'),
    closeExitedRunTerminal: async (run) => {
      const paneKey = run.terminalPaneKey
      const handle = paneKey ? runtime.getTerminalHandleForPaneKey(paneKey) : null
      if (!paneKey || !handle) {
        return false
      }
      if (run.terminalPtyId) {
        // Why: a respawned or slept pane no longer shows this run's exited PTY.
        if (
          !runPaneKeepsRunPty(runtime, run) ||
          runtime.getPtyLivenessVerdict(run.terminalPtyId)?.status !== 'exited'
        ) {
          return false
        }
      } else {
        // Why: a slept pane keeps its keys to resume and reads as unbound, as a forgotten one does.
        const boundPtyId = runPaneBoundPtyId(runtime, run)
        if (
          runtime.sleptAgentHandleForPane(paneKey) !== null ||
          (boundPtyId !== null && runtime.getPtyLivenessVerdict(boundPtyId)?.status !== 'exited')
        ) {
          return false
        }
      }
      try {
        // Closing a dead leaf removes only that pane, preserving user-created splits.
        await runtime.closeTerminal(handle)
        return true
      } catch (error) {
        console.error('[automations] could not close an exited run pane:', error)
        return false
      }
    },
    shellAloneAtPrompt: (run) =>
      run.terminalPtyId
        ? runtime.confirmTerminalShellAlone(run.terminalPtyId)
        : Promise.resolve(false),
    closeRunTerminal: async (run) => {
      const handle = runOwnHandle(runtime, run)
      if (!handle) {
        return false
      }
      // Preserve user-created splits in the same tab.
      const closed = await runtime.closeTerminal(handle)
      return (
        closed.ptyKilled ||
        (!!run.terminalPtyId &&
          runtime.getPtyLivenessVerdict(run.terminalPtyId)?.status === 'exited')
      )
    },
    // Shared workspaces must close run panes rather than accumulate sleeping tabs.
    runOwnsWorkspace: (run) => {
      const provenance = run.workspaceId
        ? store.getWorktreeMeta(run.workspaceId)?.automationProvenance
        : undefined
      // Why: a client-origin label names another owner's run, never one of this host's.
      return provenance?.origin !== 'client' && provenance?.automationRunId === run.id
    },
    sleepRunWorkspace: async (run) => {
      const ptyId = run.terminalPtyId
      if (!run.workspaceId || !ptyId) {
        return false
      }
      try {
        // Sleep only this PTY, preserving other live terminals and the agent resume state.
        const sleep = await runtime.sleepTerminalsForWorktree(`id:${run.workspaceId}`, {
          soleLivePtyId: ptyId
        })
        // A retry may find no live PTYs if an earlier sleep stopped the process before failing.
        const slept =
          sleep.livePtyIds.length === 0 ||
          (sleep.stoppedPtyIds.includes(ptyId) && !sleep.remainingLivePtyIds?.includes(ptyId))
        if (!slept) {
          return false
        }
      } catch (error) {
        console.error('[automations] could not sleep a run workspace:', error)
        return false
      }
      // Preserve tab and pane keys for resuming the slept agent.
      await service.markDispatchResult({ runId: run.id, status: run.status, terminalPtyId: null })
      return true
    },
    inAutomationLane: (automationId, operation) =>
      service.runInAutomationLane(automationId, operation),
    forgetRunTerminal: async (run, keepPane) => {
      // An idle shell proves a dispatched run exited without a completion result.
      const unfinished = run.status === 'dispatched'
      await service.markDispatchResult({
        runId: run.id,
        status: unfinished ? 'dispatch_failed' : run.status,
        error: unfinished
          ? (run.error ?? 'The agent exited without reporting completion.')
          : run.error,
        ...(keepPane ? {} : { terminalSessionId: null, terminalPaneKey: null }),
        terminalPtyId: null
      })
    }
  })
}
