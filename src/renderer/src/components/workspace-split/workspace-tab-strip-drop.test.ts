import { beforeEach, expect, it, vi } from 'vitest'
import {
  dropTerminalTabIntoWorkspaceStrip,
  type WorkspaceTabStripDrop
} from './workspace-tab-strip-drop'

type Handlers = {
  onAccepted?: () => void
  onRefused?: () => void
  onSettled?: () => void
}

const mocks = vi.hoisted(() => {
  const state = {
    activeWorktreeId: 'source' as string | null,
    unifiedTabsByWorktree: {
      source: [
        { id: 'unified-1', entityId: 'entity-1', contentType: 'terminal', executionHostId: 'local' }
      ],
      target: []
    } as Record<
      string,
      { id: string; entityId: string; contentType: string; executionHostId?: string }[]
    >,
    getKnownWorktreeById: vi.fn(() => ({ id: 'target', displayName: 'Target' })),
    unsplitWorkspace: vi.fn(),
    moveTerminalTabToWorkspace: vi.fn(),
    // Set by a test to make the move accept synchronously, before the call returns.
    syncAccept: false,
    handlers: null as Handlers | null
  }
  state.moveTerminalTabToWorkspace.mockImplementation(
    (_tabId: string, _target: string, handlers: Handlers) => {
      state.handlers = handlers
      if (state.syncAccept) {
        handlers.onAccepted?.()
        handlers.onSettled?.()
      }
      return true
    }
  )
  const useAppStore = (selector: (value: typeof state) => unknown): unknown => selector(state)
  useAppStore.getState = () => state
  return {
    state,
    useAppStore,
    activateAndRevealWorkspace: vi.fn(),
    setChatFolder: vi.fn(),
    rows: [] as { tabId: string; worktree: { id: string }; folderWorktree?: { id: string } }[]
  }
})

vi.mock('@/store', () => ({ useAppStore: mocks.useAppStore }))
vi.mock('@/lib/workspace/activation/worktree-activation', () => ({
  activateAndRevealWorkspace: mocks.activateAndRevealWorkspace
}))
vi.mock('@/lib/workspace/ownership/connection-owner-resolution', () => ({
  getConnectionIdFromState: () => null
}))
vi.mock('../sidebar/chat-sidebar-rows', () => ({
  buildChatSidebarRows: () => mocks.rows
}))
vi.mock('../sidebar/chat-sidebar-preferences', () => ({
  setChatFolder: mocks.setChatFolder
}))

const target: WorkspaceTabStripDrop = {
  targetId: 'target',
  groupId: 'group-target',
  index: 0,
  left: 0,
  top: 0,
  height: 10
}

beforeEach(() => {
  mocks.state.activeWorktreeId = 'source'
  mocks.state.syncAccept = false
  mocks.state.handlers = null
  mocks.state.unsplitWorkspace.mockClear()
  mocks.activateAndRevealWorkspace.mockClear()
  mocks.setChatFolder.mockReset()
  mocks.rows = [{ tabId: 'entity-1', worktree: { id: 'source' } }]
})

it('rejects the drop when the chat-folder filing fails after acceptance', async () => {
  mocks.state.syncAccept = true
  mocks.setChatFolder.mockImplementation(
    () => new Promise((_resolve, reject) => setTimeout(() => reject(new Error('filing failed')), 0))
  )

  await expect(dropTerminalTabIntoWorkspaceStrip('source', 'unified-1', target)).rejects.toThrow(
    'filing failed'
  )
  expect(mocks.activateAndRevealWorkspace).toHaveBeenCalledWith(
    'target',
    expect.objectContaining({ revealInSidebar: false, providesInitialSurface: true })
  )
})

it('skips activation when another workspace is selected before acceptance, but still files the chat', async () => {
  mocks.setChatFolder.mockResolvedValue(undefined)
  const pending = dropTerminalTabIntoWorkspaceStrip('source', 'unified-1', target)
  // The user picks another workspace while the reply is pending.
  mocks.state.activeWorktreeId = 'other'
  mocks.state.handlers?.onAccepted?.()

  await expect(pending).resolves.toBeUndefined()
  expect(mocks.activateAndRevealWorkspace).not.toHaveBeenCalled()
  expect(mocks.setChatFolder).toHaveBeenCalledTimes(1)
})

it('activates the destination when the selection has not changed before acceptance', async () => {
  mocks.setChatFolder.mockResolvedValue(undefined)
  const pending = dropTerminalTabIntoWorkspaceStrip('source', 'unified-1', target)
  mocks.state.handlers?.onAccepted?.()

  await expect(pending).resolves.toBeUndefined()
  expect(mocks.activateAndRevealWorkspace).toHaveBeenCalledWith('target', expect.any(Object))
})
