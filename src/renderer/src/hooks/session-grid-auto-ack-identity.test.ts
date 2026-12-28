import { describe, expect, it } from 'vitest'
import { onScreenWorkspaceIds, resolveAutoAckTabTargets } from '../attention/agent-auto-ack-targets'
import { createTestStore } from '../store/testing/app-store-test-fixture'
import { makeTab } from '@/store/terminals/testing/terminal-tab.test-fixture'

describe('selected grid workspace identity', () => {
  it('keeps the clicked workspace when the sidebar owns a duplicate tab ID', () => {
    const store = createTestStore()
    store.setState({
      activeView: 'sessions',
      activeWorktreeId: 'wt-sidebar',
      activeSessionGridTabId: 'tab-1',
      tabsByWorktree: {
        'wt-sidebar': [makeTab({ id: 'tab-1', worktreeId: 'wt-sidebar' })],
        'wt-card': [makeTab({ id: 'tab-1', worktreeId: 'wt-card' })]
      }
    })
    store.getState().setActiveSessionGridTabId('tab-1', 'wt-card')
    const state = store.getState()
    expect(onScreenWorkspaceIds(state)).toEqual(['wt-card'])
    expect(resolveAutoAckTabTargets(state, { floatingPanelVisible: false })).toEqual([
      {
        tabId: 'tab-1',
        worktreeId: 'wt-card',
        surfaceKind: 'terminal',
        viewOrigin: 'session-grid'
      }
    ])
    expect(
      resolveAutoAckTabTargets(
        {
          ...state,
          tabsByWorktree: {
            'wt-sidebar': state.tabsByWorktree['wt-sidebar']
          }
        },
        { floatingPanelVisible: false }
      )
    ).toEqual([])
    expect(onScreenWorkspaceIds({ ...state, sessionsGridHiddenTabIds: ['tab-1'] })).toEqual([])
    expect(onScreenWorkspaceIds({ ...state, sessionsGridFilter: 'wt-sidebar' })).toEqual([])
  })
})
