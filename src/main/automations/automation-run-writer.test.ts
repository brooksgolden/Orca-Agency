import { describe, expect, it, vi } from 'vitest'
import { createAutomationRunWriter } from './run-history/run-writer'
import type { AutomationRun } from '../../shared/automations/history/automation-run'
import type { Store } from '../persistence/loading-store/store'

const SSH_SELECTOR = { kind: 'ssh', targetId: 'ssh-1' } as const

const run: AutomationRun = {
  id: 'run-1',
  automationId: 'auto-1',
  title: 'Test run',
  scheduledFor: 1,
  status: 'dispatched',
  trigger: 'manual',
  workspaceId: 'ws-1',
  sessionKind: 'terminal',
  chatSessionId: null,
  terminalSessionId: null,
  terminalPaneKey: null,
  terminalPtyId: null,
  outputSnapshot: null,
  precheckResult: null,
  usage: null,
  error: null,
  startedAt: 1,
  dispatchedAt: 1,
  createdAt: 1
}

function writerWith(selector: ReturnType<Store['automationChangeSelector']>) {
  const publish = vi.fn()
  const automationChangeSelector = vi.fn(() => selector)
  const store = {
    getSettings: vi.fn(() => ({})),
    updateSettings: vi.fn(),
    listAutomations: vi.fn(() => []),
    flushPendingOrThrowAsync: vi.fn().mockResolvedValue(undefined),
    createAutomationRun: vi.fn(() => run),
    updateAutomationRun: vi.fn(() => run),
    recordRepeatedAutomationSkip: vi.fn(() => null),
    advanceAutomationNextRun: vi.fn(),
    foldAutomationEvent: vi.fn(),
    automationChangeSelector
  }
  return {
    publish,
    automationChangeSelector,
    writer: createAutomationRunWriter(
      store as unknown as Parameters<typeof createAutomationRunWriter>[0],
      publish
    ),
    store
  }
}

describe('automation run writer publications', () => {
  it('waits for durable acknowledgement before publishing or returning a run', async () => {
    const { store, writer, publish } = writerWith(SSH_SELECTOR)
    const acknowledgement = Promise.withResolvers<void>()
    vi.spyOn(store, 'flushPendingOrThrowAsync').mockReturnValue(acknowledgement.promise)
    const completed = vi.fn()
    const pending = writer.updateRun({ runId: 'run-1', status: 'dispatching' }).then(completed)
    await Promise.resolve()
    expect(publish).not.toHaveBeenCalled()
    expect(completed).not.toHaveBeenCalled()
    acknowledgement.resolve()
    await pending
    expect(publish).toHaveBeenCalledOnce()
    expect(completed).toHaveBeenCalledOnce()
  })

  it('rejects a failed write without publishing success', async () => {
    const { store, writer, publish } = writerWith(SSH_SELECTOR)
    vi.spyOn(store, 'flushPendingOrThrowAsync').mockRejectedValue(new Error('disk full'))
    await expect(writer.updateRun({ runId: 'run-1', status: 'completed' })).rejects.toThrow(
      'disk full'
    )
    expect(publish).not.toHaveBeenCalled()
  })
})
