import {
  GENERIC_PROCESS_NAME_AGENTS,
  isAgentForegroundWrapperProcess,
  recognizeAgentProcess
} from '../../shared/agent-status/process/agent-process-recognition'
import { isShellProcess } from '../../shared/agent-status/process/shell-process-detection'
import type { WindowsProcessIdentityRow } from '../windows/windows-process-table'

export type InteractiveTerminalRoot = { pid: number; createdAtMs: number }
export type InteractiveTerminalProcess = { pid: number; creationTimeMs: number }
export type InteractiveTerminalSelection = {
  fast: InteractiveTerminalProcess[]
  background: InteractiveTerminalProcess[]
}

type IdentityRow = Pick<WindowsProcessIdentityRow, 'pid' | 'ppid' | 'name' | 'creationTimeMs'>
type Selector = {
  roots: readonly InteractiveTerminalRoot[]
  rows: readonly IdentityRow[]
  hostExecutableName: string
  isBackgroundRoot: (root: InteractiveTerminalRoot) => boolean
}

// Agents sit at most this many levels below the pty root (shell > wrapper > agent).
const MAX_DEPTH = 4
const TERMINAL_HOST_EXE = 'orca-terminal-host.exe'
const CONSOLE_HOST_NAMES = new Set(['conhost.exe', 'openconsole.exe'])

function lowerName(name: string): string {
  return name.trim().toLowerCase()
}

function isShellName(name: string): boolean {
  const lower = lowerName(name)
  return isShellProcess(lower) || lower.replace(/\.exe$/, '') === 'wsl'
}

function isAgentName(name: string): boolean {
  const recognized = recognizeAgentProcess(name)
  return recognized !== null && !GENERIC_PROCESS_NAME_AGENTS.has(recognized.agent)
}

/** Selects Orca's terminal processes for each pty root, split into fast and background sets. */
export function selectInteractiveTerminalProcesses({
  roots,
  rows,
  hostExecutableName,
  isBackgroundRoot
}: Selector): InteractiveTerminalSelection {
  const hostNames = new Set([lowerName(hostExecutableName), TERMINAL_HOST_EXE])
  const byPid = new Map<number, IdentityRow>()
  for (const row of rows) {
    byPid.set(row.pid, row)
  }
  const linked = (child: IdentityRow, parent: IdentityRow | undefined): boolean =>
    parent !== undefined &&
    typeof child.creationTimeMs === 'number' &&
    typeof parent.creationTimeMs === 'number' &&
    child.creationTimeMs >= parent.creationTimeMs
  const childrenOf = new Map<number, IdentityRow[]>()
  for (const row of rows) {
    if (!linked(row, byPid.get(row.ppid))) {
      continue
    }
    const siblings = childrenOf.get(row.ppid) ?? []
    siblings.push(row)
    childrenOf.set(row.ppid, siblings)
  }

  // Walks down from `pid`; returns agents and the shells and wrappers that lead to them.
  const walkDown = (pid: number, depth: number): { nodes: IdentityRow[]; agentFound: boolean } => {
    const nodes: IdentityRow[] = []
    let agentFound = false
    if (depth >= MAX_DEPTH) {
      return { nodes, agentFound }
    }
    for (const child of childrenOf.get(pid) ?? []) {
      if (isAgentName(child.name)) {
        // Agents are not descended, so a tool they spawn never gets fast treatment.
        nodes.push(child)
        agentFound = true
      } else if (isShellName(child.name)) {
        const below = walkDown(child.pid, depth + 1)
        nodes.push(child, ...below.nodes)
        agentFound ||= below.agentFound
      } else if (isAgentForegroundWrapperProcess(child.name)) {
        const below = walkDown(child.pid, depth + 1)
        // A wrapper counts only when an agent runs beneath it; otherwise it is a tool.
        if (below.agentFound) {
          nodes.push(child, ...below.nodes)
          agentFound = true
        }
      }
    }
    return { nodes, agentFound }
  }

  const hostPids = new Map<number, InteractiveTerminalProcess>()
  const fastPids = new Map<number, InteractiveTerminalProcess>()
  const backgroundPids = new Map<number, InteractiveTerminalProcess>()
  const remember = (target: Map<number, InteractiveTerminalProcess>, row: IdentityRow): void => {
    if (typeof row.creationTimeMs === 'number') {
      target.set(row.pid, { pid: row.pid, creationTimeMs: row.creationTimeMs })
    }
  }

  for (const root of roots) {
    const rootRow = byPid.get(root.pid)
    if (!rootRow || rootRow.creationTimeMs !== root.createdAtMs) {
      continue
    }
    // Hosts above the root (terminal host, Orca) are fast in every case.
    let child = rootRow
    let parent = byPid.get(child.ppid)
    const visitedUp = new Set<number>([rootRow.pid])
    while (
      parent &&
      !visitedUp.has(parent.pid) &&
      linked(child, parent) &&
      hostNames.has(lowerName(parent.name))
    ) {
      visitedUp.add(parent.pid)
      remember(hostPids, parent)
      child = parent
      parent = byPid.get(parent.ppid)
    }
    const target = isBackgroundRoot(root) ? backgroundPids : fastPids
    remember(target, rootRow)
    for (const node of walkDown(rootRow.pid, 0).nodes) {
      remember(target, node)
    }
  }

  // Conhost children follow the process that owns the console.
  for (const row of rows) {
    if (!CONSOLE_HOST_NAMES.has(lowerName(row.name)) || !linked(row, byPid.get(row.ppid))) {
      continue
    }
    if (fastPids.has(row.ppid) || hostPids.has(row.ppid)) {
      remember(fastPids, row)
    } else if (backgroundPids.has(row.ppid)) {
      remember(backgroundPids, row)
    }
  }

  // Hosts are fast even when a background tree also reaches them; other pids stay background.
  for (const [pid, process] of hostPids) {
    fastPids.set(pid, process)
  }
  for (const pid of fastPids.keys()) {
    const row = byPid.get(pid)
    if (backgroundPids.has(pid) && !(row && hostNames.has(lowerName(row.name)))) {
      fastPids.delete(pid)
    }
  }
  for (const pid of fastPids.keys()) {
    backgroundPids.delete(pid)
  }
  return {
    fast: [...fastPids.values()],
    background: [...backgroundPids.values()]
  }
}
