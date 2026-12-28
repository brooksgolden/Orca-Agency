// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TerminalTab } from '../../../../shared/workspace-layout/terminal-tab-types'
import type { selectColdParkedTerminalTabs } from './parking/retention/terminal-hidden-view-parking'
import type * as ParkedTabCoverage from './parking/output-watchers/parked-terminal-tab-coverage'

const mocks = vi.hoisted(() => ({
  /** Listeners the real parking owner install registers on the fake store (see commitStoreWrite). */
  parkingListeners: new Set<(state: unknown, previous: unknown) => void>(),
  storeState: {
    groupsByWorktree: {} as Record<string, unknown[]>,
    lastKnownRelayPtyIdByTabId: {} as Record<string, string>,
    pendingStartupByTabId: {} as Record<string, unknown>,
    ptyIdsByTabId: {} as Record<string, string[]>,
    runtimeStatusByEnvironmentId: new Map(),
    runtimePaneTitlesByTabId: {} as Record<string, Record<number, string>>,
    settings: {} as Record<string, unknown>,
    tabsByWorktree: {} as Record<string, TerminalTab[]>,
    terminalLayoutsByTabId: {} as Record<string, { ptyIdsByLeafId?: Record<string, string> }>,
    // An empty catalog makes the unexercised capture repo gate preserve scrollback.
    repos: [],
    sleepingAgentSessionsByPaneKey: {} as Record<
      string,
      { paneKey: string; tabId?: string; worktreeId: string }
    >
  },
  exemptTabIds: new Set<string>(),
  exemptSelectCalls: 0,
  coldParkSelectCalls: 0,
  /** Toggled to churn the park verdict the way the crash cluster does. null uses the real coverage check. */
  watcherCoverage: true as boolean | null
}))

// Keyed hooks subscribe through subscribeKeys. Writes are re-rendered explicitly by each test, so the
// subscription itself is a no-op; the parking owner is driven by commitStoreWrite below.
vi.mock('../../store', () => ({
  useAppStore: Object.assign(
    (selector: (state: unknown) => unknown) => selector(mocks.storeState),
    {
      getState: () => mocks.storeState,
      getInitialState: () => mocks.storeState,
      subscribe: () => () => {},
      subscribeKeys: () => () => {}
    }
  )
}))

vi.mock('./parking/retention/terminal-hidden-view-parking', async (importOriginal) => {
  const actual = await importOriginal<{
    selectColdParkedTerminalTabs: typeof selectColdParkedTerminalTabs
  }>()
  return {
    ...actual,
    selectColdParkedTerminalTabs: (
      args: Parameters<typeof actual.selectColdParkedTerminalTabs>[0]
    ) => {
      mocks.coldParkSelectCalls += 1
      return actual.selectColdParkedTerminalTabs(args)
    }
  }
})

vi.mock('./parking/retention/terminal-eviction-exempt-tabs', () => ({
  selectEvictionExemptTerminalTabIds: (_worktreeId: string, tabs: readonly { id: string }[]) => {
    mocks.exemptSelectCalls += 1
    return new Set(tabs.filter((tab) => mocks.exemptTabIds.has(tab.id)).map((tab) => tab.id))
  },
  selectEvictionExemptTerminalTabLayoutKey: (
    state: typeof mocks.storeState,
    tabs: readonly { id: string }[]
  ) =>
    tabs
      .map(
        (tab) => `${tab.id}=${JSON.stringify(state.terminalLayoutsByTabId[tab.id]?.ptyIdsByLeafId)}`
      )
      .join('|')
}))

// The hook and withhold step import coverage from parked-terminal-tab-coverage, not the watcher module.
vi.mock('./parking/output-watchers/parked-terminal-tab-coverage', async (importOriginal) => {
  const actual = await importOriginal<typeof ParkedTabCoverage>()
  return {
    ...actual,
    canWatcherCoverParkedTerminalTab: (
      worktreeId: string,
      tab: Parameters<typeof actual.canWatcherCoverParkedTerminalTab>[1]
    ) => mocks.watcherCoverage ?? actual.canWatcherCoverParkedTerminalTab(worktreeId, tab)
  }
})

vi.mock('./parking/output-watchers/terminal-parked-tab-watchers', () => ({
  disposeParkedTerminalWatchersForWorktree: vi.fn(),
  syncParkedTerminalTabWatchers: vi.fn()
}))

vi.mock('../../diagnostics/crash-reporting/crash-breadcrumb-recorder', () => ({
  recordRendererCrashBreadcrumb: vi.fn()
}))

import {
  TERMINAL_TAB_COLD_PARK_DELAY_MS,
  TERMINAL_TAB_HOT_RETAIN_MS
} from './parking/retention/terminal-hidden-view-parking'
import {
  TERMINAL_TAB_PARK_FLIP_BURST_LIMIT,
  TERMINAL_TAB_PARK_FLIP_BURST_WINDOW_MS,
  TERMINAL_TAB_PARK_FLIP_WINDOW_MS
} from './parking/verdict/terminal-park-verdict-flip-telemetry'
import { BACKGROUND_WORKTREE_MEASURE_WINDOW_MS } from '../terminal/workspace-mounting/background-terminal-worktree-visibility'
import {
  clearTerminalProviderSnapshotCapabilities,
  synchronizeTerminalProviderSnapshotCapabilities
} from '../terminal/provider-snapshots/terminal-provider-snapshot-capability'
import { queueTerminalPaneSplitRequest } from './layout/split/terminal-pane-split-request-routing'
import { useTerminalTabColdParking } from './parking/lifecycle/use-terminal-tab-cold-parking'
import { installTerminalParkingInputs } from '@/store/terminals/parking/terminal-parking-input-transitions'

const WORKTREE_ID = 'wt-1'
const TAB_1_LEAF_ID = '11111111-1111-4111-8111-111111111111'
const TAB_2_LEAF_ID = '22222222-2222-4222-8222-222222222222'

function terminalTab(id: string): TerminalTab {
  return { id, ptyId: `${WORKTREE_ID}@@session-${id}` } as TerminalTab
}

// One valid terminal leaf bound to the tab's live PTY: coverage needs a pane, and a pane needs a leaf.
function singleLeafLayout(leafId: string, ptyId: string) {
  return {
    root: { type: 'leaf' as const, leafId },
    activeLeafId: leafId,
    expandedLeafId: null,
    ptyIdsByLeafId: { [leafId]: ptyId }
  }
}

// The production owner is installed on the store and accepts every store write. The fake store
// exposes that same seam, so a capability change maps PTY -> tab -> workspace through accepted state.
const parkingStore = {
  getState: () => mocks.storeState,
  subscribe: (listener: (state: unknown, previous: unknown) => void) => {
    mocks.parkingListeners.add(listener)
    return () => {
      mocks.parkingListeners.delete(listener)
    }
  }
}
// SAFETY: the fake store implements only the getState/subscribe seam the owner reads.
// oxlint-disable-next-line typescript/consistent-type-assertions
const installParkingOwner = () => installTerminalParkingInputs(parkingStore as never)

function commitStoreWrite(patch: Partial<typeof mocks.storeState>): void {
  const previous = { ...mocks.storeState }
  Object.assign(mocks.storeState, patch)
  // Snapshot first: a listener may unsubscribe while this loop runs.
  const listeners = Array.from(mocks.parkingListeners)
  for (const listener of listeners) {
    listener(mocks.storeState, previous)
  }
}

function hookArgs(shouldMeasureHiddenWorktree: boolean) {
  return {
    worktreeId: WORKTREE_ID,
    terminalTabs: [terminalTab('tab-1'), terminalTab('tab-2')],
    assignments: new Map<string, { groupId: string; isActiveInGroup: boolean }>(),
    isWorktreeActive: false,
    activeTerminalTabId: null as string | null,
    coldParkTerminalPanes: false,
    shouldMeasureHiddenWorktree,
    activityTerminalPortals: [],
    parkedEquivalentMountTabIds: null
  }
}

describe('useTerminalTabColdParking measure-clock contract', () => {
  let uninstallParkingOwner: () => void = () => {}

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(1_000_000)
    mocks.coldParkSelectCalls = 0
    clearTerminalProviderSnapshotCapabilities()
    uninstallParkingOwner = installParkingOwner()
    // Live PTYs in the store are what makes a tab spawn-settled and parkable, as in production.
    commitStoreWrite({
      tabsByWorktree: { [WORKTREE_ID]: [terminalTab('tab-1'), terminalTab('tab-2')] },
      ptyIdsByTabId: {
        'tab-1': [`${WORKTREE_ID}@@session-tab-1`],
        'tab-2': [`${WORKTREE_ID}@@session-tab-2`]
      },
      terminalLayoutsByTabId: {
        'tab-1': singleLeafLayout(TAB_1_LEAF_ID, `${WORKTREE_ID}@@session-tab-1`),
        'tab-2': singleLeafLayout(TAB_2_LEAF_ID, `${WORKTREE_ID}@@session-tab-2`)
      }
    })
  })

  afterEach(() => {
    // Clearing the accepted tabs retires their PTY membership before the next test.
    commitStoreWrite({ tabsByWorktree: {}, terminalLayoutsByTabId: {}, ptyIdsByTabId: {} })
    uninstallParkingOwner()
    vi.useRealTimers()
    mocks.exemptTabIds = new Set()
    mocks.exemptSelectCalls = 0
    mocks.watcherCoverage = true
    mocks.storeState.sleepingAgentSessionsByPaneKey = {}
    mocks.storeState.runtimeStatusByEnvironmentId = new Map()
  })

  // Why: leaving a worktree gives every tab the same hidden time.
  it('exempts the tab the worktree was left on when every tab hides in one pass', () => {
    const assignments = new Map([
      ['tab-1', { groupId: 'group-1', isActiveInGroup: false }],
      ['tab-2', { groupId: 'group-1', isActiveInGroup: true }]
    ])
    const { result, rerender } = renderHook(
      (args: ReturnType<typeof hookArgs> & { isWorktreeActive: boolean }) =>
        useTerminalTabColdParking(args),
      {
        initialProps: {
          ...hookArgs(false),
          assignments,
          isWorktreeActive: true,
          activeTerminalTabId: 'tab-2'
        }
      }
    )
    expect(result.current.size).toBe(0)

    act(() => {
      rerender({
        ...hookArgs(false),
        assignments,
        isWorktreeActive: false,
        activeTerminalTabId: 'tab-2'
      })
    })
    act(() => {
      vi.advanceTimersByTime(TERMINAL_TAB_HOT_RETAIN_MS + 1)
    })

    expect(result.current).toEqual(new Set(['tab-1']))
  })

  it('parks a past-deadline tab when its watcher snapshot capability becomes available', async () => {
    // Real coverage check: no snapshot capability yet, so the tab is not watcher-covered.
    mocks.watcherCoverage = null
    commitStoreWrite({
      tabsByWorktree: { [WORKTREE_ID]: [terminalTab('tab-1'), terminalTab('tab-2')] }
    })
    const assignments = new Map([
      ['tab-1', { groupId: 'group-1', isActiveInGroup: false }],
      ['tab-2', { groupId: 'group-1', isActiveInGroup: true }]
    ])
    const args = {
      ...hookArgs(false),
      assignments,
      isWorktreeActive: true,
      activeTerminalTabId: 'tab-2'
    }
    const { result, rerender } = renderHook(useTerminalTabColdParking, { initialProps: args })
    rerender({ ...args, isWorktreeActive: false })
    act(() => vi.advanceTimersByTime(TERMINAL_TAB_HOT_RETAIN_MS + 1))
    expect(result.current).toEqual(new Set())

    await act(async () => {
      await synchronizeTerminalProviderSnapshotCapabilities(['wt-1@@session-tab-1'], async (ids) =>
        ids.map((id) => ({ id, authoritative: true }))
      )
    })
    expect(result.current).toEqual(new Set(['tab-1']))
  })

  it('starts coverage for a deferred folder tab when snapshot capability becomes available', async () => {
    mocks.watcherCoverage = null
    const folderId = 'folder:folder-1'
    const folderPtyId = `${folderId}@@session-tab-1`
    commitStoreWrite({
      tabsByWorktree: {
        [folderId]: [{ ...terminalTab('tab-1'), ptyId: folderPtyId }]
      },
      ptyIdsByTabId: { 'tab-1': [folderPtyId] },
      terminalLayoutsByTabId: { 'tab-1': singleLeafLayout(TAB_1_LEAF_ID, folderPtyId) }
    })
    const args = {
      ...hookArgs(false),
      worktreeId: folderId,
      terminalTabs: [{ ...terminalTab('tab-1'), ptyId: `${folderId}@@session-tab-1` }],
      assignments: new Map([['tab-1', { groupId: 'group-1', isActiveInGroup: true }]]),
      isWorktreeActive: true,
      activeTerminalTabId: 'tab-1',
      // The overlay layer derives this from the deferred mount set; the hook takes the derived set.
      parkedEquivalentMountTabIds: new Set(['tab-1'])
    }
    const { result } = renderHook(() => useTerminalTabColdParking(args))
    expect(result.current).toEqual(new Set())

    await act(async () => {
      await synchronizeTerminalProviderSnapshotCapabilities(
        [`${folderId}@@session-tab-1`],
        async (ids) => ids.map((id) => ({ id, authoritative: true }))
      )
    })
    expect(result.current).toEqual(new Set(['tab-1']))
  })

  it('records focused split changes when the visible tab set does not change', () => {
    const assignments = new Map([
      ['tab-1', { groupId: 'group-1', isActiveInGroup: true }],
      ['tab-2', { groupId: 'group-2', isActiveInGroup: true }]
    ])
    const { result, rerender } = renderHook(
      (
        args: ReturnType<typeof hookArgs> & {
          activeTerminalTabId: string | null
          isWorktreeActive: boolean
        }
      ) => useTerminalTabColdParking(args),
      {
        initialProps: {
          ...hookArgs(false),
          assignments,
          isWorktreeActive: true,
          activeTerminalTabId: 'tab-1'
        }
      }
    )

    act(() => {
      rerender({
        ...hookArgs(false),
        assignments,
        isWorktreeActive: true,
        activeTerminalTabId: 'tab-2'
      })
    })
    act(() => {
      rerender({
        ...hookArgs(false),
        assignments,
        isWorktreeActive: false,
        activeTerminalTabId: 'tab-2'
      })
    })
    act(() => {
      vi.advanceTimersByTime(TERMINAL_TAB_HOT_RETAIN_MS + 1)
    })

    expect(result.current).toEqual(new Set(['tab-1']))
  })

  it('parks paired-runtime tabs only when their exact host advertises restore', () => {
    const environmentId = 'paired-env'
    const remoteArgs = {
      ...hookArgs(false),
      terminalTabs: [
        { ...terminalTab('tab-1'), ptyId: `remote:${environmentId}@@term-1` },
        { ...terminalTab('tab-2'), ptyId: `remote:${environmentId}@@term-2` }
      ]
    }
    for (const [advertisedEnvironmentId, expected] of [
      [environmentId, new Set(['tab-2'])],
      ['other-env', new Set()]
    ] as const) {
      mocks.storeState.runtimeStatusByEnvironmentId = new Map([
        [advertisedEnvironmentId, { status: { capabilities: ['terminal.paired-parking.v1'] } }]
      ])
      const { result, unmount } = renderHook(() => useTerminalTabColdParking(remoteArgs))

      act(() => {
        vi.advanceTimersByTime(TERMINAL_TAB_HOT_RETAIN_MS + 1)
      })

      expect(result.current).toEqual(expected)
      unmount()
    }
  })

  it('skips parking scans for capability-equivalent status writes and scans membership changes', () => {
    const args = hookArgs(false)
    mocks.storeState.runtimeStatusByEnvironmentId = new Map([
      ['runtime-a', { status: { capabilities: ['terminal.multiplex.v1'], runtimeId: 'peer-a' } }]
    ])
    const { rerender } = renderHook(
      (props: ReturnType<typeof hookArgs>) => useTerminalTabColdParking(props),
      { initialProps: args }
    )
    const initialSelectCalls = mocks.coldParkSelectCalls

    mocks.storeState.runtimeStatusByEnvironmentId = new Map([
      [
        'runtime-a',
        {
          status: {
            capabilities: ['terminal.multiplex.v1'],
            runtimeId: 'peer-a-reconnected',
            appVersion: '1.5.0'
          }
        }
      ]
    ])
    act(() => {
      rerender(args)
    })
    expect(mocks.coldParkSelectCalls).toBe(initialSelectCalls)

    mocks.storeState.runtimeStatusByEnvironmentId = new Map([
      [
        'runtime-a',
        {
          status: {
            capabilities: ['terminal.multiplex.v1', 'terminal.paired-parking.v1'],
            runtimeId: 'peer-a-reconnected'
          }
        }
      ]
    ])
    act(() => {
      rerender(args)
    })
    expect(mocks.coldParkSelectCalls).toBe(initialSelectCalls + 1)
  })

  // After damping, expired hysteresis leaves pin expiry as the only wakeup; missing it retains the pane indefinitely.
  it('re-parks a damped tab once the pin expires with no other store change', () => {
    const { result, rerender } = renderHook(
      (args: ReturnType<typeof hookArgs>) => useTerminalTabColdParking(args),
      { initialProps: hookArgs(false) }
    )
    act(() => {
      vi.advanceTimersByTime(TERMINAL_TAB_HOT_RETAIN_MS + 1)
    })
    expect(result.current).toEqual(new Set(['tab-2']))

    // Freeze time so every coverage flip lands within the damping burst window.
    for (let flip = 0; flip <= TERMINAL_TAB_PARK_FLIP_BURST_LIMIT + 1; flip += 1) {
      mocks.watcherCoverage = flip % 2 === 1
      act(() => {
        rerender(hookArgs(false))
      })
    }
    mocks.watcherCoverage = true
    act(() => {
      rerender(hookArgs(false))
    })
    expect(result.current.size).toBe(0)

    act(() => {
      vi.advanceTimersByTime(TERMINAL_TAB_PARK_FLIP_WINDOW_MS)
    })
    expect(result.current).toEqual(new Set(['tab-2']))
  })

  // Preserve hiddenSince through measurement, then grant cooldown to prevent immediate re-park.
  it('preserves tab hiddenSince through a measure window and re-parks only after the cool-down', () => {
    const { result, rerender } = renderHook(
      (args: ReturnType<typeof hookArgs>) => useTerminalTabColdParking(args),
      { initialProps: hookArgs(false) }
    )
    expect(result.current.size).toBe(0)

    act(() => {
      vi.advanceTimersByTime(TERMINAL_TAB_HOT_RETAIN_MS + 1)
    })
    expect(result.current).toEqual(new Set(['tab-2']))

    act(() => {
      rerender(hookArgs(true))
    })
    expect(result.current.size).toBe(0)
    act(() => {
      vi.advanceTimersByTime(3_000)
      rerender(hookArgs(false))
    })

    expect(result.current.size).toBe(0)
    act(() => {
      vi.advanceTimersByTime(TERMINAL_TAB_COLD_PARK_DELAY_MS - 1)
    })
    expect(result.current.size).toBe(0)

    // Re-parking after cooldown proves measurement preserved the hidden clock instead of restarting hot retention.
    act(() => {
      vi.advanceTimersByTime(2)
    })
    expect(result.current).toEqual(new Set(['tab-2']))
  })

  it('temporarily unparks only the exact target of a queued runtime split', () => {
    const args = { ...hookArgs(false), coldParkTerminalPanes: true }
    const { result } = renderHook(() => useTerminalTabColdParking(args))
    expect(result.current).toEqual(new Set(['tab-1', 'tab-2']))

    act(() => {
      queueTerminalPaneSplitRequest({
        tabId: 'tab-2',
        paneRuntimeId: 9,
        direction: 'vertical'
      })
    })
    expect(result.current).toEqual(new Set(['tab-1']))

    act(() => {
      vi.advanceTimersByTime(BACKGROUND_WORKTREE_MEASURE_WINDOW_MS)
    })
    expect(result.current).toEqual(new Set(['tab-1', 'tab-2']))
  })

  // Visible worktrees end measurement without owing hidden tabs a cooldown.
  it('clears the post-measure cool-down when the worktree becomes visible', () => {
    const { result, rerender } = renderHook(
      (args: ReturnType<typeof hookArgs>) => useTerminalTabColdParking(args),
      { initialProps: hookArgs(false) }
    )

    act(() => {
      vi.advanceTimersByTime(TERMINAL_TAB_HOT_RETAIN_MS + 1)
    })
    expect(result.current).toEqual(new Set(['tab-2']))

    act(() => {
      rerender(hookArgs(true))
    })
    expect(result.current.size).toBe(0)

    act(() => {
      vi.advanceTimersByTime(3_000)
      rerender({ ...hookArgs(false), isWorktreeActive: true })
    })
    expect(result.current).toEqual(new Set(['tab-2']))
  })

  // Force-park exemptions must retain unrestorable live shells; remounting would orphan them.
  it('keeps eviction-exempt tabs mounted when the worktree is force-parked', () => {
    mocks.exemptTabIds = new Set(['tab-1'])
    const { result, rerender } = renderHook(
      (args: ReturnType<typeof hookArgs> & { isForceParked: boolean }) =>
        useTerminalTabColdParking(args),
      { initialProps: { ...hookArgs(false), coldParkTerminalPanes: true, isForceParked: true } }
    )
    expect(result.current).toEqual(new Set(['tab-2']))

    // Ordinary parks contain no exempt tabs, so both may evict.
    act(() => {
      rerender({ ...hookArgs(false), coldParkTerminalPanes: true, isForceParked: false })
    })
    expect(result.current).toEqual(new Set(['tab-1', 'tab-2']))
  })

  // Splits update layout PTYs without changing terminalTabs; that must invalidate exemption memoization.
  it('re-resolves exemptions when only the layout PTYs change', () => {
    commitStoreWrite({
      tabsByWorktree: { [WORKTREE_ID]: [terminalTab('tab-1'), terminalTab('tab-2')] }
    })
    const stableArgs = { ...hookArgs(false), coldParkTerminalPanes: true, isForceParked: true }
    const { result, rerender } = renderHook(
      (args: typeof stableArgs) => useTerminalTabColdParking(args),
      { initialProps: stableArgs }
    )
    expect(result.current).toEqual(new Set(['tab-1', 'tab-2']))

    mocks.exemptTabIds = new Set(['tab-1'])
    act(() => {
      rerender(stableArgs)
    })
    expect(result.current).toEqual(new Set(['tab-1', 'tab-2']))

    // A layout write goes through the accepted owner, which marks the workspace dirty for the exemption memo.
    commitStoreWrite({
      terminalLayoutsByTabId: {
        'tab-1': { ptyIdsByLeafId: { 'leaf-2': 'pty-local-detached' } }
      }
    })
    act(() => {
      rerender(stableArgs)
    })
    expect(result.current).toEqual(new Set(['tab-2']))
  })

  it('re-resolves force-park exemptions when snapshot coverage becomes authoritative', async () => {
    commitStoreWrite({
      tabsByWorktree: { [WORKTREE_ID]: [terminalTab('tab-1'), terminalTab('tab-2')] }
    })
    mocks.exemptTabIds = new Set(['tab-1'])
    const args = { ...hookArgs(false), coldParkTerminalPanes: true, isForceParked: true }
    const { result } = renderHook(() => useTerminalTabColdParking(args))
    expect(result.current).toEqual(new Set(['tab-2']))
    const before = mocks.exemptSelectCalls

    mocks.exemptTabIds.clear()
    await act(async () => {
      await synchronizeTerminalProviderSnapshotCapabilities(['wt-1@@session-tab-1'], async (ids) =>
        ids.map((id) => ({ id, authoritative: true }))
      )
    })

    expect(mocks.exemptSelectCalls).toBeGreaterThan(before)
    expect(result.current).toEqual(new Set(['tab-1', 'tab-2']))
  })

  // Why: resolving an exemption re-reads the store and walks the layout tree per
  // tab, so an unrelated re-render must not repeat that work.
  it('resolves eviction exemptions once per force-park input change', () => {
    mocks.exemptTabIds = new Set(['tab-1'])
    const stableArgs = { ...hookArgs(false), coldParkTerminalPanes: true, isForceParked: true }
    const { result, rerender } = renderHook(
      (args: typeof stableArgs) => useTerminalTabColdParking(args),
      { initialProps: stableArgs }
    )
    expect(result.current).toEqual(new Set(['tab-2']))
    const callsAfterFirstRender = mocks.exemptSelectCalls

    act(() => {
      rerender({ ...stableArgs, isWorktreeActive: false })
    })
    expect(mocks.exemptSelectCalls).toBe(callsAfterFirstRender)
    expect(result.current).toEqual(new Set(['tab-2']))
  })

  // Per-tab parking would strand a sleeping agent’s cold restore until reveal.
  it('unparks a per-tab-parked pane once it owns a sleeping-session record', () => {
    const { result, rerender } = renderHook(
      (args: ReturnType<typeof hookArgs>) => useTerminalTabColdParking(args),
      { initialProps: hookArgs(false) }
    )

    act(() => {
      vi.advanceTimersByTime(TERMINAL_TAB_HOT_RETAIN_MS + 1)
    })
    expect(result.current).toEqual(new Set(['tab-2']))

    mocks.storeState.sleepingAgentSessionsByPaneKey = {
      'tab-2:22222222-2222-4222-8222-222222222222': {
        paneKey: 'tab-2:22222222-2222-4222-8222-222222222222',
        tabId: 'tab-2',
        worktreeId: WORKTREE_ID
      }
    }
    act(() => {
      // Advance fake time so ordinary rerenders do not appear as burst oscillation.
      vi.advanceTimersByTime(TERMINAL_TAB_PARK_FLIP_BURST_WINDOW_MS)
      rerender(hookArgs(false))
    })
    expect(result.current.size).toBe(0)

    mocks.storeState.sleepingAgentSessionsByPaneKey = {
      'tab-2:22222222-2222-4222-8222-222222222222': {
        paneKey: 'tab-2:22222222-2222-4222-8222-222222222222',
        tabId: 'tab-2',
        worktreeId: 'other-worktree'
      }
    }
    act(() => {
      vi.advanceTimersByTime(TERMINAL_TAB_PARK_FLIP_BURST_WINDOW_MS)
      rerender(hookArgs(false))
    })
    expect(result.current).toEqual(new Set(['tab-2']))
  })

  it('does not exempt a tab from a truncated malformed pane key', () => {
    const { result, rerender } = renderHook(
      (args: ReturnType<typeof hookArgs>) => useTerminalTabColdParking(args),
      { initialProps: hookArgs(false) }
    )
    act(() => {
      vi.advanceTimersByTime(TERMINAL_TAB_HOT_RETAIN_MS + 1)
    })
    expect(result.current).toEqual(new Set(['tab-2']))

    mocks.storeState.sleepingAgentSessionsByPaneKey = {
      'tab-2x': {
        paneKey: 'tab-2x',
        worktreeId: WORKTREE_ID
      }
    }
    act(() => {
      rerender(hookArgs(false))
    })

    expect(result.current).toEqual(new Set(['tab-2']))
  })

  // Passive-completed sessions never auto-resume and must not retain hidden panes indefinitely.
})
