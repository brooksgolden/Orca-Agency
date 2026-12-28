// @vitest-environment happy-dom
import { acceptedAgentStatuses } from '@/store/slices/agent-status/status-ownership/accepted-agent-statuses'
import type { AgentStatusEntry } from '../../../../shared/agent-status/contracts/agent-status-types'
import { makePaneKey } from '../../../../shared/workspace-layout/stable-pane-id'
import {
  makeRepo as makeGridTestRepo,
  makeWorktree as makeGridTestWorktree
} from '@/components/worktree-jump/worktree-jump-palette-test-fixtures'
import { makeTab as makeGridTestTerminalTab } from '@/store/terminals/testing/terminal-tab.test-fixture'

/**
 * The toolbar re-renders are the page's most expensive constant cost, so this pins the
 * thing that keeps them affordable: an agent-status burst must reach the card whose pane
 * it changes and stop at the toolbar. Each card selects only its own pane's status entry
 * (`session-grid-card-terminal-input.ts`), so a burst that touches no card does not reach
 * the cards at all. The burst below therefore rewrites tab-1's entry with the same state.
 */
import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as ReactVirtual from '@tanstack/react-virtual'
import { act, cleanup, render, screen } from '@testing-library/react'
import { useAppStore } from '@/store'
import SessionsGridPage from './SessionsGridPage'
import { livePtyIdsFor } from './session-grid-test-live-ptys'
import type { TerminalTab } from '../../../../shared/workspace-layout/terminal-tab-types'

vi.mock('@tanstack/react-virtual', async (importOriginal) => ({
  ...(await importOriginal<typeof ReactVirtual>()),
  useVirtualizer: (options: { count: number; estimateSize: (index: number) => number }) => ({
    getVirtualItems: () =>
      Array.from({ length: options.count }, (_, index) => ({
        index,
        key: index,
        start: index * options.estimateSize(index),
        size: options.estimateSize(index)
      })),
    getTotalSize: () => options.count * options.estimateSize(0),
    measure: () => {}
  })
}))

// Two render counters, one on each side of the memo. The view menu renders once per
// toolbar render; the preview renders once per card render.
const renders = vi.hoisted(() => ({ toolbar: 0, cards: 0 }))

vi.mock('./SessionGridViewMenu', () => ({
  SessionGridViewMenu: ({ hiddenCount }: { hiddenCount: number }) => {
    renders.toolbar += 1
    return <div data-testid="mock-view-menu" data-hidden-count={hiddenCount} />
  },
  SessionGridZoomStepper: () => null
}))
vi.mock('../dashboard/terminal-preview/AgentTerminalPreview', () => ({
  AgentTerminalPreview: ({ ptyId }: { ptyId: string }) => {
    renders.cards += 1
    return <div data-testid="mock-terminal-preview" data-pty-id={ptyId} />
  }
}))

const LEAF_1 = '11111111-1111-4111-8111-111111111111'
const LEAF_2 = '22222222-2222-4222-8222-222222222222'
const PANE_1 = makePaneKey('tab-1', LEAF_1)

// Same state every time, so the chip counts stay put while tab-1's card gets a new entry.
function statusEntry(updatedAt: number): AgentStatusEntry {
  return {
    stateHistory: [],
    paneKey: PANE_1,
    state: 'working',
    agentType: 'claude',
    prompt: '',
    updatedAt,
    stateStartedAt: updatedAt
  }
}

function singleLeafLayout(leafId: string, ptyId: string) {
  return {
    root: { type: 'leaf' as const, leafId },
    activeLeafId: leafId,
    expandedLeafId: null,
    ptyIdsByLeafId: { [leafId]: ptyId }
  }
}

function seed(): void {
  const tabsByWorktree: Record<string, TerminalTab[]> = {
    'wt-1': [
      makeGridTestTerminalTab({
        customTitle: null,
        color: null,
        sortOrder: 0,
        id: 'tab-1',
        ptyId: 'pty-1',
        worktreeId: 'wt-1',
        title: 'One',
        createdAt: 1
      }),
      makeGridTestTerminalTab({
        customTitle: null,
        color: null,
        sortOrder: 0,
        id: 'tab-2',
        ptyId: 'pty-2',
        worktreeId: 'wt-1',
        title: 'Two',
        createdAt: 2
      })
    ]
  }
  useAppStore.setState({
    activeView: 'sessions',
    repos: [makeGridTestRepo({ id: 'repo-1', displayName: 'sytio', path: '/code/sytio' })],
    worktreesByRepo: {
      'repo-1': [
        makeGridTestWorktree('grid-fixture', '', {
          path: '',
          id: 'wt-1',
          displayName: 'sytio',
          branch: 'main'
        })
      ]
    },
    tabsByWorktree,
    ptyIdsByTabId: livePtyIdsFor(tabsByWorktree),
    // A card's status lookup needs its pane key, which exists only when its tab has a leaf.
    terminalLayoutsByTabId: {
      'tab-1': singleLeafLayout(LEAF_1, 'pty-1'),
      'tab-2': singleLeafLayout(LEAF_2, 'pty-2')
    },
    folderWorkspaces: [],
    projectGroups: [],
    sessionsGridPreset: '2x2',
    sessionsGridZoom: 1,
    sessionsGridShowEmpty: false,
    sessionsGridFilter: 'all',
    sessionsGridStateFilter: 'all',
    sessionsGridTabOrder: [],
    sessionsGridHiddenTabIds: [],
    agentStatusByPaneKey: acceptedAgentStatuses([[PANE_1, statusEntry(0)]]),
    agentStatusEpoch: 0
  })
}

/** A burst that replaces tab-1's entry (new object, same state) and bumps the epoch. */
function burst(epoch: number): void {
  act(() => {
    useAppStore.setState({
      agentStatusByPaneKey: acceptedAgentStatuses([[PANE_1, statusEntry(epoch)]]),
      agentStatusEpoch: epoch
    })
  })
}

describe('session grid toolbar churn', () => {
  beforeEach(() => {
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      cb(0)
      return 0
    })
    vi.stubGlobal('cancelAnimationFrame', () => {})
    renders.toolbar = 0
    renders.cards = 0
    seed()
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  it('lets a status burst through to the cards and stops it at the toolbar', () => {
    render(<SessionsGridPage />)
    expect(screen.getAllByTestId('mock-terminal-preview')).toHaveLength(2)
    const toolbarBefore = renders.toolbar
    const cardsBefore = renders.cards
    expect(toolbarBefore).toBeGreaterThan(0)

    burst(1)
    burst(2)
    burst(3)

    // The burst really did reach the page — the cards re-rendered through their own
    // subscriptions — so a flat toolbar count is the memo working, not a dead test.
    expect(renders.cards).toBeGreaterThan(cardsBefore)
    expect(renders.toolbar).toBe(toolbarBefore)
  })

  it('still re-renders the toolbar when a count it shows actually changes', () => {
    render(<SessionsGridPage />)
    const toolbarBefore = renders.toolbar

    act(() => useAppStore.getState().toggleSessionsGridHiddenTab('tab-1'))

    expect(renders.toolbar).toBeGreaterThan(toolbarBefore)
    expect(screen.getAllByTestId('mock-terminal-preview')).toHaveLength(1)
    expect(screen.getByTestId('mock-view-menu')).toHaveAttribute('data-hidden-count', '1')
  })
})
