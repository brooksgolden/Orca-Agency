import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createTestStore, seedStore } from '../testing/app-store-test-fixture'
import { makeTab } from '@/store/terminals/testing/terminal-tab.test-fixture'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'

vi.mock('sonner', () => ({
  toast: { info: vi.fn(), success: vi.fn(), error: vi.fn(), warning: vi.fn() }
}))

vi.mock('../../components/terminal-pane/pty-transport/delivery/pty-dispatcher', () => ({
  restorePtyDataHandlersAfterFailedShutdown: vi.fn(),
  unregisterPtyDataHandlers: vi.fn<() => unknown[]>(() => [])
}))

const mockApi = { worktrees: { updateMeta: vi.fn() }, ui: { set: vi.fn() } }
vi.stubGlobal('window', { api: mockApi })
const WORKTREE = 'repo::/tmp/app'

function storeWithTabs(): ReturnType<typeof createTestStore> {
  const store = createTestStore()
  seedStore(store, {
    repos: [{ id: 'repo', path: '/tmp/app', displayName: 'app', badgeColor: '', addedAt: 0 }],
    worktreesByRepo: { repo: [makeWorktree({ id: WORKTREE, repoId: 'repo', path: '/tmp/app' })] },
    tabsByWorktree: {
      [WORKTREE]: [
        makeTab({ id: 'tab-a', worktreeId: WORKTREE }),
        makeTab({ id: 'tab-b', worktreeId: WORKTREE })
      ]
    }
  })
  return store
}

describe('closeTab and the session grid order', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockApi.worktrees.updateMeta.mockResolvedValue({})
  })

  it('drops the closed tab from the global grid order', () => {
    const store = storeWithTabs()
    store.setState({ sessionsGridTabOrder: ['tab-b', 'tab-a', 'other-workspace-tab'] })

    store.getState().closeTab('tab-a')

    expect(store.getState().sessionsGridTabOrder).toEqual(['tab-b', 'other-workspace-tab'])
  })

  it('leaves the order untouched — same reference — when the tab was never ordered', () => {
    const store = storeWithTabs()
    const order = ['other-workspace-tab']
    store.setState({ sessionsGridTabOrder: order })

    store.getState().closeTab('tab-a')

    // An unrelated close must not read as a persisted-UI edit.
    expect(store.getState().sessionsGridTabOrder).toBe(order)
  })
})
