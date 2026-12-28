import { afterEach, expect, it, vi } from 'vitest'
import { CodexCapacityRecovery, type CodexCapacityState } from './codex-capacity-recovery'
import type { RuntimeTerminalRead } from '../../shared/runtime-terminal-read'

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

it.each([
  ['Pursuing goal (1d 14h 32m)', '/goal resume'],
  ['Goal paused (/goal resume)', 'Continue'],
  ['Goal stalled (/goal resume)', 'Continue'],
  ['', 'Continue']
])('recovers a late Bad Request with prior footer %s using %s', async (goal, command) => {
  vi.useFakeTimers()
  vi.spyOn(Math, 'random').mockReturnValue(0)
  const state: CodexCapacityState = {
    generation: 1,
    inputSequence: 1,
    workingSequence: 1,
    status: 'working',
    outputSequence: 1
  }
  const bad = '\u25a0 {"detail":"Bad Request"}'
  const tail = [
    bad,
    '\u2022 Completed `/root/fixture`',
    '  \u21b3 Recap: Verification remains unfinished.',
    '           Next: Finish the existing task.',
    '\u203a Ask Codex to do anything',
    'GPT-6.1-Sol medium \u00b7 fixture Goal stalled (/goal resume) \u00b7 \u2190 for agents'
  ]
  const screen: RuntimeTerminalRead = {
    handle: 'term-test',
    status: 'running',
    source: 'screen',
    composerState: 'empty',
    tail,
    truncated: false,
    nextCursor: null
  }
  const read = vi.fn(async (): Promise<RuntimeTerminalRead> => ({
    ...screen,
    source: 'screen-unavailable'
  }))
  const send = vi.fn(async (_id: string, reserve: () => void, _command: string) => {
    reserve()
    return { sent: true }
  })
  const recovery = new CodexCapacityRecovery({
    enabled: () => true,
    current: () => state,
    screen: read,
    sendContinue: send,
    report: vi.fn(),
    canRecover: () => state.status === 'idle'
  })
  const footer = [
    `GPT-6.1-Sol medium \u00b7 fixture ${goal} \u00b7`,
    '\u2190 for agents \u00b7 ? for shortcuts'
  ]
  recovery.observe('pty', 'working')?.(footer)
  state.status = 'idle'
  recovery.observe('pty', bad)
  await vi.advanceTimersByTimeAsync(900_000)
  expect(send).not.toHaveBeenCalled()
  const reads = read.mock.calls.length
  await vi.advanceTimersByTimeAsync(3_600_000)
  expect(read).toHaveBeenCalledTimes(reads)
  read.mockResolvedValue(screen)
  state.outputSequence++
  recovery.observe('pty', tail.join('\n'))
  await vi.advanceTimersByTimeAsync(30_000)
  expect(send).toHaveBeenCalledExactlyOnceWith('pty', expect.any(Function), command)
  recovery.observe('pty', tail.join('\n'))
  await vi.advanceTimersByTimeAsync(900_000)
  expect(send).toHaveBeenCalledTimes(1)
  recovery.dispose()
})
