import type { RuntimePtyController } from './runtime-pty-controller-contract'
import {
  confirmRootShellAloneFromProcessTable,
  inspectionShowsShellAlone
} from './run-terminal-shell-alone'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import type { RuntimeMobileSessionTabsSnapshot } from '../../../../shared/remote-runtime/session-graph/runtime-session-contracts'
import type { TerminalRunFacts, TerminalRunFactsRegister } from './terminal-run-facts'

/** How a person has used a run's terminal, as finished-run retention reads it. */
export type RunTerminalUse =
  | { state: 'driven' }
  | { state: 'viewing' }
  /** Last focused or opened; `lastViewedAt` is null when only the open is known. */
  | { state: 'viewed'; freshSpawn: boolean; lastViewedAt: number | null }
  | { state: 'unused' }
  | { state: 'unknown' }

export type RunTerminalUseEvidence = {
  viewing: boolean
  facts: TerminalRunFacts
  lastTypedInputAt: number | null
  openedByUser: boolean
  focusedAt: number | null
  /** The tab is on the desktop now (active worktree, active in its group). */
  onScreen: boolean
}

/** Pure classification for retention; other callers keep `readRunTerminalClientUse`. */
export function classifyRunTerminalUse(evidence: RunTerminalUseEvidence): RunTerminalUse {
  if (evidence.facts.firstUserInputAt !== null || evidence.lastTypedInputAt !== null) {
    return { state: 'driven' }
  }
  if (evidence.viewing || evidence.onScreen) {
    return { state: 'viewing' }
  }
  if (evidence.focusedAt !== null || evidence.openedByUser) {
    return {
      state: 'viewed',
      freshSpawn: evidence.facts.freshSpawn,
      lastViewedAt: evidence.focusedAt
    }
  }
  // Why: a reattached process's earlier input is unknowable, so it is only "unknown".
  return evidence.facts.freshSpawn ? { state: 'unused' } : { state: 'unknown' }
}

/** For finished-run cleanup, adopted PTYs have unknown client-use history because this process did not spawn them. */
export function readRunTerminalClientUse(
  host: {
    hasRawTerminalViewSubscriber: (ptyId: string) => boolean
    terminalRunFacts: Pick<TerminalRunFactsRegister, 'read' | 'wasOpenedByUser'>
  },
  ptyId: string
): 'used' | 'unused' | 'unknown' {
  if (host.hasRawTerminalViewSubscriber(ptyId)) {
    return 'used'
  }
  const facts = host.terminalRunFacts.read(ptyId, undefined)
  if (facts.firstUserInputAt !== null || host.terminalRunFacts.wasOpenedByUser(ptyId)) {
    return 'used'
  }
  return facts.freshSpawn ? 'unused' : 'unknown'
}

/** Retention's view of a run's terminal use; `focusedAt` comes from the run's workspace tab. */
export function readRunTerminalUse(
  host: {
    hasRawTerminalViewSubscriber: (ptyId: string) => boolean
    terminalRunFacts: Pick<
      TerminalRunFactsRegister,
      'read' | 'readLastTypedInputAt' | 'wasOpenedByUser'
    >
  },
  ptyId: string,
  focusedAt: number | null,
  onScreen: boolean
): RunTerminalUse {
  return classifyRunTerminalUse({
    viewing: host.hasRawTerminalViewSubscriber(ptyId),
    facts: host.terminalRunFacts.read(ptyId, undefined),
    lastTypedInputAt: host.terminalRunFacts.readLastTypedInputAt(ptyId),
    openedByUser: host.terminalRunFacts.wasOpenedByUser(ptyId),
    focusedAt,
    onScreen
  })
}

/** Mark the pane a user open shows, read after any spawn it started so a new process keeps the mark. */
export function recordShownTerminalUserOpen(
  host: {
    mobileSessionTabsByWorktree: ReadonlyMap<string, RuntimeMobileSessionTabsSnapshot>
    terminalRunFacts: Pick<TerminalRunFactsRegister, 'recordUserOpen'>
  },
  worktreeId: string,
  tabId: string
): void {
  const shown = host.mobileSessionTabsByWorktree
    .get(worktreeId)
    ?.tabs.find((tab) => tab.id === tabId)
  if (shown?.type === 'terminal' && shown.ptyId) {
    host.terminalRunFacts.recordUserOpen(shown.ptyId)
  }
}

/** Require fresh execution-host proof that only the shell runs at its prompt, on POSIX and Windows; observation failure is unproven. */
export async function confirmRunTerminalShellAlone(
  controller: RuntimePtyController | null | undefined,
  ptyId: string
): Promise<boolean> {
  try {
    if (await controller?.confirmShellForeground?.(ptyId)) {
      return true
    }
    if (process.platform === 'win32') {
      return inspectionShowsShellAlone(
        (await controller?.inspectProcess?.(ptyId, { scanChildProcesses: true })) ?? null
      )
    }
    const processes = (await controller?.listProcesses?.(LOCAL_EXECUTION_HOST_ID)) ?? []
    const rootPid = processes.find((entry) => entry.id === ptyId)?.rootProcessId
    return rootPid ? await confirmRootShellAloneFromProcessTable(rootPid) : false
  } catch {
    return false
  }
}
