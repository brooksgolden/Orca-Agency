import '../dispatch/testing/unused-default-rpc-methods.test-fixture'
import { describe, expect, it, vi } from 'vitest'
import { RpcDispatcher } from '../dispatcher'
import type { OrcaRuntimeService } from '../../orca-runtime'
import { WORKTREE_METHODS } from './workspaces/worktree'
import { noteTerminalCreateProvenance } from './terminal/terminal-create-provenance'
import type { RuntimeManagedWorktreeCreateArgs } from '../../workspaces/creation/runtime-managed-worktree-create-types'
vi.mock('./terminal/terminal-create-provenance', () => ({ noteTerminalCreateProvenance: vi.fn() }))
const repo = {
  id: 'repo-1',
  path: '/workspace/repo',
  displayName: 'repo',
  badgeColor: '',
  addedAt: 1,
  kind: 'git' as const,
  executionHostId: 'local' as const
}
// Matches runtime.dedupeWorktreeCreate(options, run): the create runs once, with no shared key.
const passthroughDedupe = <T>(_options: unknown, run: () => Promise<T>) => run()
const makeRequest = (method: string, params: unknown) => ({
  id: 'req',
  authToken: 'tok',
  method,
  params
})
describe('agent-created worktree startup ownership', () => {
  it('tags the startup terminal when a caller agent creates a worktree', async () => {
    const terminal = {
      handle: 'child',
      worktreeId: 'wt-child',
      tabId: 'tab-child',
      paneKey: 'pane-child',
      title: null
    }
    // SAFETY: this RPC path uses only these runtime methods.
    const runtime = {
      getRuntimeId: () => 'test-runtime',
      dedupeWorktreeCreate: passthroughDedupe,
      answerLayoutWrite: <T>(run: () => Promise<T>) => run(),
      showRepo: vi.fn().mockResolvedValue(repo),
      createManagedWorktree: vi.fn(async (args: RuntimeManagedWorktreeCreateArgs) => {
        args.onStartupTerminalCreated?.(terminal)
        return { worktree: { id: 'wt-child' } }
      })
    } as unknown as OrcaRuntimeService
    const dispatcher = new RpcDispatcher({ runtime, methods: WORKTREE_METHODS })
    const response = await dispatcher.dispatch(
      makeRequest('worktree.create', {
        repo: 'repo-1',
        name: 'child',
        cliProvenanceRequest: { callerTerminalHandle: 'parent-agent' }
      })
    )
    // A dispatch error would otherwise hide behind the missing provenance call.
    expect(response).toMatchObject({ ok: true })
    expect(noteTerminalCreateProvenance).toHaveBeenCalledWith(
      runtime,
      { spawnerTerminalHandle: 'parent-agent' },
      terminal
    )
  })
})
