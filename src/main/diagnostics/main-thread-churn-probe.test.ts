import { afterEach, describe, expect, it, vi } from 'vitest'

const { writeStartupDiagnosticLineMock } = vi.hoisted(() => ({
  writeStartupDiagnosticLineMock: vi.fn()
}))
vi.mock('../startup/diagnostics/startup-diagnostics', () => ({
  writeStartupDiagnosticLine: writeStartupDiagnosticLineMock
}))

import {
  MAIN_THREAD_DIAGNOSTICS_ENV,
  classifySubprocessCommand,
  drainSubprocessSpawnStats,
  isMainThreadDiagnosticsEnabled,
  recordSubprocessSpawn,
  setMainThreadDiagnosticLineWriter,
  setPersistentMainThreadDiagnosticsEnabled,
  writeMainThreadDiagnosticMarker,
  startMainThreadChurnProbe
} from './main-thread-churn-probe'

afterEach(() => {
  setPersistentMainThreadDiagnosticsEnabled(false)
  setMainThreadDiagnosticLineWriter()
  vi.unstubAllEnvs()
  drainSubprocessSpawnStats()
})

describe('classifySubprocessCommand', () => {
  it('uses the git subcommand, skipping global value flags', () => {
    expect(classifySubprocessCommand('git', ['-C', '/repo', 'status', '--porcelain=v2'])).toBe(
      'git status'
    )
    expect(
      classifySubprocessCommand('git', ['-c', 'core.quotepath=off', 'rev-list', '--count'])
    ).toBe('git rev-list')
    expect(classifySubprocessCommand('git', ['--git-dir=/repo/.git', 'log', '--oneline'])).toBe(
      'git log'
    )
  })

  it('normalizes absolute paths and .exe suffixes', () => {
    expect(classifySubprocessCommand('/usr/bin/git', ['status'])).toBe('git status')
    expect(classifySubprocessCommand('C:\\Program Files\\Git\\git.exe', ['fetch'])).toBe(
      'git fetch'
    )
    expect(classifySubprocessCommand('gh', ['api', 'rate_limit'])).toBe('gh api')
  })

  it.each([
    // Orca's own spawns use --exec; `--`/`-e` still arrive from foreign wsl.exe processes.
    ['--exec', '--exec'],
    ['-e', '-e'],
    ['--', '--']
  ])('unwraps wsl.exe-routed commands past %s', (_label, separator) => {
    expect(
      classifySubprocessCommand('wsl.exe', [
        '-d',
        'Ubuntu',
        separator,
        'git',
        'status',
        '--porcelain'
      ])
    ).toBe('git status')
  })

  it('reports bare wsl.exe with no guest command as wsl', () => {
    expect(classifySubprocessCommand('wsl.exe', ['-d', 'Ubuntu'])).toBe('wsl')
  })

  it('falls back to the binary name when no subcommand exists', () => {
    expect(classifySubprocessCommand('rg', ['--files'])).toBe('rg')
  })

  it('never treats positionals or git-flag values as subcommands for non-subcommand CLIs', () => {
    // rg's -C takes a number; it must not be consumed as a git-style flag
    // value, and "3"/"pattern" must not become fake subcommand buckets.
    expect(classifySubprocessCommand('rg', ['-C', '3', 'pattern'])).toBe('rg')
    expect(classifySubprocessCommand('node', ['script.js'])).toBe('node')
  })
})

describe('recordSubprocessSpawn', () => {
  it('enables a persistent main-process capture without exporting it to child environments', () => {
    vi.stubEnv(MAIN_THREAD_DIAGNOSTICS_ENV, '')
    setPersistentMainThreadDiagnosticsEnabled(true)
    expect(isMainThreadDiagnosticsEnabled()).toBe(true)
    expect(process.env[MAIN_THREAD_DIAGNOSTICS_ENV]).toBe('')
    setPersistentMainThreadDiagnosticsEnabled(false)
    expect(isMainThreadDiagnosticsEnabled()).toBe(false)
  })

  it('sends markers to the selected file sink when persistent capture is enabled', () => {
    vi.stubEnv(MAIN_THREAD_DIAGNOSTICS_ENV, '')
    setPersistentMainThreadDiagnosticsEnabled(true)
    const sink = vi.fn()
    setMainThreadDiagnosticLineWriter(sink)
    writeStartupDiagnosticLineMock.mockClear()

    writeMainThreadDiagnosticMarker('updater-check-attempt')

    expect(String(sink.mock.calls[0]?.[0])).toContain('updater-check-attempt')
    expect(writeStartupDiagnosticLineMock).not.toHaveBeenCalled()
  })

  it('enables only the explicitly launched process without changing the inherited environment', () => {
    vi.stubEnv(MAIN_THREAD_DIAGNOSTICS_ENV, '')
    const originalArgv = process.argv
    try {
      process.argv = [...originalArgv, '--orca-main-thread-diagnostics']
      expect(isMainThreadDiagnosticsEnabled()).toBe(true)
      expect(process.env[MAIN_THREAD_DIAGNOSTICS_ENV]).toBe('')
      process.argv = originalArgv
      expect(isMainThreadDiagnosticsEnabled()).toBe(false)
    } finally {
      process.argv = originalArgv
    }
  })

  it('is a no-op when the diagnostics env var is unset', () => {
    vi.stubEnv(MAIN_THREAD_DIAGNOSTICS_ENV, '')
    expect(isMainThreadDiagnosticsEnabled()).toBe(false)
    recordSubprocessSpawn('git', ['status'], 1)
    expect(drainSubprocessSpawnStats()).toEqual({})
  })

  it('aggregates count and block time per command, and drain resets', () => {
    vi.stubEnv(MAIN_THREAD_DIAGNOSTICS_ENV, '1')
    recordSubprocessSpawn('git', ['-C', '/repo', 'status'], 2)
    recordSubprocessSpawn('/usr/bin/git', ['status', '--porcelain=v2'], 4)
    recordSubprocessSpawn('git', ['rev-list', '--count'], 1.5)
    expect(drainSubprocessSpawnStats()).toEqual({
      'git status': { count: 2, blockMsTotal: 6, blockMsMax: 4 },
      'git rev-list': { count: 1, blockMsTotal: 1.5, blockMsMax: 1.5 }
    })
    expect(drainSubprocessSpawnStats()).toEqual({})
  })
})

describe('startMainThreadChurnProbe', () => {
  it('writes timestamped resource and spawn measurements to the selected sink', async () => {
    vi.stubEnv(MAIN_THREAD_DIAGNOSTICS_ENV, '1')
    const sink = vi.fn()
    writeStartupDiagnosticLineMock.mockClear()
    vi.useFakeTimers()
    try {
      startMainThreadChurnProbe({ writeLine: sink })
      recordSubprocessSpawn('icacls.exe', ['private/path', '/grant', 'private-account'], 40)
      await vi.advanceTimersByTimeAsync(5_100)
    } finally {
      vi.useRealTimers()
    }
    const line = String(sink.mock.calls.at(-1)?.[0] ?? '')
    expect(JSON.parse(line.replace('[main-thread] ', ''))).toMatchObject({
      at: expect.any(String),
      pid: process.pid,
      cpuMs: expect.any(Number),
      eventLoopMetricsAvailable: expect.any(Boolean),
      rssBytes: expect.any(Number),
      freePhysicalBytes: expect.any(Number),
      spawns: { icacls: { count: 1, blockMsTotal: 40, blockMsMax: 40 } }
    })
    const report = JSON.parse(line.replace('[main-thread] ', ''))
    expect(report).toHaveProperty('mainThreadCpuMs')
    expect(report.mainThreadCpuMs === null || typeof report.mainThreadCpuMs === 'number').toBe(true)
    if (report.eventLoopMetricsAvailable) {
      expect(report.eventLoopActiveMs).toEqual(expect.any(Number))
      expect(report.eventLoopIdleMs).toEqual(expect.any(Number))
      expect(report.eventLoopUtilization).toEqual(expect.any(Number))
    } else {
      expect(report.eventLoopActiveMs).toBeNull()
      expect(report.eventLoopIdleMs).toBeNull()
      expect(report.eventLoopUtilization).toBeNull()
    }
    expect(line).not.toContain('private')
    expect(writeStartupDiagnosticLineMock).not.toHaveBeenCalled()
  })

  // Counters nothing reads are counters nobody can act on: the probe report is what makes
  // "the diff cache never hit" visible outside a test run.
  it('folds caller-contributed counters into the report line', async () => {
    vi.stubEnv(MAIN_THREAD_DIAGNOSTICS_ENV, '1')
    writeStartupDiagnosticLineMock.mockClear()
    vi.useFakeTimers()
    try {
      startMainThreadChurnProbe({ extraStats: () => ({ diffCache: { hits: 3, misses: 1 } }) })
      await vi.advanceTimersByTimeAsync(5_100)
    } finally {
      vi.useRealTimers()
    }

    const line = String(writeStartupDiagnosticLineMock.mock.calls.at(-1)?.[0] ?? '')
    expect(JSON.parse(line.replace('[main-thread] ', ''))).toMatchObject({
      diffCache: { hits: 3, misses: 1 }
    })
  })
})
