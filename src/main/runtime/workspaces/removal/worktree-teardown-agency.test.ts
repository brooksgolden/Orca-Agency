import { describe, expect, it, vi } from 'vitest'
import type { IPtyProvider } from '../../../providers/pty/provider-contract'
import { killAllProcessesForWorktree, type WorktreeTeardownDeps } from './worktree-teardown'

const { listRegisteredPtys } = vi.hoisted(() => ({ listRegisteredPtys: vi.fn() }))
vi.mock('../../../memory/pty-registry', () => ({ listRegisteredPtys }))

describe('Agency worktree teardown ownership', () => {
  it('keeps an orphan remote sweep scoped to its verified host and workspace', async () => {
    const stopTerminalsForWorktree = vi.fn().mockResolvedValue({ stopped: 2 })
    const shutdown = vi.fn().mockResolvedValue(undefined)
    const localProvider = {
      shutdown,
      listProcesses: vi.fn().mockResolvedValue([
        { id: 'remote-1', cwd: '/remote/w1', title: 'shell', worktreeId: 'w1' },
        { id: 'sibling-2', cwd: '/remote/w2', title: 'shell', worktreeId: 'w2' }
      ])
    } as unknown as IPtyProvider
    const runtime = { stopTerminalsForWorktree } as unknown as WorktreeTeardownDeps['runtime']
    const result = await killAllProcessesForWorktree('w1', {
      runtime,
      localProvider,
      resolvedWorktreeId: 'w1',
      resolvedConnectionId: 'remote-host'
    })
    expect(stopTerminalsForWorktree).toHaveBeenCalledWith('w1', {
      list: 'every',
      deadline: expect.any(Number),
      stopPty: expect.any(Function),
      resolvedWorktreeId: 'w1',
      resolvedConnectionId: 'remote-host'
    })
    expect(shutdown).toHaveBeenCalledWith('remote-1', expect.objectContaining({ immediate: true }))
    expect(shutdown).toHaveBeenCalledTimes(1)
    expect(listRegisteredPtys).not.toHaveBeenCalled()
    expect(result).toEqual({ runtimeStopped: 2, providerStopped: 1, registryStopped: 0 })
  })
})
