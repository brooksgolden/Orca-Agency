import { describe, expect, it, vi } from 'vitest'
import { buildProfileStateCutoverFixture } from '../persistence/profile-state-cutover-fixture'
import type { Automation } from '../../shared/automations/automation-definition'
import type {
  AutomationPrecheckResult,
  AutomationRun
} from '../../shared/automations/history/automation-run'
import { requestAutomationDispatch } from './dispatch/automation-dispatch-request'

const fencedAutomation = vi.hoisted(() => ({ active: false }))

vi.mock('./ownership/orcad-fenced-automation', () => ({
  isOrcadFencedAutomation: () => fencedAutomation.active,
  ORCAD_FENCED_AUTOMATION: 'This automation is fenced.'
}))

const passingResult = (): AutomationPrecheckResult => ({
  command: 'maintenance-worker --orca-precheck',
  exitCode: 0,
  timedOut: false,
  durationMs: 10,
  stdout: 'complete',
  stderr: '',
  stdoutTruncated: false,
  stderrTruncated: false,
  error: null,
  startedAt: 1,
  completedAt: 11
})

async function dispatchScriptOnly(args: {
  trigger: 'manual' | 'scheduled'
  result: AutomationPrecheckResult | null
  removeAutomation?: boolean
  changeAutomation?: boolean
  shutdownAfterPrecheck?: boolean
  fenceAfterPrecheck?: boolean
  command?: string
}) {
  fencedAutomation.active = false
  let serviceActive = true
  const state = buildProfileStateCutoverFixture('/fixture')
  let automation: Automation | null = {
    ...state.automations[0]!,
    surface: 'terminal',
    precheck: {
      command: args.command ?? 'maintenance-worker --orca-precheck',
      timeoutSeconds: 120,
      only: true
    }
  }
  let run: AutomationRun = {
    ...state.automationRuns[0]!,
    automationId: automation.id,
    trigger: args.trigger,
    status: 'pending'
  }
  const updateRun = vi.fn(async (patch: Partial<AutomationRun>) => {
    run = { ...run, ...patch }
    return run
  })
  const store = {
    listAutomationRuns: () => [run],
    listAutomations: () => (automation ? [automation] : []),
    flushPendingOrThrowAsync: vi.fn(async () => {})
  }
  const renderer = { isDestroyed: () => false, send: vi.fn() }
  const agentDispatch = vi.fn(async () => ({
    workspaceId: 'unexpected',
    terminalSessionId: 'unexpected'
  }))
  const runPrecheck = vi.fn(async () => {
    if (args.shutdownAfterPrecheck) {
      serviceActive = false
    }
    if (args.fenceAfterPrecheck) {
      fencedAutomation.active = true
    }
    if (args.removeAutomation) {
      automation = null
    }
    if (args.changeAutomation && automation) {
      automation = { ...automation, enabled: false }
    }
    return args.result
  })
  const target = { ok: true as const, cwd: state.repos[0]!.path, repo: state.repos[0]! }
  let result: AutomationRun | undefined
  let dispatchError: unknown
  try {
    result = await requestAutomationDispatch(
      {
        // SAFETY: the dispatch uses only these test-store methods.
        store: store as never,
        // SAFETY: the dispatch only invokes updateRun in this test.
        runs: { updateRun } as never,
        isActive: () => serviceActive,
        launcher: () => agentDispatch,
        botDispatcher: null,
        chatDispatcher: agentDispatch,
        resolveTarget: () => target,
        runPrecheck,
        markDispatchResult: vi.fn(async () => run),
        watchRun: vi.fn()
      },
      automation,
      run,
      target
    )
  } catch (error) {
    dispatchError = error
  }
  return {
    result: result ?? run,
    dispatchError,
    run,
    runPrecheck,
    renderer,
    agentDispatch,
    automation,
    updateRun
  }
}

describe('script-only automation dispatch', () => {
  it.each(['manual', 'scheduled'] as const)(
    'completes a passing %s command without renderer or agent dispatch',
    async (trigger) => {
      const actual = await dispatchScriptOnly({ trigger, result: passingResult() })

      expect(actual.result.status).toBe('completed')
      expect(actual.result.precheckResult).toEqual(passingResult())
      expect(actual.runPrecheck).toHaveBeenCalledOnce()
      expect(actual.renderer.send).not.toHaveBeenCalled()
      expect(actual.agentDispatch).not.toHaveBeenCalled()
    }
  )

  it.each([
    ['nonzero', { ...passingResult(), exitCode: 2 }],
    ['null exit', { ...passingResult(), exitCode: null }],
    ['timeout', { ...passingResult(), timedOut: true, exitCode: null }]
  ] as const)('records %s without dispatch', async (_label, result) => {
    const actual = await dispatchScriptOnly({ trigger: 'scheduled', result })
    expect(actual.result.status).toBe('skipped_precheck')
    expect(actual.result.precheckResult).toEqual(result)
    expect(actual.renderer.send).not.toHaveBeenCalled()
    expect(actual.agentDispatch).not.toHaveBeenCalled()
  })

  it.each([
    ['shutdown', { shutdownAfterPrecheck: true }, /Orca stopped/],
    ['source fence', { fenceAfterPrecheck: true }, /automation is fenced/i]
  ] as const)('cancels after %s without mutating or dispatching', async (_label, change, error) => {
    const actual = await dispatchScriptOnly({
      trigger: 'scheduled',
      result: passingResult(),
      ...change
    })
    expect(actual.dispatchError).toEqual(
      expect.objectContaining({ message: expect.stringMatching(error) })
    )
    // The only write is the durable dispatching claim; cancellation leaves it for recovery.
    expect(actual.updateRun).toHaveBeenCalledTimes(1)
    expect(actual.run.status).toBe('dispatching')
    expect(actual.renderer.send).not.toHaveBeenCalled()
    expect(actual.agentDispatch).not.toHaveBeenCalled()
    expect(fencedAutomation.active).toBe(
      'fenceAfterPrecheck' in change && change.fenceAfterPrecheck === true
    )
  })

  it('fails closed on a missing command or null precheck result', async () => {
    const missing = await dispatchScriptOnly({ trigger: 'manual', result: null, command: '   ' })
    expect(missing.result.status).toBe('skipped_precheck')
    expect(missing.runPrecheck).not.toHaveBeenCalled()

    const nullResult = await dispatchScriptOnly({ trigger: 'manual', result: null })
    expect(nullResult.result.status).toBe('skipped_precheck')
    expect(nullResult.result.precheckResult).toBeNull()
    expect(nullResult.renderer.send).not.toHaveBeenCalled()
  })

  it.each([
    ['removed', { removeAutomation: true }],
    ['edited', { changeAutomation: true }]
  ] as const)('keeps only mode on a %s during execution', async (_label, change) => {
    const actual = await dispatchScriptOnly({
      trigger: 'manual',
      result: passingResult(),
      ...change
    })
    if ('removeAutomation' in change && change.removeAutomation) {
      expect(actual.dispatchError).toEqual(
        expect.objectContaining({ message: expect.stringMatching(/removed/i) })
      )
      expect(actual.updateRun).toHaveBeenCalledTimes(1)
      expect(actual.run.status).toBe('dispatching')
    } else {
      expect(actual.result.status).toBe('skipped_unavailable')
      expect(actual.result.precheckResult).toEqual(passingResult())
    }
    expect(actual.renderer.send).not.toHaveBeenCalled()
    expect(actual.agentDispatch).not.toHaveBeenCalled()
  })
})
