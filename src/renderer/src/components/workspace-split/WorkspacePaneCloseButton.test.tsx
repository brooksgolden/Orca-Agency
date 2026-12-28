// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { Tab, TabGroup } from '../../../../shared/workspace-layout/tab-groups/tab-types'
import type { Worktree } from '../../../../shared/worktree/types'

const mocks = vi.hoisted(() => {
  const state = {
    workspaceSplitGroups: [],
    groupsByWorktree: {} as Record<string, Pick<TabGroup, 'id' | 'tabOrder' | 'activeTabId'>[]>,
    unifiedTabsByWorktree: {} as Record<
      string,
      Pick<Tab, 'contentType' | 'id' | 'groupId' | 'entityId' | 'label'>[]
    >,
    getKnownWorktreeById: vi.fn(
      () => ({ id: 'wt-1', displayName: 'Source' }) satisfies Pick<Worktree, 'id' | 'displayName'>
    ),
    ensureWorktreeRootGroup: vi.fn(),
    moveTerminalTabsToWorkspace: vi.fn(
      (
        _ids: readonly string[],
        _destination: string,
        _options?: { onAccepted?: (ids: string[]) => void; onRefused?: (ids: string[]) => void }
      ) => true
    ),
    activateTab: vi.fn(),
    updateWorktreeMeta: vi.fn().mockResolvedValue({ ok: true }),
    setActiveWorktree: vi.fn(),
    unsplitWorkspace: vi.fn(),
    mergeGroupIntoSibling: vi.fn(),
    reconcileWorkspaceSurfaceGroups: vi.fn()
  }
  const useAppStore = (selector: (value: typeof state) => unknown): unknown => selector(state)
  useAppStore.getState = () => state
  return {
    confirm: vi.fn(),
    createSeparateChatWorkspace: vi.fn().mockResolvedValue({ id: 'detached' }),
    discardEmptyChatWorkspace: vi.fn().mockResolvedValue(undefined),
    setChatFolder: vi.fn().mockResolvedValue(undefined),
    toastError: vi.fn(),
    rows: [] as { tabId: string; hostId: string; title: string; worktree: { id: string } }[],
    activateWorkspace: vi.fn(() => true),
    setWorkspaceChatsCompleted: vi.fn().mockResolvedValue(undefined),
    isSplit: false,
    useAppStore
  }
})

vi.mock('@/store', () => ({ useAppStore: mocks.useAppStore }))
vi.mock('@/components/dismiss/confirmation/confirmation-dialog-context', () => ({
  useConfirmationDialog: () => mocks.confirm
}))
vi.mock('@/components/sidebar/chat-sidebar-preferences', () => ({
  setWorkspaceChatsCompleted: mocks.setWorkspaceChatsCompleted,
  setChatFolder: mocks.setChatFolder
}))
vi.mock('sonner', () => ({ toast: { error: mocks.toastError } }))
vi.mock('@/lib/workspace/activation/worktree-activation', () => ({
  activateAndRevealWorkspace: mocks.activateWorkspace
}))
vi.mock('@/lib/workspace/ownership/connection-owner-resolution', () => ({
  getConnectionIdFromState: () => null
}))
vi.mock('../sidebar/chat-sidebar-rows', () => ({
  buildChatSidebarRowsForHost: () => mocks.rows
}))
vi.mock('../sidebar/chat-sidebar-detach', () => ({
  createSeparateChatWorkspace: mocks.createSeparateChatWorkspace,
  discardEmptyChatWorkspace: mocks.discardEmptyChatWorkspace
}))
vi.mock('@/lib/workspace-split-layout', () => ({
  findWorkspaceSplitGroup: () => (mocks.isSplit ? { layout: {} } : null),
  findWorkspaceSplitPartner: () => (mocks.isSplit ? 'wt-partner' : null)
}))

import { WorkspacePaneCloseButton } from './WorkspacePaneCloseButton'

function renderButton(groupId?: string): void {
  render(
    <TooltipProvider>
      <WorkspacePaneCloseButton worktreeId="wt-1" groupId={groupId} />
    </TooltipProvider>
  )
}

describe('workspace close confirmation', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.isSplit = false
    mocks.rows = []
    mocks.useAppStore.getState().groupsByWorktree = {}
    mocks.useAppStore.getState().unifiedTabsByWorktree = {}
    mocks.confirm.mockReset()
    mocks.useAppStore.getState().updateWorktreeMeta.mockClear()
    mocks.setWorkspaceChatsCompleted.mockClear()
    mocks.useAppStore.getState().setActiveWorktree.mockClear()
    mocks.useAppStore.getState().unsplitWorkspace.mockClear()
  })

  afterEach(cleanup)

  it('marks the workspace Done and removes an unsplit workspace from the active window on Yes', async () => {
    mocks.confirm.mockResolvedValue(true)
    renderButton()

    fireEvent.click(screen.getByRole('button', { name: 'Close workspace' }))

    await waitFor(() =>
      expect(mocks.useAppStore.getState().updateWorktreeMeta).toHaveBeenCalledWith('wt-1', {
        workspaceStatus: 'completed'
      })
    )
    expect(mocks.confirm).toHaveBeenCalledWith(
      expect.objectContaining({ confirmLabel: 'Yes', cancelLabel: 'No' })
    )
    expect(mocks.setWorkspaceChatsCompleted).toHaveBeenCalledWith('wt-1', true)
    expect(mocks.useAppStore.getState().setActiveWorktree).toHaveBeenCalledWith(null)
  })

  it('removes an unsplit workspace from the active window on No without marking it Done', async () => {
    mocks.confirm.mockImplementation(async (options: { onCancelClicked?: () => void }) => {
      options.onCancelClicked?.()
      return false
    })
    renderButton()

    fireEvent.click(screen.getByRole('button', { name: 'Close workspace' }))

    await waitFor(() =>
      expect(mocks.useAppStore.getState().setActiveWorktree).toHaveBeenCalledWith(null)
    )
    expect(mocks.useAppStore.getState().updateWorktreeMeta).not.toHaveBeenCalled()
    expect(mocks.setWorkspaceChatsCompleted).not.toHaveBeenCalled()
  })

  it('moves all running terminal tabs from just the clicked pane without opening a dialog', async () => {
    const state = mocks.useAppStore.getState()
    state.groupsByWorktree = {
      'wt-1': [
        { id: 'other', tabOrder: ['sibling'], activeTabId: 'sibling' },
        { id: 'split-pane', tabOrder: ['first', 'second'], activeTabId: 'first' }
      ]
    }
    state.unifiedTabsByWorktree = {
      'wt-1': [
        {
          id: 'sibling',
          entityId: 'pty-0',
          groupId: 'other',
          contentType: 'terminal',
          label: 'Other'
        },
        {
          id: 'first',
          entityId: 'pty-1',
          groupId: 'split-pane',
          contentType: 'terminal',
          label: 'First'
        },
        {
          id: 'second',
          entityId: 'pty-2',
          groupId: 'split-pane',
          contentType: 'terminal',
          label: 'Second'
        }
      ]
    }
    renderButton('split-pane')

    fireEvent.click(screen.getByRole('button', { name: 'Remove pane from split' }))

    await waitFor(() =>
      expect(state.moveTerminalTabsToWorkspace).toHaveBeenCalledWith(
        ['first', 'second'],
        'detached',
        expect.objectContaining({
          onAccepted: expect.any(Function),
          onRefused: expect.any(Function)
        })
      )
    )
    expect(mocks.confirm).not.toHaveBeenCalled()
    expect(mocks.activateWorkspace).not.toHaveBeenCalled()
  })

  function seedSplitPane(): void {
    mocks.rows = [{ tabId: 'pty-1', hostId: 'local', title: 'First', worktree: { id: 'wt-1' } }]
    const state = mocks.useAppStore.getState()
    state.groupsByWorktree = {
      'wt-1': [
        { id: 'other', tabOrder: ['sibling'], activeTabId: 'sibling' },
        { id: 'split-pane', tabOrder: ['first'], activeTabId: 'first' }
      ]
    }
    state.unifiedTabsByWorktree = {
      'wt-1': [
        {
          id: 'sibling',
          entityId: 'pty-0',
          groupId: 'other',
          contentType: 'terminal',
          label: 'Other'
        },
        {
          id: 'first',
          entityId: 'pty-1',
          groupId: 'split-pane',
          contentType: 'terminal',
          label: 'First'
        }
      ]
    }
  }

  it('does not activate or file a pane whose move was refused, and discards its new workspace once', async () => {
    seedSplitPane()
    mocks.useAppStore
      .getState()
      .moveTerminalTabsToWorkspace.mockImplementationOnce(
        (
          ids: readonly string[],
          _destination: string,
          options?: { onRefused?: (ids: string[]) => void }
        ) => {
          queueMicrotask(() => options?.onRefused?.([...ids]))
          return true
        }
      )
    renderButton('split-pane')

    fireEvent.click(screen.getByRole('button', { name: 'Remove pane from split' }))

    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledTimes(1))
    expect(mocks.useAppStore.getState().activateTab).not.toHaveBeenCalled()
    expect(mocks.activateWorkspace).not.toHaveBeenCalled()
    expect(mocks.setChatFolder).not.toHaveBeenCalled()
    expect(mocks.discardEmptyChatWorkspace).toHaveBeenCalledTimes(1)
    expect(mocks.discardEmptyChatWorkspace).toHaveBeenCalledWith({ id: 'detached' })
  })

  it('discards the new workspace once when the store returns false without a reply', async () => {
    seedSplitPane()
    mocks.useAppStore.getState().moveTerminalTabsToWorkspace.mockImplementationOnce(() => false)
    renderButton('split-pane')

    fireEvent.click(screen.getByRole('button', { name: 'Remove pane from split' }))

    await waitFor(() => expect(mocks.discardEmptyChatWorkspace).toHaveBeenCalledTimes(1))
    expect(mocks.useAppStore.getState().activateTab).not.toHaveBeenCalled()
    expect(mocks.setChatFolder).not.toHaveBeenCalled()
    expect(mocks.toastError).toHaveBeenCalledTimes(1)
  })

  it('activates and files the pane only after main accepts the move', async () => {
    seedSplitPane()
    mocks.useAppStore
      .getState()
      .moveTerminalTabsToWorkspace.mockImplementationOnce(
        (
          ids: readonly string[],
          _destination: string,
          options?: { onAccepted?: (ids: string[]) => void }
        ) => {
          queueMicrotask(() => options?.onAccepted?.([...ids]))
          return true
        }
      )
    renderButton('split-pane')

    fireEvent.click(screen.getByRole('button', { name: 'Remove pane from split' }))

    await waitFor(() => expect(mocks.setChatFolder).toHaveBeenCalledTimes(1))
    expect(mocks.useAppStore.getState().activateTab).toHaveBeenCalledWith(
      'first',
      expect.objectContaining({ worktreeId: 'detached' })
    )
    expect(mocks.discardEmptyChatWorkspace).not.toHaveBeenCalled()
  })

  it('removes a split workspace directly and keeps its chats in progress', () => {
    mocks.isSplit = true
    renderButton()

    fireEvent.click(screen.getByRole('button', { name: 'Close workspace' }))

    expect(mocks.useAppStore.getState().unsplitWorkspace).toHaveBeenCalledWith('wt-1')
    expect(mocks.confirm).not.toHaveBeenCalled()
    expect(mocks.useAppStore.getState().updateWorktreeMeta).not.toHaveBeenCalled()
    expect(mocks.setWorkspaceChatsCompleted).not.toHaveBeenCalled()
  })
})
