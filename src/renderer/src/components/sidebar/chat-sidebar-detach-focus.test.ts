import { beforeEach, expect, it, vi } from 'vitest'
import { chatRow } from './chat-sidebar-test-fixtures'
import { detachSidebarChat } from './chat-sidebar-detach'
import {
  makeFolderWorkspace,
  makeProjectGroup
} from './workspace-creation/folder/folder-workspace-composer-submit-fixtures'
import type * as NewWorkspaceProjectOptions from '@/lib/workspace/creation/new-workspace-project-options'

type Handlers = { onAccepted?: () => void; onRefused?: () => void; onSettled?: () => void }

const mocks = vi.hoisted(() => {
  const state = {
    activeWorktreeId: 'repo::/clients/Acme' as string | null,
    repos: [] as { id: string; projectGroupId: string }[],
    projectGroups: [] as unknown[],
    unifiedTabsByWorktree: {
      'repo::/clients/Acme': [
        { id: 'unified-a', contentType: 'terminal', entityId: 'a', executionHostId: 'local' }
      ]
    } as Record<
      string,
      { id: string; contentType: string; entityId: string; executionHostId?: string }[]
    >,
    tabsByWorktree: {},
    createFolderWorkspace: vi.fn(),
    createProjectGroup: vi.fn(),
    deleteFolderWorkspace: vi.fn(),
    ensureWorktreeRootGroup: vi.fn(),
    unsplitWorkspace: vi.fn(),
    moveTerminalTabToWorkspace: vi.fn(),
    handlers: null as Handlers | null
  }
  state.moveTerminalTabToWorkspace.mockImplementation(
    (_tabId: string, _target: string, handlers: Handlers) => {
      state.handlers = handlers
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
    toastError: vi.fn()
  }
})

vi.mock('@/store', () => ({ useAppStore: mocks.useAppStore }))
vi.mock('@/lib/workspace/activation/worktree-activation', () => ({
  activateAndRevealWorkspace: mocks.activateAndRevealWorkspace
}))
vi.mock('./chat-sidebar-preferences', () => ({ setChatFolder: mocks.setChatFolder }))
vi.mock('./chat-sidebar-rows', () => ({ buildChatSidebarRows: () => [] }))
vi.mock('sonner', () => ({ toast: { error: mocks.toastError } }))
vi.mock('@/lib/workspace/creation/new-workspace-project-options', async (importOriginal) => ({
  ...(await importOriginal<typeof NewWorkspaceProjectOptions>()),
  getNewWorkspaceProjectGroupHostId: () => 'local'
}))

const group = { ...makeProjectGroup(), id: 'pg-1' }

beforeEach(() => {
  const { state } = mocks
  state.activeWorktreeId = 'repo::/clients/Acme'
  state.repos = [{ id: 'repo', projectGroupId: 'pg-1' }]
  state.projectGroups = [group]
  state.createFolderWorkspace.mockResolvedValue({
    folderWorkspace: makeFolderWorkspace({ name: 'Acme chat', folderPath: '/clients/Acme' })
  })
  state.handlers = null
  mocks.setChatFolder.mockReset().mockResolvedValue(undefined)
  mocks.activateAndRevealWorkspace.mockClear()
})

// Returned inside an object so awaiting the helper does not wait for the detach itself.
async function startDetach(activate: boolean): Promise<{ pending: Promise<string> }> {
  const pending = detachSidebarChat(chatRow(), activate)
  // The move starts after the async workspace creation, so poll for its handlers with a bound.
  for (let i = 0; i < 500 && !mocks.state.handlers; i++) {
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  expect(mocks.state.handlers).not.toBeNull()
  return { pending }
}

it('activates the new workspace when it is still selected at acceptance', async () => {
  const { pending } = await startDetach(true)
  mocks.state.handlers?.onAccepted?.()

  await expect(pending).resolves.toEqual(expect.any(String))
  expect(mocks.activateAndRevealWorkspace).toHaveBeenCalledTimes(1)
})

it('does not steal focus when another workspace is selected before acceptance, but still files the chat', async () => {
  const { pending } = await startDetach(true)
  // The user picks another workspace while the reply is pending.
  mocks.state.activeWorktreeId = 'repo::/clients/Other'
  mocks.state.handlers?.onAccepted?.()

  await expect(pending).resolves.toEqual(expect.any(String))
  expect(mocks.activateAndRevealWorkspace).not.toHaveBeenCalled()
  expect(mocks.setChatFolder).toHaveBeenCalledTimes(1)
})

it('never activates when the caller asked not to, even if selection is unchanged', async () => {
  const { pending } = await startDetach(false)
  mocks.state.handlers?.onAccepted?.()

  await expect(pending).resolves.toEqual(expect.any(String))
  expect(mocks.activateAndRevealWorkspace).not.toHaveBeenCalled()
})
