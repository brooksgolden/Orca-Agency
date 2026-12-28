import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { rmSync, mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  closeTestStores,
  testState,
  createStore,
  readPersistedState,
  readDataFile,
  writeDataFile,
  makeRepo
} from '../persistence-test-harness'

vi.mock('../../ssh/config/ssh-config-parser', () => ({
  loadUserSshConfig: vi.fn(),
  sshConfigHostsToTargets: vi.fn()
}))
vi.mock('electron', () => ({
  app: { getPath: () => testState.dir },
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (value: string) => Buffer.from(`encrypted:${value}`, 'utf-8'),
    decryptString: (value: Buffer) => value.toString('utf-8').slice('encrypted:'.length)
  }
}))
vi.mock('../../telemetry/client', () => ({ track: vi.fn() }))
vi.mock('../../telemetry/cohort-classifier', () => ({
  getCohortAtEmit: vi.fn(() => ({ nth_repo_added: 2 }))
}))

describe('script-only automation persistence', () => {
  beforeEach(() => {
    testState.dir = mkdtempSync(join(tmpdir(), 'orca-script-only-'))
  })

  afterEach(async () => {
    await closeTestStores()
    rmSync(testState.dir, { recursive: true, force: true })
  })

  it('persists script-only mode, preserves it on edits, and rejects unsafe clearing', async () => {
    const store = await createStore()
    store.addRepo(makeRepo())
    const base = {
      prompt: 'Do not dispatch',
      agentId: 'codex' as const,
      projectId: 'r1',
      workspaceMode: 'new_per_run' as const,
      timezone: 'UTC',
      rrule: 'FREQ=DAILY;BYHOUR=9;BYMINUTE=0',
      dtstart: new Date('2026-05-13T00:00:00Z').getTime()
    }
    expect(() =>
      store.createAutomation({
        ...base,
        name: 'Invalid cleanup',
        precheck: { timeoutSeconds: 120, command: '   ', only: true }
      })
    ).toThrow(/requires a precheck command/)
    const automation = store.createAutomation({
      ...base,
      name: 'Model-free cleanup',
      precheck: { timeoutSeconds: 120, command: 'cleanup --precheck', only: true }
    })

    expect(automation.precheck).toMatchObject({ command: 'cleanup --precheck', only: true })
    expect(store.updateAutomation(automation.id, { name: 'Renamed cleanup' }).precheck?.only).toBe(
      true
    )
    const edited = store.updateAutomation(automation.id, {
      precheck: { timeoutSeconds: 120, command: 'cleanup --precheck --apply' }
    })
    expect(edited.precheck).toMatchObject({ command: 'cleanup --precheck --apply', only: true })
    expect(() => store.updateAutomation(automation.id, { precheck: null })).toThrow(
      /Disable script-only mode/
    )
    expect(store.updateAutomation(automation.id, { precheckOnly: false }).precheck?.only).toBe(
      false
    )
    store.flush()
    const persisted = readDataFile() as { automations: { precheck?: { only?: boolean } }[] }
    expect(persisted.automations[0]?.precheck?.only).toBe(false)
  })

  it('loads malformed persisted script-only data without crashing or enabling agent dispatch', async () => {
    const store = await createStore()
    store.addRepo(makeRepo())
    const base = {
      prompt: 'Do not dispatch',
      agentId: 'codex' as const,
      projectId: 'r1',
      workspaceMode: 'new_per_run' as const,
      timezone: 'UTC',
      rrule: 'FREQ=DAILY;BYHOUR=9;BYMINUTE=0',
      dtstart: new Date('2026-05-13T00:00:00Z').getTime()
    }
    store.createAutomation({
      ...base,
      name: 'Legacy cleanup',
      precheck: { timeoutSeconds: 120, command: 'cleanup' }
    })
    store.flush()
    const persisted = readPersistedState()
    persisted.automations[0]!.precheck = { timeoutSeconds: 120, command: '   ', only: true }
    writeDataFile(persisted)
    await closeTestStores()

    const reloaded = await createStore()
    expect(reloaded.listAutomations()[0]?.precheck).toMatchObject({ command: '', only: true })
  })
})
