// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useCreateRepo } from './project-admission/create/useCreateRepo'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'

vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({ callRuntimeRpc: vi.fn() }))
afterEach(() => vi.unstubAllGlobals())

it('refuses direct SSH creation without falling back to this computer', async () => {
  const create = vi.fn()
  vi.stubGlobal('api', { repos: { create } })
  const { result, unmount } = renderHook(() =>
    useCreateRepo(vi.fn(), vi.fn(), vi.fn(), {
      hostId: 'ssh:host-1',
      sshTargetId: 'host-1'
    })
  )
  try {
    act(() => {
      result.current.setCreateName('created')
      result.current.setCreateParent('/projects')
    })
    await act(async () => {
      await result.current.handleCreate()
    })
    expect(create).not.toHaveBeenCalled()
    expect(callRuntimeRpc).not.toHaveBeenCalled()
    expect(result.current.createError).toBe(
      'Connect this host as a managed server to create projects.'
    )
  } finally {
    unmount()
  }
})
