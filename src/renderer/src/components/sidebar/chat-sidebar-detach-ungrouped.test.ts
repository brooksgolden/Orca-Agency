import { expect, it, vi } from 'vitest'
import { chatRow, chatWorktree } from './chat-sidebar-test-fixtures'
import { createSeparateChatWorkspace } from './chat-sidebar-detach'
import {
  makeFolderWorkspace,
  makeProjectGroup
} from './workspace-creation/folder/folder-workspace-composer-submit-fixtures'

const mocks = vi.hoisted(() => ({ createFolderWorkspace: vi.fn(), createProjectGroup: vi.fn() }))

vi.mock('@/store', () => ({
  useAppStore: {
    getState: () => ({
      repos: [],
      projectGroups: [],
      createProjectGroup: mocks.createProjectGroup,
      createFolderWorkspace: mocks.createFolderWorkspace
    })
  }
}))

it('uses the current worktree for a saved chat without a folder group', async () => {
  await expect(
    createSeparateChatWorkspace(chatRow(), { useSourceWhenUngrouped: true })
  ).resolves.toEqual(chatWorktree)
  expect(mocks.createFolderWorkspace).not.toHaveBeenCalled()
})

it('keeps separate-workspace drag and detach gated on a folder group', async () => {
  await expect(createSeparateChatWorkspace(chatRow())).rejects.toThrow('This chat needs a folder')
  expect(mocks.createFolderWorkspace).not.toHaveBeenCalled()
})

it('registers the existing local folder when a pane needs a standalone workspace', async () => {
  const row = chatRow()
  const group = { ...makeProjectGroup(), parentPath: row.worktree.path }
  const workspace = makeFolderWorkspace({ folderPath: row.worktree.path, name: row.title })
  mocks.createProjectGroup.mockResolvedValueOnce(group)
  mocks.createFolderWorkspace.mockResolvedValueOnce({ folderWorkspace: workspace })

  await expect(
    createSeparateChatWorkspace(row, { registerSourceFolder: true })
  ).resolves.toMatchObject({
    path: row.worktree.path,
    displayName: row.title
  })
  expect(mocks.createProjectGroup).toHaveBeenCalledWith('Acme', {
    parentPath: row.worktree.path,
    hostId: 'local'
  })
  expect(mocks.createFolderWorkspace).toHaveBeenCalledWith(
    {
      projectGroupId: group.id,
      name: row.title,
      folderPath: row.worktree.path,
      connectionId: null
    },
    { runtimeEnvironmentId: null }
  )
})
