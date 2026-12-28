import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { OrcaRuntimeService } from './orca-runtime'
import type { RuntimePtyController } from './terminal/lifecycle/runtime-pty-controller-contract'

const runtimes: OrcaRuntimeService[] = []
function createRuntime() {
  const runtime = new OrcaRuntimeService()
  runtimes.push(runtime)
  const writes: string[] = []
  let size = { cols: 150, rows: 40 }
  const controller: RuntimePtyController = {
    write: (_ptyId, data) => {
      writes.push(data)
      return true
    },
    kill: () => true,
    getForegroundProcess: async () => null,
    resize: (_ptyId, cols, rows) => {
      size = { cols, rows }
      return true
    },
    getSize: () => size
  }
  runtime.setPtyController(controller)
  runtime.registerPty('pty-1', 'repo::/worktree')
  return { runtime, controller, writes }
}

describe('mobile terminal ownership', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(async () => {
    vi.useRealTimers()
    for (const runtime of runtimes.splice(0)) {
      await runtime.onPtyExit('pty-1', 0)
    }
    vi.restoreAllMocks()
  })

  it('reports a visible mobile terminal while the phone is subscribed', async () => {
    const { runtime } = createRuntime()
    expect(runtime.hasMobileTerminalSubscribers()).toBe(false)

    await runtime.handleMobileSubscribe('pty-1', 'phone-A', { cols: 45, rows: 20 })
    expect(runtime.hasMobileTerminalSubscribers()).toBe(true)

    runtime.handleMobileUnsubscribe('pty-1', 'phone-A')
    expect(runtime.hasMobileTerminalSubscribers()).toBe(false)
  })

  it('finishes an admitted preview paste before mobile owns later input', async () => {
    const { runtime, controller, writes } = createRuntime()
    runtime.setMobileDisplayMode('pty-1', 'desktop')
    await runtime.handleMobileSubscribe('pty-1', 'phone-A', { cols: 45, rows: 20 })
    expect(runtime.getDriver('pty-1')).toEqual({ kind: 'idle' })
    expect(writes).toHaveLength(0)

    const floorClaim: { current: ReturnType<OrcaRuntimeService['beginMobileInputFloor']> } = {
      current: null
    }
    const originalWrite = controller.write
    vi.spyOn(controller, 'write').mockImplementationOnce((ptyId, data, inputKind) => {
      const accepted = originalWrite(ptyId, data, inputKind)
      floorClaim.current = runtime.beginMobileInputFloor(ptyId, 'phone-A')
      if (!floorClaim.current) {
        throw new Error('phone floor reservation was refused')
      }
      return accepted
    })

    try {
      const result = runtime.writeTerminalPreviewInput('pty-1', 'x'.repeat(32 * 1024))
      await vi.advanceTimersByTimeAsync(0)

      expect(floorClaim.current).not.toBeNull()
      expect(runtime.getDriver('pty-1')).toEqual({ kind: 'mobile', clientId: 'phone-A' })
      await expect(result).resolves.toBe(true)
      expect(writes).toHaveLength(2)
      expect(writes.join('')).toBe('x'.repeat(32 * 1024))
      expect(await runtime.writeTerminalPreviewInput('pty-1', 'next')).toBe(false)
      expect(writes).toHaveLength(2)
    } finally {
      floorClaim.current?.rollback()
    }
  })
})
