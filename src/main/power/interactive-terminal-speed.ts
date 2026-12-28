import { createRequire } from 'node:module'
import { getPriority } from 'node:os'
import type * as WindowsPower from '@orca/windows-power'
import {
  getRegisteredPtyProcessStartTime,
  listRegisteredPtys,
  subscribePtyRegistrations,
  type PtyRegistration
} from '../memory/pty-registry'
import {
  isWindowsProcessStartTimeAvailable,
  readWindowsProcessCreationTime,
  readWindowsProcessIdentityTableFresh,
  type WindowsProcessIdentityRow
} from '../windows/windows-process-table'
import {
  selectInteractiveTerminalProcesses,
  type InteractiveTerminalRoot
} from './interactive-terminal-processes'
import {
  readOwnInteractiveProcessPids,
  subscribeBrowserWindowFocus
} from './on-screen-window-processes'

const requireFromHere = createRequire(__filename)

type SpeedAddon = Pick<typeof WindowsPower, 'setProcessFullSpeed'>

export type InteractiveTerminalSpeedDeps = {
  platform: NodeJS.Platform
  logger: Pick<Console, 'warn'>
  loadAddon: () => Partial<SpeedAddon>
  isStartTimeAvailable: () => boolean
  listPtys: () => Pick<PtyRegistration, 'ptyId' | 'pid'>[]
  getPtyStartTime: (ptyId: string, pid: number) => number | null
  readTable: () => Promise<WindowsProcessIdentityRow[]>
  readCreationTime: (pid: number) => number | null
  getPriority: (pid: number) => number
  /** Orca's processes behind an on-screen window; reapplied on every scan because Chromium resets them. */
  ownProcessPids: () => number[]
  /** Fires when a window gains focus, so a restored window need not wait for the next scan. */
  subscribeWindowFocus: (listener: () => void) => () => void
  hostExecutableName: string
  subscribePtyRegistrations: (
    listener: (entry: Pick<PtyRegistration, 'ptyId' | 'pid'>) => void
  ) => () => void
  subscribeStatusRowMutations: (listener: (mutation: StatusRowMutationEdge) => void) => () => void
  steadyIntervalMs: number
}

// Only the before/after presence matters here; the hook server's full mutation type is a superset.
type StatusRowMutationEdge = { before: unknown; after: unknown }
type Timer = ReturnType<typeof setTimeout>

// Offsets after a pty registration; the burst's scans cover new shells as they start.
const REGISTRATION_SCAN_DELAYS_MS = [500, 3_000, 10_000]
const HOOK_SCAN_DELAY_MS = 250
// Catches an agent started by hand in a pane that already had one, which sends no new-pane signal.
const STEADY_INTERVAL_MS = 10_000

function loadWindowsPowerAddon(): SpeedAddon {
  return requireFromHere('@orca/windows-power')
}

const defaultDeps: InteractiveTerminalSpeedDeps = {
  platform: process.platform,
  logger: console,
  loadAddon: loadWindowsPowerAddon,
  isStartTimeAvailable: () => isWindowsProcessStartTimeAvailable(),
  listPtys: () => listRegisteredPtys(),
  getPtyStartTime: (ptyId, pid) => getRegisteredPtyProcessStartTime(ptyId, pid),
  readTable: () => readWindowsProcessIdentityTableFresh(),
  readCreationTime: (pid) => readWindowsProcessCreationTime(pid),
  getPriority: (pid) => getPriority(pid),
  ownProcessPids: readOwnInteractiveProcessPids,
  subscribeWindowFocus: subscribeBrowserWindowFocus,
  hostExecutableName: process.execPath.split(/[\\/]/).pop() ?? 'Orca.exe',
  subscribePtyRegistrations: (listener) => subscribePtyRegistrations(listener),
  // Callers pass the hook server's subscription; without one, agent starts only come from the steady scan.
  subscribeStatusRowMutations: () => () => {},
  steadyIntervalMs: STEADY_INTERVAL_MS
}

/**
 * Marks Orca's interactive terminal processes HighQoS so typing and pasting stay responsive on
 * Windows. Returns the stop function; a no-op off Windows or when the addon cannot be used.
 */
export function startInteractiveTerminalSpeed(
  overrides: Partial<InteractiveTerminalSpeedDeps> = {}
): () => void {
  const deps: InteractiveTerminalSpeedDeps = { ...defaultDeps, ...overrides }
  if (deps.platform !== 'win32') {
    return () => {}
  }
  let setProcessFullSpeed: SpeedAddon['setProcessFullSpeed']
  try {
    const addon = deps.loadAddon()
    if (typeof addon.setProcessFullSpeed !== 'function') {
      throw new Error('@orca/windows-power lacks setProcessFullSpeed; rebuild it')
    }
    setProcessFullSpeed = addon.setProcessFullSpeed
  } catch (error) {
    deps.logger.warn('[power] Interactive terminal speed is unavailable', error)
    return () => {}
  }
  if (!deps.isStartTimeAvailable()) {
    return () => {}
  }

  // pid -> creation time of every terminal process this service has set HighQoS on.
  const applied = new Map<number, number>()
  // The same for Orca's own processes, which lose the setting once no window needs them.
  const ownApplied = new Map<number, number>()
  const timers = new Set<Timer>()
  const registrationTimers = new Set<Timer>()
  let hookTimer: Timer | null = null
  let stopped = false
  let scanning = false
  let rerun = false

  const later = (delayMs: number, run: () => void): Timer => {
    const timer: Timer = setTimeout(() => {
      timers.delete(timer)
      run()
    }, delayMs)
    timer.unref?.()
    timers.add(timer)
    return timer
  }

  const setSpeed = (pid: number, creationTimeMs: number, enabled: boolean): boolean => {
    try {
      return setProcessFullSpeed(pid, creationTimeMs, enabled)
    } catch {
      return false
    }
  }

  const applyIfNew = (pid: number, creationTimeMs: number): void => {
    if (applied.get(pid) === creationTimeMs) {
      return
    }
    if (setSpeed(pid, creationTimeMs, true)) {
      applied.set(pid, creationTimeMs)
    }
  }

  const isBackground = (pid: number): boolean => {
    try {
      return deps.getPriority(pid) > 0
    } catch {
      return false
    }
  }

  const applyOwnProcesses = (): void => {
    // Why: Orca itself only needs the speed to serve a terminal; without one, Windows decides.
    const hasTerminal = deps.listPtys().some((pty) => pty.pid != null)
    const pids = new Set(hasTerminal ? deps.ownProcessPids() : [])
    for (const [pid, creationTimeMs] of ownApplied) {
      if (pids.has(pid)) {
        continue
      }
      // A failed release of a live process stays listed and is retried at the next scan.
      if (setSpeed(pid, creationTimeMs, false) || deps.readCreationTime(pid) !== creationTimeMs) {
        ownApplied.delete(pid)
      }
      // A terminal host chain can include Orca itself; forgetting it lets this scan mark it again.
      applied.delete(pid)
    }
    for (const pid of pids) {
      const creationTimeMs = deps.readCreationTime(pid)
      // Reapplied every scan: Chromium resets its own processes' throttling state.
      if (creationTimeMs !== null && setSpeed(pid, creationTimeMs, true)) {
        ownApplied.set(pid, creationTimeMs)
      }
    }
  }

  const scanOnce = async (): Promise<void> => {
    applyOwnProcesses()
    const roots: InteractiveTerminalRoot[] = []
    for (const pty of deps.listPtys()) {
      if (pty.pid == null) {
        continue
      }
      const createdAtMs = deps.getPtyStartTime(pty.ptyId, pty.pid)
      if (createdAtMs !== null) {
        roots.push({ pid: pty.pid, createdAtMs })
      }
    }
    if (roots.length === 0) {
      for (const [pid, creationTimeMs] of applied) {
        setSpeed(pid, creationTimeMs, false)
      }
      applied.clear()
      return
    }
    let rows: WindowsProcessIdentityRow[]
    try {
      rows = await deps.readTable()
    } catch {
      // Retried at the next trigger.
      return
    }
    if (stopped) {
      return
    }
    const selection = selectInteractiveTerminalProcesses({
      roots,
      rows,
      hostExecutableName: deps.hostExecutableName,
      isBackgroundRoot: (root) => isBackground(root.pid)
    })
    for (const { pid, creationTimeMs } of selection.fast) {
      applyIfNew(pid, creationTimeMs)
    }
    // Automation trees lose the setting once they are background work, then are forgotten.
    for (const { pid, creationTimeMs } of selection.background) {
      if (applied.has(pid)) {
        setSpeed(pid, creationTimeMs, false)
        applied.delete(pid)
      }
    }
    const live = new Map(rows.map((row) => [row.pid, row.creationTimeMs]))
    for (const [pid, creationTimeMs] of applied) {
      if (live.get(pid) !== creationTimeMs) {
        applied.delete(pid)
      }
    }
  }

  // One scan at a time; a trigger during a scan earns exactly one more pass after it.
  const requestScan = (): void => {
    if (stopped) {
      return
    }
    if (scanning) {
      rerun = true
      return
    }
    scanning = true
    void (async () => {
      try {
        do {
          rerun = false
          await scanOnce()
        } while (rerun && !stopped)
      } catch (error) {
        deps.logger.warn('[power] Interactive terminal speed scan failed', error)
      } finally {
        scanning = false
      }
    })()
  }

  const onPtyRegistered = (entry: Pick<PtyRegistration, 'ptyId' | 'pid'>): void => {
    if (stopped || entry.pid == null) {
      return
    }
    const createdAtMs = deps.getPtyStartTime(entry.ptyId, entry.pid)
    if (createdAtMs !== null && !isBackground(entry.pid)) {
      applyIfNew(entry.pid, createdAtMs)
    }
    // A burst shares one set of scans, timed from its last terminal so none starts too late to be seen.
    for (const timer of registrationTimers) {
      clearTimeout(timer)
      timers.delete(timer)
    }
    registrationTimers.clear()
    for (const delay of REGISTRATION_SCAN_DELAYS_MS) {
      const timer = later(delay, () => {
        registrationTimers.delete(timer)
        requestScan()
      })
      registrationTimers.add(timer)
    }
  }

  const unsubscribePtys = deps.subscribePtyRegistrations(onPtyRegistered)
  const unsubscribeHooks = deps.subscribeStatusRowMutations(({ before, after }) => {
    // Only a pane that had no row before a row appears can start a new agent.
    if (stopped || before || !after || hookTimer) {
      return
    }
    hookTimer = later(HOOK_SCAN_DELAY_MS, () => {
      hookTimer = null
      requestScan()
    })
  })
  const unsubscribeFocus = deps.subscribeWindowFocus(applyOwnProcesses)
  const steadyTimer = setInterval(requestScan, deps.steadyIntervalMs)
  steadyTimer.unref?.()
  requestScan()

  return () => {
    if (stopped) {
      return
    }
    stopped = true
    for (const timer of timers) {
      clearTimeout(timer)
    }
    timers.clear()
    registrationTimers.clear()
    hookTimer = null
    clearInterval(steadyTimer)
    unsubscribePtys()
    unsubscribeHooks()
    unsubscribeFocus()
  }
}
