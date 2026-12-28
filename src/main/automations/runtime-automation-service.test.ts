import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AutomationServiceOptions } from './automation-service-options'
import { buildProfileStateCutoverFixture } from '../persistence/profile-state-cutover-fixture'
import { createAutomationLaunchGate } from './launch/automation-launch-gate'
import { createRuntimeAutomationService } from './runtime-automation-service'

const mocks = vi.hoisted(() => ({
  options: {} as AutomationServiceOptions,
  launch: vi.fn(),
  lower: vi.fn(),
  schedule: vi.fn()
}))
vi.mock('./automation-service', () => ({
  AutomationService: class {
    wakeGate = { settled: () => true }
    start() {}
    stop() {}
    constructor(_store: unknown, options: AutomationServiceOptions) {
      mocks.options = options
    }
  }
}))
vi.mock('./bot-automation-service-wiring', () => ({
  botAutomationServiceOptions: () => ({}),
  bindBotAutomations: () => {}
}))
vi.mock('./agent-spawn-provenance', () => ({
  bindAgentSpawnProvenance: () => {},
  recordAgentSpawnedProviderSessions: () => {}
}))
vi.mock('./chat-ownership', () => ({
  recordAutomationChatOwnership: () => {},
  recordAutomationProviderSessionOwnership: () => {}
}))
vi.mock('./launch/automation-terminal-launch', () => ({
  launchAutomationTerminalAgent: mocks.launch
}))
vi.mock('./launch/automation-run-setup-skip', () => ({
  automationRunSetupSkip: async () => ({})
}))
vi.mock('./local-automation-process-priority', () => ({
  lowerLocalAutomationProcessPriority: mocks.lower,
  scheduleLocalAutomationPriorityFollowups: mocks.schedule
}))

const state = buildProfileStateCutoverFixture('/fixture')
const automation = { ...state.automations[0]!, executionTargetType: 'local' as const }
const run = {
  ...state.automationRuns[0]!,
  automationId: automation.id,
  status: 'dispatched' as const
}

function harness() {
  let currentPty = 'pty-1'
  let active = true
  let windowReady = true
  const precheckMayContinue = () => true
  createRuntimeAutomationService({
    store: {
      listAutomationRuns: () => (active ? [run] : [{ ...run, status: 'completed' }]),
      listAutomations: () => [automation]
    } as never,
    runtime: {
      setAutomationService: vi.fn(),
      canOpenRunTerminals: () => windowReady,
      getTerminalPtyIdForHandle: () => currentPty
    } as never,
    allowRemoteHostScheduling: false,
    localSchedulePrecheckMayContinue: precheckMayContinue
  })
  return {
    precheckMayContinue,
    changePty: () => {
      currentPty = 'pty-2'
    },
    completeRun: () => {
      active = false
    },
    closeWindow: () => {
      windowReady = false
    },
    launch: () =>
      mocks.options.terminalLauncher!.launch({
        automation,
        run,
        target: { ok: true, cwd: state.repos[0]!.path, repo: state.repos[0]! },
        gate: createAutomationLaunchGate(() => true)
      })
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.launch.mockResolvedValue({
    workspaceId: 'wt-1',
    terminalSessionId: 'tab-1',
    terminalPaneKey: 'pane-1',
    terminalPtyId: 'pty-1',
    terminalHandle: 'term-1'
  })
})

describe('desktop automation dispatch authority', () => {
  it('retains local scheduling and confines server schedules to their owner', () => {
    const h = harness()
    expect(mocks.options.allowRemoteHostScheduling).toBe(false)
    expect(mocks.options.precheckMayContinue).toBe(h.precheckMayContinue)
    expect(mocks.options.terminalLauncher?.available()).toBe(true)
    h.closeWindow()
    expect(mocks.options.terminalLauncher?.available()).toBe(false)
  })

  it('limits priority followups to the exact active run and PTY', async () => {
    const h = harness()
    await h.launch()
    expect(mocks.schedule).toHaveBeenCalledTimes(1)
    const owns = mocks.schedule.mock.calls[0]![1]
    expect(owns()).toBe(true)
    h.changePty()
    expect(owns()).toBe(false)
    const next = harness()
    await next.launch()
    const nextOwns = mocks.schedule.mock.calls[1]![1]
    expect(nextOwns()).toBe(true)
    next.completeRun()
    expect(nextOwns()).toBe(false)
  })
})
