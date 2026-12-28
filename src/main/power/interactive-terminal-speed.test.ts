import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const windows = vi.hoisted(
  (): {
    isDestroyed: () => boolean
    isVisible: () => boolean
    isMinimized: () => boolean
    webContents: { isDestroyed: () => boolean; getOSProcessId: () => number }
  }[] => []
)

vi.mock('electron', () => ({
  app: { getAppMetrics: () => [{ type: 'GPU', pid: 500 }], on: vi.fn(), off: vi.fn() },
  BrowserWindow: { getAllWindows: () => windows }
}))

import {
  startInteractiveTerminalSpeed,
  type InteractiveTerminalSpeedDeps
} from './interactive-terminal-speed'

type Row = { pid: number; ppid: number; name: string; creationTimeMs: number }
type Mutation = { before: unknown; after: unknown }

// A pty shell (pid 30) running an agent (pid 31); creation times are the pid-reuse guard.
const SHELL = { pid: 30, createdAtMs: 130 }
const AGENT_ROW: Row = { pid: 31, ppid: 30, name: 'claude.exe', creationTimeMs: 140 }
const SHELL_ROW: Row = { pid: 30, ppid: 1, name: 'powershell.exe', creationTimeMs: 130 }

function setup(overrides: Partial<InteractiveTerminalSpeedDeps> = {}) {
  let ptys: { ptyId: string; pid: number | null }[] = [{ ptyId: 'p30', pid: SHELL.pid }]
  let rows: Row[] = [SHELL_ROW, AGENT_ROW]
  const creation = new Map<number, number>([
    [30, 130],
    [31, 140]
  ])
  const setProcessFullSpeed = vi.fn(
    (_pid: number, _creationTimeMs: number, _enabled: boolean): boolean => true
  )
  let ptyListener: ((entry: { ptyId: string; pid: number | null }) => void) | null = null
  let hookListener: ((mutation: Mutation) => void) | null = null
  let focusListener: (() => void) | null = null
  const unsubscribePtys = vi.fn()
  const unsubscribeHooks = vi.fn()
  const unsubscribeFocus = vi.fn()
  const priorities = new Map<number, number>()
  const readTable = vi.fn(async () => rows)
  const deps: InteractiveTerminalSpeedDeps = {
    platform: 'win32',
    logger: { warn: vi.fn() },
    loadAddon: () => ({ setProcessFullSpeed }),
    isStartTimeAvailable: () => true,
    listPtys: () => ptys,
    getPtyStartTime: (_ptyId, pid) => creation.get(pid) ?? null,
    readTable,
    readCreationTime: () => null,
    getPriority: (pid) => priorities.get(pid) ?? 0,
    ownProcessPids: () => [],
    subscribeWindowFocus: (listener) => {
      focusListener = listener
      return unsubscribeFocus
    },
    hostExecutableName: 'Orca.exe',
    subscribePtyRegistrations: (listener) => {
      ptyListener = listener
      return unsubscribePtys
    },
    subscribeStatusRowMutations: (listener) => {
      hookListener = listener
      return unsubscribeHooks
    },
    steadyIntervalMs: 30_000,
    ...overrides
  }
  return {
    deps,
    setProcessFullSpeed,
    unsubscribePtys,
    unsubscribeHooks,
    unsubscribeFocus,
    priorities,
    setPtys: (next: typeof ptys) => {
      ptys = next
    },
    setRows: (next: Row[]) => {
      rows = next
    },
    registerPty: (entry: { ptyId: string; pid: number | null }) => ptyListener?.(entry),
    focusWindow: () => focusListener?.(),
    emitHook: (mutation: Mutation) => hookListener?.(mutation),
    readTable,
    creation
  }
}

// Lets the async scan's awaited table read settle before assertions.
async function flush(ms = 0): Promise<void> {
  await vi.advanceTimersByTimeAsync(ms)
}

describe('startInteractiveTerminalSpeed', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
    windows.length = 0
  })

  it('does nothing off Windows', async () => {
    const env = setup({ platform: 'linux' })
    const stop = startInteractiveTerminalSpeed(env.deps)
    await flush(60_000)
    expect(env.readTable).not.toHaveBeenCalled()
    expect(env.setProcessFullSpeed).not.toHaveBeenCalled()
    expect(() => stop()).not.toThrow()
  })

  it('warns once and does nothing when the addon is missing or lacks the export', async () => {
    const missing = setup({
      loadAddon: () => {
        throw new Error('Cannot find module')
      }
    })
    startInteractiveTerminalSpeed(missing.deps)
    expect(missing.deps.logger.warn).toHaveBeenCalledTimes(1)
    await flush(60_000)
    expect(missing.readTable).not.toHaveBeenCalled()

    const stale = setup({ loadAddon: () => ({}) })
    startInteractiveTerminalSpeed(stale.deps)
    expect(stale.deps.logger.warn).toHaveBeenCalledTimes(1)
    await flush(60_000)
    expect(stale.readTable).not.toHaveBeenCalled()
  })

  it('skips the table read while no pty is registered', async () => {
    const env = setup()
    env.setPtys([])
    startInteractiveTerminalSpeed(env.deps)
    await flush(60_000)
    expect(env.readTable).not.toHaveBeenCalled()
  })

  it('applies each fast process once across steady scans', async () => {
    const env = setup()
    startInteractiveTerminalSpeed(env.deps)
    await flush()
    expect(env.setProcessFullSpeed).toHaveBeenCalledWith(30, 130, true)
    expect(env.setProcessFullSpeed).toHaveBeenCalledWith(31, 140, true)
    expect(env.setProcessFullSpeed).toHaveBeenCalledTimes(2)
    await flush(60_000)
    expect(env.readTable.mock.calls.length).toBeGreaterThan(1)
    expect(env.setProcessFullSpeed).toHaveBeenCalledTimes(2)
  })

  it('coalesces a burst of 20 registrations into 3 scans and applies the roots at once', async () => {
    const env = setup()
    const ptyList: { ptyId: string; pid: number | null }[] = []
    env.setPtys(ptyList)
    startInteractiveTerminalSpeed(env.deps)
    await flush()
    const extraRows: Row[] = []
    for (let index = 0; index < 20; index += 1) {
      const pid = 1000 + index
      env.creation.set(pid, 5000 + index)
      extraRows.push({ pid, ppid: 1, name: 'powershell.exe', creationTimeMs: 5000 + index })
      ptyList.push({ ptyId: `p${pid}`, pid })
      env.registerPty({ ptyId: `p${pid}`, pid })
    }
    env.setRows(extraRows)
    expect(env.setProcessFullSpeed).toHaveBeenCalledTimes(20)
    await flush(10_000)
    expect(env.readTable).toHaveBeenCalledTimes(3)
  })

  it('times the scans from the last registration', async () => {
    const env = setup()
    startInteractiveTerminalSpeed(env.deps)
    await flush()
    env.registerPty({ ptyId: 'p30', pid: 30 })
    await flush(9_000)
    env.registerPty({ ptyId: 'p30', pid: 30 })
    const before = env.readTable.mock.calls.length
    await flush(499)
    expect(env.readTable.mock.calls.length).toBe(before)
    await flush(1)
    expect(env.readTable.mock.calls.length).toBe(before + 1)
    await flush(9_500)
    expect(env.readTable.mock.calls.length).toBe(before + 3)
  })

  it('reapplies Orca own processes every scan and reverts a background tree once', async () => {
    const env = setup({
      ownProcessPids: () => [999],
      readCreationTime: (pid) => (pid === 999 ? 7 : null)
    })
    startInteractiveTerminalSpeed(env.deps)
    await flush()
    await flush(30_000)
    expect(env.setProcessFullSpeed.mock.calls.filter((call) => call[0] === 999)).toHaveLength(2)

    env.priorities.set(30, 10)
    await flush(30_000)
    expect(env.setProcessFullSpeed).toHaveBeenCalledWith(30, 130, false)
    expect(env.setProcessFullSpeed).toHaveBeenCalledWith(31, 140, false)
    const reverts = env.setProcessFullSpeed.mock.calls.filter((call) => call[2] === false)
    expect(reverts).toHaveLength(2)

    await flush(60_000)
    expect(env.setProcessFullSpeed.mock.calls.filter((call) => call[2] === false)).toHaveLength(2)
  })

  it('marks Orca own processes only while a window is on screen and a terminal is open', async () => {
    let minimized = false
    let visible = true
    windows.push({
      isDestroyed: () => false,
      isVisible: () => visible,
      isMinimized: () => minimized,
      webContents: { isDestroyed: () => false, getOSProcessId: () => 600 }
    })
    const env = setup({ readCreationTime: (pid) => pid + 1 })
    // The default reader decides which processes count, so this covers it too.
    const deps: Partial<InteractiveTerminalSpeedDeps> = { ...env.deps }
    delete deps.ownProcessPids
    const own = [process.pid, 600, 500]
    const takeOwnCalls = () => {
      const calls = env.setProcessFullSpeed.mock.calls.filter(([pid]) => own.includes(pid))
      env.setProcessFullSpeed.mockClear()
      return calls
    }
    const marked = own.map((pid) => [pid, pid + 1, true])
    const released = own.map((pid) => [pid, pid + 1, false])
    env.setPtys([])
    startInteractiveTerminalSpeed(deps)
    await flush(30_000)
    expect(takeOwnCalls()).toEqual([])

    env.setPtys([{ ptyId: 'p30', pid: SHELL.pid }])
    await flush(30_000)
    expect(takeOwnCalls()).toEqual(marked)

    minimized = true
    await flush(90_000)
    expect(takeOwnCalls()).toEqual(released)

    minimized = false
    env.focusWindow()
    expect(takeOwnCalls()).toEqual(marked)

    visible = false
    await flush(90_000)
    expect(takeOwnCalls()).toEqual(released)

    visible = true
    env.focusWindow()
    expect(takeOwnCalls()).toEqual(marked)

    env.setPtys([])
    await flush(90_000)
    expect(takeOwnCalls()).toEqual(released)
  })

  it('releases every terminal process once the last terminal closes', async () => {
    const env = setup()
    startInteractiveTerminalSpeed(env.deps)
    await flush()
    env.setProcessFullSpeed.mockClear()
    env.setPtys([])
    await flush(90_000)
    expect(env.setProcessFullSpeed.mock.calls).toEqual([
      [30, 130, false],
      [31, 140, false]
    ])
  })

  it('keeps a terminal host marked when it is also an Orca process whose window hides', async () => {
    let own = [20]
    const env = setup({
      ownProcessPids: () => own,
      readCreationTime: (pid) => (pid === 20 ? 100 : null)
    })
    env.setRows([
      { pid: 20, ppid: 1, name: 'Orca.exe', creationTimeMs: 100 },
      { ...SHELL_ROW, ppid: 20 },
      AGENT_ROW
    ])
    startInteractiveTerminalSpeed(env.deps)
    await flush()
    env.setProcessFullSpeed.mockClear()
    own = []
    await flush(90_000)
    expect(env.setProcessFullSpeed.mock.calls).toEqual([
      [20, 100, false],
      [20, 100, true]
    ])
  })

  it('retries a failed release of a live Orca process', async () => {
    let own = [999]
    const env = setup({
      ownProcessPids: () => own,
      readCreationTime: (pid) => (pid === 999 ? 7 : null)
    })
    startInteractiveTerminalSpeed(env.deps)
    await flush()
    own = []
    env.setProcessFullSpeed.mockClear()
    env.setProcessFullSpeed.mockReturnValueOnce(false)
    await flush(90_000)
    expect(env.setProcessFullSpeed.mock.calls).toEqual([
      [999, 7, false],
      [999, 7, false]
    ])
  })

  it('retries after a failed table read at the next trigger', async () => {
    const env = setup()
    env.readTable.mockRejectedValueOnce(new Error('table busy'))
    startInteractiveTerminalSpeed(env.deps)
    await flush()
    expect(env.setProcessFullSpeed).not.toHaveBeenCalled()
    await flush(30_000)
    expect(env.readTable).toHaveBeenCalledTimes(2)
    expect(env.setProcessFullSpeed).toHaveBeenCalledTimes(2)
  })

  it('runs exactly one more scan when a trigger arrives mid-scan', async () => {
    const env = setup()
    let release: () => void = () => {}
    env.readTable.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => resolve([SHELL_ROW, AGENT_ROW])
        })
    )
    startInteractiveTerminalSpeed(env.deps)
    await flush()
    env.emitHook({ before: null, after: { paneKey: 'pane-1' } })
    await flush(250)
    expect(env.readTable).toHaveBeenCalledTimes(1)
    release()
    await flush()
    expect(env.readTable).toHaveBeenCalledTimes(2)
  })

  it('rescans shortly after a pane gains its first hook row, but not on updates', async () => {
    const env = setup()
    startInteractiveTerminalSpeed(env.deps)
    await flush()
    const before = env.readTable.mock.calls.length
    env.emitHook({ before: { paneKey: 'pane-1' }, after: { paneKey: 'pane-1' } })
    await flush(1_000)
    expect(env.readTable.mock.calls.length).toBe(before)
    env.emitHook({ before: null, after: { paneKey: 'pane-2' } })
    await flush(250)
    expect(env.readTable.mock.calls.length).toBe(before + 1)
  })

  it('does no late work when stopped during an in-flight scan, and clears its timers', async () => {
    const env = setup()
    let release: () => void = () => {}
    env.readTable.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => resolve([SHELL_ROW, AGENT_ROW])
        })
    )
    const stop = startInteractiveTerminalSpeed(env.deps)
    await flush()
    stop()
    release()
    await flush(60_000)
    expect(env.setProcessFullSpeed).not.toHaveBeenCalled()
    expect(env.readTable).toHaveBeenCalledTimes(1)
    expect(env.unsubscribePtys).toHaveBeenCalledTimes(1)
    expect(env.unsubscribeHooks).toHaveBeenCalledTimes(1)
    expect(env.unsubscribeFocus).toHaveBeenCalledTimes(1)
  })
})
