import {
  closeTestStores,
  createSqliteTestStore,
  readPersistedStateJson,
  writePersistedStateJson,
  createStore as createFreshStore,
  testState
} from '../persistence/persistence-test-harness'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import type { Repo } from '../../shared/repository/repo-types'
import { AutomationService } from './automation-service'
import { runAutomationLaunch } from './dispatch/automation-launch-runner'
import { createAutomationRunWriter } from './run-history/run-writer'
import { installFakeAppEnvironment } from '../../../config/scripts/test-runtime/environment/vitest-host-ports-setup'
import type * as PrecheckRunner from './dispatch/precheck-runner'

const runAutomationPrecheckMock = vi.hoisted(() => vi.fn())
let hasCreatedStoreInCase = false

vi.mock('electron', () => ({
  app: {
    getPath: () => testState.dir
  },
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (plaintext: string) => Buffer.from(`encrypted:${plaintext}`, 'utf-8'),
    decryptString: (ciphertext: Buffer) => ciphertext.toString('utf-8').slice('encrypted:'.length)
  }
}))

vi.mock('./dispatch/precheck-runner', async (importOriginal) => ({
  ...(await importOriginal<typeof PrecheckRunner>()),
  runAutomationPrecheck: runAutomationPrecheckMock
}))

async function createStore() {
  if (!hasCreatedStoreInCase) {
    hasCreatedStoreInCase = true
    return createFreshStore()
  }
  vi.resetModules()
  installFakeAppEnvironment({ getPath: () => testState.dir })
  const { Store } = await import('../persistence/loading-store/store')
  const { initDataPath } = await import('../persistence/loading-store/user-data-path')
  initDataPath()
  return createSqliteTestStore(Store, { dataFile: join(testState.dir, 'orca-data.json') })
}

const makeRepo = (overrides: Partial<Repo> = {}): Repo => ({
  id: 'r1',
  path: '/repo',
  displayName: 'test',
  badgeColor: '#fff',
  addedAt: 1,
  ...overrides
})

/** Inject persisted drift that normal creation would resolve. */
function mutateDataFile(
  mutate: (state: {
    automations: Record<string, unknown>[]
    automationRuns: Record<string, unknown>[]
  }) => void
): void {
  const file = join(testState.dir, 'orca-data.json')
  const state = JSON.parse(readPersistedStateJson(file))
  mutate(state)
  writePersistedStateJson(file, JSON.stringify(state))
}

describe('AutomationService prechecks', () => {
  beforeEach(() => {
    hasCreatedStoreInCase = false
    testState.dir = mkdtempSync(join(tmpdir(), 'orca-automations-test-'))
    runAutomationPrecheckMock.mockReset()
    vi.useFakeTimers()
  })

  afterEach(async () => {
    await closeTestStores()
    vi.useRealTimers()
    rmSync(testState.dir, { recursive: true, force: true })
  })

  it('runs scheduled prechecks in the target repo before dispatch', async () => {
    vi.setSystemTime(new Date('2026-05-13T08:00:00Z'))
    const store = await createStore()
    store.addRepo(makeRepo({ path: '/repo/path' }))
    const automation = store.createAutomation({
      name: 'Conditional check',
      prompt: 'Check the repo',
      precheck: {
        command: 'test -f ready',
        timeoutSeconds: 30
      },
      agentId: 'claude',
      projectId: 'r1',
      workspaceMode: 'new_per_run',
      timezone: 'UTC',
      rrule: 'FREQ=DAILY;BYHOUR=9;BYMINUTE=0',
      dtstart: new Date('2026-05-14T00:00:00Z').getTime()
    })
    const run = store.createAutomationRun(automation, Date.now(), 'scheduled')
    const precheckResult = {
      command: 'test -f ready',
      exitCode: 0,
      timedOut: false,
      durationMs: 5,
      stdout: '',
      stderr: '',
      stdoutTruncated: false,
      stderrTruncated: false,
      error: null,
      startedAt: Date.now(),
      completedAt: Date.now()
    }
    runAutomationPrecheckMock.mockResolvedValue(precheckResult)
    const precheckMayContinue = () => true
    const service = new AutomationService(store, {
      tickMs: 60_000,
      localScheduleReady: () => false,
      precheckMayContinue
    })

    const result = await service.runPrecheck(automation.id, run.id)

    expect(result).toEqual(precheckResult)
    expect(runAutomationPrecheckMock).toHaveBeenCalledWith({
      shouldContinue: precheckMayContinue,
      precheck: {
        command: 'test -f ready',
        timeoutSeconds: 30
      },
      target: {
        type: 'local',
        cwd: '/repo/path'
      }
    })
  })

  it('does not run scheduled prechecks when the selected host setup is stale', async () => {
    vi.setSystemTime(new Date('2026-05-13T08:00:00Z'))
    const store = await createStore()
    store.addRepo(makeRepo({ path: '/repo/current' }))
    const setup = store.getProjectHostSetups()[0]!
    const automation = store.createAutomation({
      name: 'Conditional check',
      prompt: 'Check the repo',
      precheck: {
        command: 'test -f ready',
        timeoutSeconds: 30
      },
      agentId: 'claude',
      projectId: 'r1',
      workspaceMode: 'new_per_run',
      timezone: 'UTC',
      rrule: 'FREQ=DAILY;BYHOUR=9;BYMINUTE=0',
      dtstart: new Date('2026-05-14T00:00:00Z').getTime()
    })
    const run = store.createAutomationRun(automation, Date.now(), 'scheduled')
    const staleRunContext = {
      kind: 'workspace-run',
      projectId: setup.projectId,
      hostId: setup.hostId,
      projectHostSetupId: setup.id,
      repoId: setup.repoId,
      path: '/repo/old'
    }
    mutateDataFile((state) => {
      state.automations[0].runContext = staleRunContext
      state.automationRuns[0].runContext = staleRunContext
    })
    const reloaded = await createStore()
    const service = new AutomationService(reloaded, { tickMs: 60_000 })

    const result = await service.runPrecheck(automation.id, run.id)

    expect(result).toMatchObject({
      command: 'test -f ready',
      exitCode: null,
      error: 'Project path for the selected automation host has changed.'
    })
    expect(runAutomationPrecheckMock).not.toHaveBeenCalled()
  })

  it('does not run prechecks for manual dispatches', async () => {
    vi.setSystemTime(new Date('2026-05-13T08:00:00Z'))
    const store = await createStore()
    store.addRepo(makeRepo())
    const automation = store.createAutomation({
      name: 'Manual check',
      prompt: 'Check the repo',
      precheck: {
        command: 'test -f ready',
        timeoutSeconds: 30
      },
      agentId: 'claude',
      projectId: 'r1',
      workspaceMode: 'new_per_run',
      timezone: 'UTC',
      rrule: 'FREQ=DAILY;BYHOUR=9;BYMINUTE=0',
      dtstart: new Date('2026-05-14T00:00:00Z').getTime()
    })
    const run = store.createAutomationRun(automation, Date.now(), 'manual')
    const service = new AutomationService(store, { tickMs: 60_000 })

    await expect(service.runPrecheck(automation.id, run.id)).resolves.toBeNull()
    expect(runAutomationPrecheckMock).not.toHaveBeenCalled()
  })

  it('honors scheduled prechecks before headless dispatch', async () => {
    vi.setSystemTime(new Date('2026-05-12T08:59:00Z'))
    const store = await createStore()
    store.addRepo(makeRepo())
    const automation = store.createAutomation({
      name: 'Conditional remote check',
      prompt: 'Check the repo',
      precheck: {
        command: 'test -f ready',
        timeoutSeconds: 30
      },
      agentId: 'claude',
      projectId: 'r1',
      workspaceMode: 'new_per_run',
      timezone: 'UTC',
      rrule: 'FREQ=DAILY;BYHOUR=9;BYMINUTE=0',
      dtstart: new Date('2026-05-12T00:00:00Z').getTime()
    })
    runAutomationPrecheckMock.mockResolvedValue({
      command: 'test -f ready',
      exitCode: 1,
      timedOut: false,
      durationMs: 5,
      stdout: '',
      stderr: 'missing',
      stdoutTruncated: false,
      stderrTruncated: false,
      error: null,
      startedAt: Date.now(),
      completedAt: Date.now()
    })
    const headlessDispatcher = vi.fn()
    const service = new AutomationService(store, {
      tickMs: 60_000,
      allowRemoteHostScheduling: true,
      terminalLauncher: { launch: headlessDispatcher, available: () => true }
    })
    const run = store.createAutomationRun(automation, Date.now(), 'scheduled')

    await runAutomationLaunch({
      automation,
      run,
      target: { ok: true, cwd: '/repo', repo: store.getRepo('r1')! },
      dispatcher: headlessDispatcher,
      isDispatching: () => true,
      transition: (result) => ({
        applied: true,
        run: createAutomationRunWriter(store, null).updateRun({ runId: run.id, ...result })
      }),
      runPrecheck: () => service.runPrecheck(automation.id, run.id),
      markDispatchResult: (result) => service.markDispatchResult(result),
      watchRun: () => {}
    })

    expect(headlessDispatcher).not.toHaveBeenCalled()
    expect(store.listAutomationRuns(automation.id)[0]).toMatchObject({
      status: 'skipped_precheck',
      error: 'Precheck exited with code 1.'
    })
  })

  it('keeps a scheduled local run pending when the laptop becomes busy during its precheck', async () => {
    vi.setSystemTime(new Date('2026-05-12T08:59:00Z'))
    const store = await createStore()
    store.addRepo(makeRepo())
    // Why: the start offset is random per automation, so a fixed clock could land before it.
    vi.spyOn(store, 'getAutomationScheduleSpreadMs').mockReturnValue(0)
    const automation = store.createAutomation({
      name: 'Quiet laptop check',
      prompt: 'Check the repo',
      precheck: { command: 'test -f ready', timeoutSeconds: 30 },
      agentId: 'codex',
      projectId: 'r1',
      workspaceMode: 'new_per_run',
      timezone: 'UTC',
      rrule: 'FREQ=DAILY;BYHOUR=9;BYMINUTE=0',
      dtstart: new Date('2026-05-12T00:00:00Z').getTime()
    })
    const dueAt = automation.nextRunAt
    let ready = true
    const precheckResult = {
      command: 'test -f ready',
      exitCode: 0,
      timedOut: false,
      durationMs: 5,
      stdout: '',
      stderr: '',
      stdoutTruncated: false,
      stderrTruncated: false,
      error: null,
      startedAt: Date.now(),
      completedAt: Date.now()
    }
    runAutomationPrecheckMock.mockImplementationOnce(async () => {
      ready = false
      return precheckResult
    })
    runAutomationPrecheckMock.mockResolvedValue(precheckResult)
    const headlessDispatcher = vi.fn().mockResolvedValue({
      workspaceId: 'wt1',
      terminalSessionId: 'tab1',
      terminalPaneKey: 'pane1',
      terminalPtyId: 'pty1'
    })
    const service = new AutomationService(store, {
      tickMs: 60_000,
      localScheduleReady: () => ready,
      terminalLauncher: { launch: headlessDispatcher, available: () => true }
    })
    try {
      vi.setSystemTime(dueAt + 60_000)
      service.start()
      await vi.waitFor(() =>
        expect(store.listAutomationRuns(automation.id)[0]).toMatchObject({
          status: 'pending',
          precheckResult: { exitCode: 0 }
        })
      )
      expect(runAutomationPrecheckMock).toHaveBeenCalledTimes(1)
      expect(headlessDispatcher).not.toHaveBeenCalled()
      const waiting = store.listAutomationRuns(automation.id)[0]!
      expect(store.listAutomations().find((item) => item.id === automation.id)?.nextRunAt).toBe(
        dueAt
      )

      ready = true
      await vi.advanceTimersByTimeAsync(60_000)
      await vi.waitFor(() => expect(headlessDispatcher).toHaveBeenCalledTimes(1))
      expect(runAutomationPrecheckMock).toHaveBeenCalledTimes(2)
      expect(store.listAutomationRuns(automation.id)).toHaveLength(1)
      expect(store.listAutomationRuns(automation.id)[0]).toMatchObject({
        id: waiting.id,
        status: 'dispatched'
      })
    } finally {
      service.stop()
    }
  })

  it('holds a Run Now behind a scheduled headless run that is still in its precheck', async () => {
    vi.setSystemTime(new Date('2026-05-12T08:59:00Z'))
    const store = await createStore()
    store.addRepo(makeRepo())
    // Why: the start offset is random per automation, so a fixed clock could land before it.
    vi.spyOn(store, 'getAutomationScheduleSpreadMs').mockReturnValue(0)
    const automation = store.createAutomation({
      name: 'Reused session',
      prompt: 'Check the repo',
      precheck: { command: 'test -f ready', timeoutSeconds: 30 },
      agentId: 'claude',
      projectId: 'r1',
      workspaceMode: 'new_per_run',
      timezone: 'UTC',
      rrule: 'FREQ=DAILY;BYHOUR=9;BYMINUTE=0',
      dtstart: new Date('2026-05-12T00:00:00Z').getTime()
    })
    let passPrecheck = (): void => {}
    runAutomationPrecheckMock.mockImplementation(
      () =>
        new Promise((resolve) => {
          passPrecheck = () =>
            resolve({
              command: 'test -f ready',
              exitCode: 0,
              timedOut: false,
              durationMs: 5,
              stdout: '',
              stderr: '',
              stdoutTruncated: false,
              stderrTruncated: false,
              error: null,
              startedAt: Date.now(),
              completedAt: Date.now()
            })
        })
    )
    const dispatched: string[] = []
    const service = new AutomationService(store, {
      tickMs: 60_000,
      allowRemoteHostScheduling: true,
      terminalLauncher: {
        available: () => true,
        launch: async ({ run }) => {
          dispatched.push(run.trigger)
          return { workspaceId: 'wt-1', terminalSessionId: null }
        }
      }
    })
    vi.setSystemTime(automation.nextRunAt + 30_000)
    service.start()
    await vi.advanceTimersByTimeAsync(100)
    expect(runAutomationPrecheckMock).toHaveBeenCalledTimes(1)

    const manual = service.runNow(automation.id)
    await vi.advanceTimersByTimeAsync(0)
    expect(dispatched).toEqual([])

    passPrecheck()
    await manual
    await vi.waitFor(() => expect(dispatched).toEqual(['scheduled', 'manual']))
    service.stop()
  })

  it('runs scheduled script-only commands through generic AI readiness blocks', async () => {
    vi.setSystemTime(new Date('2026-05-12T08:00:00Z'))
    const store = await createStore()
    store.addRepo(makeRepo())
    const automation = store.createAutomation({
      name: 'Model-free cleanup',
      prompt: 'Unused in script-only mode',
      precheck: { command: 'maintenance-worker --orca-precheck', timeoutSeconds: 120, only: true },
      agentId: 'codex',
      projectId: 'r1',
      workspaceMode: 'new_per_run',
      timezone: 'UTC',
      rrule: 'FREQ=DAILY;BYHOUR=9;BYMINUTE=0',
      dtstart: new Date('2026-05-12T00:00:00Z').getTime()
    })
    const waitingOnlyRun = store.createAutomationRun(automation, automation.nextRunAt, 'scheduled')
    const other = store.createAutomation({
      name: 'Active agent',
      prompt: 'Existing work',
      agentId: 'codex',
      projectId: 'r1',
      workspaceMode: 'new_per_run',
      timezone: 'UTC',
      rrule: 'FREQ=DAILY;BYHOUR=10;BYMINUTE=0',
      dtstart: new Date('2026-05-12T00:00:00Z').getTime()
    })
    const active = store.createAutomationRun(other, Date.now(), 'manual')
    store.updateAutomationRun({ runId: active.id, status: 'dispatched' })
    const result = {
      command: 'maintenance-worker --orca-precheck',
      exitCode: 0,
      timedOut: false,
      durationMs: 5,
      stdout: 'complete',
      stderr: '',
      stdoutTruncated: false,
      stderrTruncated: false,
      error: null,
      startedAt: Date.now(),
      completedAt: Date.now()
    }
    runAutomationPrecheckMock.mockResolvedValue(result)
    const localScheduleReady = vi.fn(() => false)
    const precheckMayContinue = vi.fn(() => false)
    const dispatcher = vi.fn()
    const service = new AutomationService(store, {
      tickMs: 60_000,
      localScheduleReady,
      precheckMayContinue,
      terminalLauncher: { launch: dispatcher, available: () => true }
    })
    try {
      vi.setSystemTime(automation.nextRunAt + 1_000)
      service.start()
      await vi.waitFor(() =>
        expect(
          store.listAutomationRuns(automation.id).find((run) => run.id === waitingOnlyRun.id)
        ).toMatchObject({
          status: 'completed',
          precheckResult: { exitCode: 0 }
        })
      )
      expect(localScheduleReady).not.toHaveBeenCalled()
      expect(precheckMayContinue).not.toHaveBeenCalled()
      expect(runAutomationPrecheckMock).toHaveBeenCalledWith({
        precheck: automation.precheck,
        target: { type: 'local', cwd: '/repo' },
        shouldContinue: undefined
      })
      expect(dispatcher).not.toHaveBeenCalled()
    } finally {
      service.stop()
    }
  })
})
