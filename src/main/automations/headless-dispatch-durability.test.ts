import { describe, expect, it, vi } from 'vitest'
import { buildProfileStateCutoverFixture } from '../persistence/profile-state-cutover-fixture'
import type { Automation } from '../../shared/automations/automation-definition'
import type {
  AutomationPrecheckResult,
  AutomationRun,
  AutomationDispatchResult
} from '../../shared/automations/history/automation-run'
import type { AutomationLaunch } from './launch/automation-launch'
import {
  runAutomationLaunch,
  type AutomationLaunchContext
} from './dispatch/automation-launch-runner'
import { ScheduledLocalAutomationDeferredError } from './local-schedule-gate'

function fixture(launch: AutomationLaunch) {
  const state = buildProfileStateCutoverFixture('/fixture')
  const automation: Automation = { ...state.automations[0], precheck: null }
  const run: AutomationRun = {
    ...state.automationRuns[0],
    automationId: automation.id,
    trigger: 'scheduled',
    status: 'dispatching'
  }
  const dispatched: AutomationRun = { ...run, ...launch, status: 'dispatched' }
  return {
    automation,
    run,
    target: { ok: true as const, cwd: state.repos[0].path, repo: state.repos[0] },
    dispatcher: vi.fn(async () => launch),
    runs: {
      createRun: vi.fn(async () => run),
      updateRun: vi.fn(async (_result: AutomationDispatchResult) => dispatched),
      repeatSkip: vi.fn(async () => null),
      advanceNextRun: vi.fn(async () => automation)
    },
    runPrecheck: vi.fn<() => Promise<AutomationPrecheckResult | null>>(async () => null),
    markDispatchResult: vi.fn(async () => dispatched),
    watchRun: vi.fn()
  }
}

function runHeadlessAutomationDispatch(
  context: ReturnType<typeof fixture> & Pick<AutomationLaunchContext, 'canLaunchScheduledLocal'>
) {
  return runAutomationLaunch({
    ...context,
    isDispatching: () => true,
    transition: (result: Omit<AutomationDispatchResult, 'runId'>) => ({
      applied: true,
      run: context.runs.updateRun({ runId: context.run.id, ...result })
    })
  })
}

const terminal = {
  sessionKind: 'terminal' as const,
  chatSessionId: null,
  workspaceId: 'launched-workspace',
  terminalSessionId: 'launched-tab',
  terminalPaneKey: 'launched-pane',
  terminalPtyId: 'launched-pty'
}

describe('headless automation observation during persistence', () => {
  it('handles an early completion rejection while the dispatched write is stalled', async () => {
    const completion = Promise.withResolvers<never>()
    const acknowledgement = Promise.withResolvers<AutomationRun>()
    const context = fixture({ ...terminal, completion: completion.promise })
    context.runs.updateRun.mockReturnValueOnce(acknowledgement.promise)
    const pending = runHeadlessAutomationDispatch(context)
    await vi.waitFor(() => expect(context.runs.updateRun).toHaveBeenCalledOnce())
    completion.reject(new Error('agent exited early'))
    await vi.waitFor(() =>
      expect(context.markDispatchResult).toHaveBeenCalledWith({
        runId: context.run.id,
        status: 'dispatch_failed',
        ...terminal,
        workspaceDisplayName: null,
        error: 'agent exited early'
      })
    )
    acknowledgement.resolve({ ...context.run, ...terminal, status: 'dispatched' })
    await pending
  })

  it('starts terminal observation even when the dispatched write fails after launch', async () => {
    const context = fixture(terminal)
    const failure = new Error('disk full')
    context.runs.updateRun.mockRejectedValueOnce(failure)
    await expect(runHeadlessAutomationDispatch(context)).rejects.toBe(failure)
    expect(context.watchRun).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        ...terminal,
        status: 'dispatched'
      })
    )
    expect(context.runs.updateRun).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        ...terminal,
        status: 'dispatched'
      })
    )
  })

  it('keeps receiving completion after the launched run fails to persist', async () => {
    const completion = Promise.withResolvers<{ status: 'completed' }>()
    const context = fixture({ ...terminal, completion: completion.promise })
    context.runs.updateRun.mockRejectedValueOnce(new Error('writer unavailable'))
    await expect(runHeadlessAutomationDispatch(context)).rejects.toThrow('writer unavailable')
    completion.resolve({ status: 'completed' })
    await vi.waitFor(() =>
      expect(context.markDispatchResult).toHaveBeenCalledWith(
        expect.objectContaining({ ...terminal, status: 'completed' })
      )
    )
    expect(context.runs.updateRun).toHaveBeenCalledOnce()
  })

  it('records an actual launch rejection as dispatch failure', async () => {
    const context = fixture(terminal)
    context.dispatcher.mockRejectedValueOnce(new Error('shell unavailable'))
    await runHeadlessAutomationDispatch(context)
    expect(context.runs.updateRun).toHaveBeenCalledExactlyOnceWith({
      runId: context.run.id,
      status: 'dispatch_failed',
      workspaceId: context.automation.workspaceId,
      error: 'shell unavailable'
    })
    expect(context.watchRun).not.toHaveBeenCalled()
  })

  it('keeps the scheduled occurrence pending if launch resources disappear', async () => {
    const context = fixture(terminal)
    context.dispatcher.mockRejectedValueOnce(new ScheduledLocalAutomationDeferredError())
    await runHeadlessAutomationDispatch(context)
    expect(context.runs.updateRun).toHaveBeenCalledExactlyOnceWith({
      runId: context.run.id,
      status: 'pending',
      workspaceId: context.automation.workspaceId,
      precheckResult: null,
      error: null
    })
    expect(context.watchRun).not.toHaveBeenCalled()
  })

  it('keeps the scheduled occurrence pending if its precheck stops for computer activity', async () => {
    const context = fixture(terminal)
    context.run.trigger = 'scheduled'
    context.automation.precheck = { command: 'check', timeoutSeconds: 5 }
    context.runPrecheck.mockRejectedValueOnce(new ScheduledLocalAutomationDeferredError())
    await runHeadlessAutomationDispatch(context)
    expect(context.runs.updateRun).toHaveBeenCalledExactlyOnceWith({
      runId: context.run.id,
      status: 'pending',
      workspaceId: context.automation.workspaceId,
      error: null
    })
    expect(context.dispatcher).not.toHaveBeenCalled()
  })

  it('defers a failed precheck result if the computer became active at completion', async () => {
    const context = fixture(terminal)
    context.run.trigger = 'scheduled'
    context.automation.precheck = { command: 'check', timeoutSeconds: 5 }
    context.runPrecheck.mockResolvedValueOnce({
      command: 'check',
      exitCode: 1,
      timedOut: false,
      durationMs: 5,
      stdout: '',
      stderr: '',
      stdoutTruncated: false,
      stderrTruncated: false,
      error: null,
      startedAt: 0,
      completedAt: 5
    })
    await runHeadlessAutomationDispatch({ ...context, canLaunchScheduledLocal: () => false })
    expect(context.runs.updateRun).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        status: 'pending',
        precheckResult: expect.objectContaining({ exitCode: 1 })
      })
    )
    expect(context.dispatcher).not.toHaveBeenCalled()
  })

  it('stamps dispatch before the agent is prompted, so a turn ending inside the launch counts', async () => {
    vi.useFakeTimers({ now: 1_000 })
    const context = fixture(terminal)
    context.dispatcher.mockImplementationOnce(async () => {
      vi.setSystemTime(3_000)
      return terminal
    })
    await runHeadlessAutomationDispatch(context)
    vi.useRealTimers()

    expect(context.runs.updateRun).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'dispatched', dispatchedAt: 1_000 })
    )
    expect(context.watchRun).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'dispatched', dispatchedAt: 1_000 })
    )
  })
})

describe('a headless launch the runtime held for a stopped WSL distro (E9)', () => {
  it('records the coded, retryable skip, not the raw hold code', async () => {
    const ctx = fixture(terminal)
    ctx.dispatcher.mockRejectedValueOnce(new Error('terminal_held_wsl_distro_stopped:Ubuntu'))

    await runHeadlessAutomationDispatch(ctx)

    expect(ctx.runs.updateRun).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'skipped_unavailable',
        errorCode: 'wslDistroStopped',
        errorParams: { distro: 'Ubuntu' }
      })
    )
  })

  it('still fails any other launch error with its own message', async () => {
    const ctx = fixture(terminal)
    ctx.dispatcher.mockRejectedValueOnce(new Error('spawn exploded'))

    await runHeadlessAutomationDispatch(ctx)

    expect(ctx.runs.updateRun).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'dispatch_failed', error: 'spawn exploded' })
    )
  })
})
