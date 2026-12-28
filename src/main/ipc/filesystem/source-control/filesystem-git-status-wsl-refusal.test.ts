import { expect, it, vi } from 'vitest'
import type { IpcMainInvokeEvent } from 'electron'
import type { IpcHandleListener, IpcHandleRegistrar } from '../../lazy-ipc-handle-group'
import type { FilesystemHandlerContext } from '../filesystem-handler-context'

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() } }))
const statusMocks = vi.hoisted(() => ({
  getStatus: vi.fn(),
  resolvePath: vi.fn(),
  localRepo: vi.fn(),
  sshFolder: vi.fn()
}))
vi.mock('../../../git/source-control/status/status-read', () => ({
  getStatus: statusMocks.getStatus
}))
vi.mock('../../worktrees/removal/registered-worktree-roots-cache', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  resolveRegisteredWorktreePath: statusMocks.resolvePath
}))
vi.mock('../../worktrees/local-worktree-runtime-options', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getLocalRepoForRegisteredWorktree: statusMocks.localRepo
}))
vi.mock('../../registered-ssh-folder-status', () => ({
  isRegisteredSshFolderStatus: statusMocks.sshFolder
}))
vi.mock('../../../wsl/filesystem/wsl-unc-access-gate', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  assertWslUncPathRunning: vi.fn()
}))
vi.mock('../../preflight/preflight-wsl-refusal-retry', () => ({
  broadcastWhenRefusedWslDistroRuns: vi.fn()
}))

const { assertWslUncPathRunning, WslDistroStoppedError } =
  await import('../../../wsl/filesystem/wsl-unc-access-gate')
const { broadcastWhenRefusedWslDistroRuns } =
  await import('../../preflight/preflight-wsl-refusal-retry')
const { registerFilesystemGitStatusHandlers } = await import('./filesystem-git-status-handlers')

it('asks to hear when a distro that refused a status poll as stopped runs, so the poll re-asks', async () => {
  const handlers = new Map<string, IpcHandleListener>()
  const ipc: IpcHandleRegistrar = { handle: (channel, listener) => handlers.set(channel, listener) }
  const stub = { store: {}, gitStatusCancellations: { begin: () => null, finish: () => {} } }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the gate refuses before git:status reads anything but these.
  const context = stub as unknown as FilesystemHandlerContext
  registerFilesystemGitStatusHandlers(context, ipc)
  const refusal = new WslDistroStoppedError('orca-qa-f4')
  vi.mocked(assertWslUncPathRunning).mockRejectedValue(refusal)

  await expect(
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: git:status passes its event only to the cancellations stub.
    handlers.get('git:status')?.({} as IpcMainInvokeEvent, {
      worktreePath: '\\\\wsl.localhost\\orca-qa-f4\\home\\qa\\repo'
    })
  ).rejects.toBe(refusal)
  expect(broadcastWhenRefusedWslDistroRuns).toHaveBeenCalledWith(
    refusal,
    expect.objectContaining({ key: 'git-status' })
  )
})

it.each([false, true])('skips Git for a registered folder (SSH=%s)', async (ssh) => {
  vi.mocked(assertWslUncPathRunning).mockResolvedValue(undefined)
  statusMocks.getStatus.mockClear()
  statusMocks.resolvePath.mockReset().mockResolvedValue('/project')
  statusMocks.localRepo.mockReturnValue({ kind: 'folder' })
  statusMocks.sshFolder.mockReturnValue(ssh)
  const handlers = new Map<string, IpcHandleListener>()
  const ipc: IpcHandleRegistrar = { handle: (channel, listener) => handlers.set(channel, listener) }
  const stub = { store: {}, gitStatusCancellations: { begin: () => null, finish: () => {} } }
  const context = stub as unknown as FilesystemHandlerContext
  registerFilesystemGitStatusHandlers(context, ipc)
  await expect(
    handlers.get('git:status')?.({} as IpcMainInvokeEvent, {
      worktreePath: '/project',
      ...(ssh ? { connectionId: 'ssh-folder' } : {})
    })
  ).resolves.toEqual({ entries: [], conflictOperation: 'unknown' })
  expect(statusMocks.getStatus).not.toHaveBeenCalled()
  if (ssh) {
    expect(statusMocks.resolvePath).not.toHaveBeenCalled()
  }
})
