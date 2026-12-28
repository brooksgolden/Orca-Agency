import { describe, expect, it, vi } from 'vitest'
import type { AutomationRun } from '../../../shared/automations/history/automation-run'
import {
  classifyRunTerminalUse,
  type RunTerminalUse,
  type RunTerminalUseEvidence
} from '../../runtime/terminal/lifecycle/run-terminal-client-use'
import type { TerminalRunFacts } from '../../runtime/terminal/lifecycle/terminal-run-facts'
import { isRunTabOnScreen } from './run-terminal-workspace-session'
import {
  createRunTerminalRetention,
  RUN_TERMINAL_GRACE_MS,
  RUN_TERMINAL_REATTACHED_VIEW_MS,
  type RunTerminalRetention,
  type RunTerminalRetentionDeps
} from './run-terminal-retention'

function completedRun(): AutomationRun {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: retention reads only these fields.
  return {
    id: 'run',
    automationId: 'automation',
    status: 'completed',
    terminalPaneKey: 'tab:pane',
    terminalPtyId: 'pty',
    createdAt: 1,
    startedAt: 1,
    dispatchedAt: 1
  } as AutomationRun
}

function retentionWith(
  holdsLiveWork: boolean,
  overrides: Partial<RunTerminalRetentionDeps> = {}
): RunTerminalRetention {
  return createRunTerminalRetention({
    listRuns: () => [completedRun()],
    terminalClientUse: () => ({ state: 'unused' }),
    runTerminalAlive: () => true,
    runPaneKept: () => true,
    runPaneHoldsLiveWork: () => holdsLiveWork,
    shellAloneAtPrompt: async () => false,
    closeRunTerminal: async () => true,
    closeExitedRunTerminal: async () => true,
    runOwnsWorkspace: () => false,
    sleepRunWorkspace: async () => true,
    forgetRunTerminal: async () => {},
    keepCompletedTerminals: () => 0,
    inAutomationLane: (_id, operation) => operation(),
    ...overrides
  })
}

function drainWith(
  holdsLiveWork: boolean,
  overrides: Partial<RunTerminalRetentionDeps> = {}
): Promise<number> {
  return retentionWith(holdsLiveWork, overrides).drain()
}

describe('run terminal retention', () => {
  it('does not close a reused terminal through older completed run records', async () => {
    const runs = [0, 1, 2, 3].map((n): AutomationRun => ({
      ...completedRun(),
      id: `r${n}`,
      status: n === 3 ? 'dispatched' : 'completed',
      createdAt: n + 1,
      startedAt: n + 1,
      dispatchedAt: n + 1
    }))
    const closeRunTerminal = vi.fn(async () => true)
    const forgetRunTerminal = vi.fn(async (_run: AutomationRun) => {})
    expect(
      await drainWith(false, { listRuns: () => runs, closeRunTerminal, forgetRunTerminal })
    ).toBe(0)
    expect(closeRunTerminal).not.toHaveBeenCalled()
    expect(forgetRunTerminal.mock.calls.map(([run]) => run.id)).toEqual(['r2', 'r1', 'r0'])
  })

  it('protects a terminal while a new run claims it', async () => {
    const closeRunTerminal = vi.fn(async () => true)
    expect(
      await drainWith(false, { terminalClaimedByAnotherRun: () => true, closeRunTerminal })
    ).toBe(0)
    expect(closeRunTerminal).not.toHaveBeenCalled()
  })

  it('retains run identity when closing the exact PTY fails', async () => {
    const forgetRunTerminal = vi.fn(async () => {})
    expect(await drainWith(false, { closeRunTerminal: async () => false, forgetRunTerminal })).toBe(
      0
    )
    expect(forgetRunTerminal).not.toHaveBeenCalled()
  })

  it('retains an unverifiable PTY even after its renderer binding disappears', async () => {
    const forgetRunTerminal = vi.fn(async () => {})
    expect(
      await drainWith(false, {
        runTerminalAlive: () => false,
        runTerminalGone: () => false,
        forgetRunTerminal
      })
    ).toBe(0)
    expect(forgetRunTerminal).not.toHaveBeenCalled()
  })

  it('never releases a completed run whose pane still runs the work its turn left behind', async () => {
    expect(await drainWith(true)).toBe(0)
    expect(await drainWith(false)).toBe(1)
  })

  it.each([
    { reuseSession: false, closed: ['r1', 'r0'] },
    { reuseSession: true, closed: ['r0'] }
  ])(
    'keeps a finished terminal only for reuse: $reuseSession',
    async ({ reuseSession, closed }) => {
      let clock = 0
      const runs = [0, 1].map((n): AutomationRun => ({
        ...completedRun(),
        id: `r${n}`,
        terminalPaneKey: `tab:pane${n}`,
        terminalPtyId: `pty${n}`,
        createdAt: n + 1,
        startedAt: n + 1,
        dispatchedAt: n + 1
      }))
      const closeRunTerminal = vi.fn(async (_run: AutomationRun) => true)
      const retention = retentionWith(false, {
        listRuns: () => runs,
        closeRunTerminal,
        keepCompletedTerminals: () => (reuseSession ? 1 : 0),
        now: () => clock
      })
      await retention.sweep()
      expect(closeRunTerminal).not.toHaveBeenCalled()
      clock = RUN_TERMINAL_GRACE_MS
      await retention.sweep()
      expect(closeRunTerminal.mock.calls.map(([run]) => run.id)).toEqual(closed)
    }
  )

  const liveUses: RunTerminalUse[] = [{ state: 'driven' }, { state: 'viewing' }]
  for (const use of liveUses) {
    it(`never closes a ${use.state} terminal, even on drain`, async () => {
      let clock = 0
      const closeRunTerminal = vi.fn(async (_run: AutomationRun) => true)
      const retention = retentionWith(false, {
        terminalClientUse: () => use,
        closeRunTerminal,
        now: () => clock
      })
      await retention.sweep()
      clock = RUN_TERMINAL_REATTACHED_VIEW_MS
      await retention.sweep()
      expect(await retention.drain()).toBe(0)
      expect(closeRunTerminal).not.toHaveBeenCalled()
    })
  }

  it('closes a viewed fresh terminal 10 minutes after its last focus', async () => {
    let clock = 0
    const closeRunTerminal = vi.fn(async (_run: AutomationRun) => true)
    const retention = retentionWith(false, {
      terminalClientUse: () => ({ state: 'viewed', freshSpawn: true, lastViewedAt: 5_000 }),
      closeRunTerminal,
      now: () => clock
    })
    clock = 5_000
    await retention.sweep()
    clock = 5_000 + RUN_TERMINAL_GRACE_MS - 1
    await retention.sweep()
    expect(closeRunTerminal).not.toHaveBeenCalled()
    clock = 5_000 + RUN_TERMINAL_GRACE_MS
    await retention.sweep()
    expect(closeRunTerminal).toHaveBeenCalledTimes(1)
  })

  it('keeps a viewed reattached terminal for 24 hours after its last focus', async () => {
    let clock = 0
    const closeRunTerminal = vi.fn(async (_run: AutomationRun) => true)
    const retention = retentionWith(false, {
      terminalClientUse: () => ({ state: 'viewed', freshSpawn: false, lastViewedAt: 0 }),
      closeRunTerminal,
      now: () => clock
    })
    await retention.sweep()
    clock = RUN_TERMINAL_GRACE_MS
    await retention.sweep()
    clock = RUN_TERMINAL_REATTACHED_VIEW_MS - 1
    await retention.sweep()
    expect(closeRunTerminal).not.toHaveBeenCalled()
    // Why: drain skips grace for unused terminals, but never a viewed one's focus wait.
    expect(await retention.drain()).toBe(0)
    clock = RUN_TERMINAL_REATTACHED_VIEW_MS
    await retention.sweep()
    expect(closeRunTerminal).toHaveBeenCalledTimes(1)
  })

  it('measures a viewed terminal with no focus time from when retention first saw it', async () => {
    let clock = 0
    const closeRunTerminal = vi.fn(async (_run: AutomationRun) => true)
    const retention = retentionWith(false, {
      terminalClientUse: () => ({ state: 'viewed', freshSpawn: true, lastViewedAt: null }),
      closeRunTerminal,
      now: () => clock
    })
    await retention.sweep()
    clock = RUN_TERMINAL_GRACE_MS - 1
    await retention.sweep()
    expect(closeRunTerminal).not.toHaveBeenCalled()
    clock = RUN_TERMINAL_GRACE_MS
    await retention.sweep()
    expect(closeRunTerminal).toHaveBeenCalledTimes(1)
  })

  it('closes a never-focused reattached terminal after grace', async () => {
    let clock = 0
    const closeRunTerminal = vi.fn(async (_run: AutomationRun) => true)
    const retention = retentionWith(false, {
      terminalClientUse: () => ({ state: 'unknown' }),
      closeRunTerminal,
      now: () => clock
    })
    await retention.sweep()
    expect(closeRunTerminal).not.toHaveBeenCalled()
    clock = RUN_TERMINAL_GRACE_MS
    await retention.sweep()
    expect(closeRunTerminal).toHaveBeenCalledTimes(1)
  })

  it('closes the exited pane of a finished run after grace, then forgets the run', async () => {
    let clock = 0
    const closeExitedRunTerminal = vi.fn(async (_run: AutomationRun) => true)
    const forgetRunTerminal = vi.fn(async (_run: AutomationRun, _keepPane?: boolean) => {})
    const retention = retentionWith(false, {
      runTerminalAlive: () => false,
      closeExitedRunTerminal,
      forgetRunTerminal,
      now: () => clock
    })
    await retention.sweep()
    expect(closeExitedRunTerminal).not.toHaveBeenCalled()
    expect(forgetRunTerminal).not.toHaveBeenCalled()
    clock = RUN_TERMINAL_GRACE_MS
    await retention.sweep()
    expect(closeExitedRunTerminal).toHaveBeenCalledTimes(1)
    expect(forgetRunTerminal).toHaveBeenCalledWith(expect.anything(), false)
  })

  it('keeps an exited pane that the run owns, or that a reused session needs', async () => {
    let clock = 0
    const closeExitedRunTerminal = vi.fn(async (_run: AutomationRun) => true)
    const forgetRunTerminal = vi.fn(async (_run: AutomationRun, _keepPane?: boolean) => {})
    const base = {
      runTerminalAlive: () => false,
      runPaneKept: () => true,
      closeExitedRunTerminal,
      forgetRunTerminal,
      now: () => clock
    }
    const owned = retentionWith(false, { ...base, runOwnsWorkspace: () => true })
    const reused = retentionWith(false, { ...base, keepCompletedTerminals: () => 1 })
    await owned.sweep()
    await reused.sweep()
    clock = RUN_TERMINAL_GRACE_MS
    await owned.sweep()
    await reused.sweep()
    expect(closeExitedRunTerminal).not.toHaveBeenCalled()
    // The stubbed forget leaves the run's PTY recorded, so both sweeps of both policies forget it.
    expect(forgetRunTerminal.mock.calls.map(([, keepPane]) => keepPane)).toEqual([
      true,
      true,
      true,
      true
    ])
  })

  it('never closes an exited pane whose run is driven, even on drain', async () => {
    const closeExitedRunTerminal = vi.fn(async (_run: AutomationRun) => true)
    const forgetRunTerminal = vi.fn(async (_run: AutomationRun, _keepPane?: boolean) => {})
    expect(
      await drainWith(false, {
        runTerminalAlive: () => false,
        terminalClientUse: () => ({ state: 'driven' }),
        closeExitedRunTerminal,
        forgetRunTerminal
      })
    ).toBe(0)
    expect(closeExitedRunTerminal).not.toHaveBeenCalled()
    expect(forgetRunTerminal).not.toHaveBeenCalled()
  })

  it('closes the exited pane of a run that did not complete, keeping its status', async () => {
    let clock = 0
    const failed: AutomationRun = {
      ...completedRun(),
      status: 'dispatch_failed',
      error: 'The agent exited without reporting completion.'
    }
    const closeExitedRunTerminal = vi.fn(async (_run: AutomationRun) => true)
    const forgetRunTerminal = vi.fn(async (_run: AutomationRun, _keepPane?: boolean) => {})
    const retention = retentionWith(false, {
      listRuns: () => [failed],
      runTerminalAlive: () => false,
      closeExitedRunTerminal,
      forgetRunTerminal,
      now: () => clock
    })
    await retention.sweep()
    expect(closeExitedRunTerminal).not.toHaveBeenCalled()
    clock = RUN_TERMINAL_GRACE_MS
    await retention.sweep()
    expect(closeExitedRunTerminal).toHaveBeenCalledTimes(1)
    expect(forgetRunTerminal).toHaveBeenCalledWith(failed, false)
  })

  it('never closes a finished run whose tab is on the desktop', async () => {
    const closeExitedRunTerminal = vi.fn(async (_run: AutomationRun) => true)
    const closeRunTerminal = vi.fn(async (_run: AutomationRun) => true)
    const onScreen: RunTerminalUse = { state: 'viewing' }
    expect(
      await drainWith(false, {
        runTerminalAlive: () => false,
        terminalClientUse: () => onScreen,
        closeExitedRunTerminal
      })
    ).toBe(0)
    expect(await drainWith(false, { terminalClientUse: () => onScreen, closeRunTerminal })).toBe(0)
    expect(closeExitedRunTerminal).not.toHaveBeenCalled()
    expect(closeRunTerminal).not.toHaveBeenCalled()
  })

  it('counts only a tab that is active in its group in the active worktree as on screen', () => {
    const run: AutomationRun = {
      ...completedRun(),
      workspaceId: 'wt-a',
      terminalSessionId: 'tab-1'
    }
    const session = {
      unifiedTabs: {
        'wt-a': [
          { id: 'tab-1', groupId: 'g1' },
          { id: 'tab-2', groupId: 'g1' },
          { id: 'tab-3', groupId: 'g2' }
        ]
      },
      tabGroups: {
        'wt-a': [
          { id: 'g1', activeTabId: 'tab-1' },
          { id: 'g2', activeTabId: 'tab-4' }
        ]
      }
    }
    // The desktop shows wt-a, with tab-1 active in its group.
    expect(isRunTabOnScreen(session, 'wt-a', run)).toBe(true)
    // Another worktree is on screen: wt-a's remembered active tab is not viewed.
    expect(isRunTabOnScreen(session, 'wt-b', run)).toBe(false)
    expect(isRunTabOnScreen(session, null, run)).toBe(false)
    // Same worktree, but the run's tab is not its group's active tab.
    expect(isRunTabOnScreen(session, 'wt-a', { ...run, terminalSessionId: 'tab-2' })).toBe(false)
  })

  it('closes the pane of a forgotten finished run, after grace', async () => {
    let clock = 0
    const backlogRun: AutomationRun = { ...completedRun(), terminalPtyId: null }
    const closeExitedRunTerminal = vi.fn(async (_run: AutomationRun) => true)
    const forgetRunTerminal = vi.fn(async (_run: AutomationRun, _keepPane?: boolean) => {})
    const retention = retentionWith(false, {
      listRuns: () => [backlogRun],
      runTerminalAlive: () => false,
      closeExitedRunTerminal,
      forgetRunTerminal,
      now: () => clock
    })
    await retention.sweep()
    expect(closeExitedRunTerminal).not.toHaveBeenCalled()
    clock = RUN_TERMINAL_GRACE_MS
    await retention.sweep()
    expect(closeExitedRunTerminal).toHaveBeenCalledTimes(1)
    expect(forgetRunTerminal).toHaveBeenCalledWith(expect.anything(), false)
  })

  it('leaves a forgotten pane alone when a newer run uses the same pane', async () => {
    const older: AutomationRun = { ...completedRun(), id: 'old', terminalPtyId: null }
    const newer: AutomationRun = {
      ...completedRun(),
      id: 'new',
      status: 'dispatched',
      terminalPtyId: 'pty-new',
      createdAt: 2,
      startedAt: 2,
      dispatchedAt: 2
    }
    const closeExitedRunTerminal = vi.fn(async (_run: AutomationRun) => true)
    expect(
      await drainWith(false, {
        listRuns: () => [older, newer],
        runTerminalAlive: (run) => run.id === 'new',
        closeExitedRunTerminal
      })
    ).toBe(0)
    expect(closeExitedRunTerminal).not.toHaveBeenCalled()
  })
})

describe('classifyRunTerminalUse', () => {
  const freshFacts: TerminalRunFacts = { freshSpawn: true, firstUserInputAt: null }
  const quiet: RunTerminalUseEvidence = {
    viewing: false,
    facts: freshFacts,
    lastTypedInputAt: null,
    openedByUser: false,
    focusedAt: null,
    onScreen: false
  }

  it('counts a tab on the desktop as viewing, even with no live view', () => {
    expect(classifyRunTerminalUse({ ...quiet, onScreen: true })).toEqual({ state: 'viewing' })
    expect(classifyRunTerminalUse({ ...quiet, onScreen: true, focusedAt: 3 })).toEqual({
      state: 'viewing'
    })
  })

  it('reads typing first, then a live view, then focus, then spawn freshness', () => {
    expect(
      classifyRunTerminalUse({ ...quiet, facts: { ...freshFacts, firstUserInputAt: 1 } })
    ).toEqual({ state: 'driven' })
    expect(classifyRunTerminalUse({ ...quiet, lastTypedInputAt: 2, viewing: true })).toEqual({
      state: 'driven'
    })
    expect(classifyRunTerminalUse({ ...quiet, viewing: true, focusedAt: 3 })).toEqual({
      state: 'viewing'
    })
    expect(classifyRunTerminalUse({ ...quiet, focusedAt: 3 })).toEqual({
      state: 'viewed',
      freshSpawn: true,
      lastViewedAt: 3
    })
    expect(classifyRunTerminalUse({ ...quiet, openedByUser: true })).toEqual({
      state: 'viewed',
      freshSpawn: true,
      lastViewedAt: null
    })
    expect(classifyRunTerminalUse(quiet)).toEqual({ state: 'unused' })
    expect(
      classifyRunTerminalUse({ ...quiet, facts: { freshSpawn: false, firstUserInputAt: null } })
    ).toEqual({ state: 'unknown' })
  })
})
