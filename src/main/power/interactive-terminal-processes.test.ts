import { describe, expect, it } from 'vitest'
import {
  selectInteractiveTerminalProcesses,
  type InteractiveTerminalRoot
} from './interactive-terminal-processes'

type Row = { pid: number; ppid: number; name: string; creationTimeMs?: number }

const HOST = 'Orca.exe'
const row = (pid: number, ppid: number, name: string, creationTimeMs = 1000 + pid): Row => ({
  pid,
  ppid,
  name,
  creationTimeMs
})

// Real chain: claude.exe < powershell.exe < powershell.exe < orca-terminal-host.exe < Orca.exe < Orca.exe
const orcaChain: Row[] = [
  row(11, 0, 'Orca.exe', 100),
  row(10, 11, 'Orca.exe', 110),
  row(20, 10, 'orca-terminal-host.exe', 120),
  row(30, 20, 'powershell.exe', 130), // pty root
  row(31, 30, 'powershell.exe', 140),
  row(32, 31, 'claude.exe', 150)
]
const rootAt30: InteractiveTerminalRoot = { pid: 30, createdAtMs: 130 }
const notBackground = () => false

function select(
  rows: Row[],
  roots: InteractiveTerminalRoot[],
  isBackgroundRoot: (root: InteractiveTerminalRoot) => boolean = notBackground
) {
  const result = selectInteractiveTerminalProcesses({
    roots,
    rows,
    hostExecutableName: HOST,
    isBackgroundRoot
  })
  return {
    fast: result.fast.map((p) => p.pid).sort((a, b) => a - b),
    background: result.background.map((p) => p.pid).sort((a, b) => a - b)
  }
}

describe('selectInteractiveTerminalProcesses', () => {
  it('marks the pty shell tree, the agent, and the hosts above the root as fast', () => {
    const picked = select(orcaChain, [rootAt30])
    expect(picked.fast).toEqual([10, 11, 20, 30, 31, 32])
    expect(picked.background).toEqual([])
  })

  it('does not reach tools below an agent, nor git or python beside it', () => {
    const rows: Row[] = [
      ...orcaChain,
      row(40, 30, 'git.exe'),
      row(41, 30, 'python.exe'),
      row(42, 41, 'node.exe'),
      row(50, 32, 'bash.exe'), // a shell under the agent
      row(51, 50, 'git.exe')
    ]
    const picked = select(rows, [rootAt30])
    expect(picked.fast).toEqual([10, 11, 20, 30, 31, 32])
  })

  it('ignores a root whose row is missing or whose creation time differs (pid reuse)', () => {
    expect(select(orcaChain, [{ pid: 30, createdAtMs: 9999 }]).fast).toEqual([])
    expect(select(orcaChain, [{ pid: 999, createdAtMs: 1 }]).fast).toEqual([])
  })

  it('does not link a child that started before its parent (pid reuse)', () => {
    const rows: Row[] = [
      ...orcaChain,
      // Created before the root, so it is a recycled pid rather than a child.
      row(60, 30, 'claude.exe', 100)
    ]
    expect(select(rows, [rootAt30]).fast).not.toContain(60)
  })

  it('puts the whole tree of a background root in background, keeping hosts fast', () => {
    const picked = select(orcaChain, [rootAt30], () => true)
    expect(picked.fast).toEqual([10, 11, 20])
    expect(picked.background).toEqual([30, 31, 32])
  })

  it('marks conhost children of a fast process fast, and ignores others', () => {
    const rows: Row[] = [
      ...orcaChain,
      row(70, 30, 'conhost.exe'),
      row(71, 32, 'OpenConsole.exe'),
      row(72, 40, 'conhost.exe')
    ]
    const rowsWithGit: Row[] = [...rows, row(40, 30, 'git.exe')]
    const picked = select(rowsWithGit, [rootAt30])
    expect(picked.fast).toContain(70)
    expect(picked.fast).toContain(71)
    expect(picked.fast).not.toContain(72)
  })

  it('descends a wrapper only when an agent runs beneath it', () => {
    const rows: Row[] = [
      ...orcaChain,
      row(80, 30, 'node.exe'),
      row(81, 80, 'codex.exe'),
      row(82, 30, 'node.exe'),
      row(83, 82, 'vite.exe')
    ]
    const picked = select(rows, [rootAt30])
    expect(picked.fast).toContain(80)
    expect(picked.fast).toContain(81)
    expect(picked.fast).not.toContain(82)
    expect(picked.fast).not.toContain(83)
  })

  it('stops at the depth limit below the root', () => {
    const rows: Row[] = [
      row(1, 0, 'Orca.exe', 100),
      row(2, 1, 'powershell.exe', 110),
      row(100, 2, 'powershell.exe', 120), // pty root
      row(101, 100, 'bash.exe', 130),
      row(102, 101, 'bash.exe', 140),
      row(103, 102, 'bash.exe', 150),
      row(104, 103, 'claude.exe', 160) // depth 4 below the root: reached
    ]
    const root = { pid: 100, createdAtMs: 120 }
    expect(select(rows, [root]).fast).toContain(104)

    // An agent five levels below the root is out of reach.
    const deeper: Row[] = [
      ...rows.slice(0, 6),
      row(104, 103, 'bash.exe', 160),
      row(105, 104, 'claude.exe', 170)
    ]
    expect(select(deeper, [root]).fast).not.toContain(105)
  })
})
