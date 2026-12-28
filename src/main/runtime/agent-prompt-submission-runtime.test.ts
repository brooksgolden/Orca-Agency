import { afterEach, describe, expect, it, vi } from 'vitest'
import { AGENT_PROMPT_BRACKETED_PASTE_END } from '../../shared/agent-launch/startup/agent-prompt-injection'
import { OrcaRuntimeService } from './orca-runtime'

class PromptRuntime extends OrcaRuntimeService {
  markLaunchedAgent(ptyId: string, agent: 'codex') {
    const pty = this.ptysById.get(ptyId)!
    pty.launchAgent = agent
  }
}

const runtimes: OrcaRuntimeService[] = []
async function createAgentPromptSubmissionRuntime(
  onWrite: (runtime: OrcaRuntimeService, data: string) => void,
  launchAgent: 'codex'
) {
  const runtime = new PromptRuntime()
  runtimes.push(runtime)
  const writes: string[] = []
  runtime.setPtyController({
    write: (_ptyId, data) => {
      writes.push(data)
      onWrite(runtime, data)
      return true
    },
    kill: () => true,
    getForegroundProcess: async () => launchAgent,
    getSize: () => ({ cols: 100, rows: 30 })
  })
  const handle = runtime.preAllocateHandleForPty('pty-prompt')
  runtime.registerPty('pty-prompt', 'repo::/worktree')
  runtime.markLaunchedAgent('pty-prompt', launchAgent)
  vi.spyOn(runtime, 'readLaunchedAgentForeground').mockResolvedValue('agent')
  return { runtime, handle, writes }
}

function busyCodexScreen(
  draft?: string,
  composerState: 'empty' | 'draft' | 'unknown' = 'empty',
  tail: string[] = ['tab to queue message']
) {
  return {
    handle: 'term-prompt',
    status: 'running' as const,
    source: 'screen' as const,
    tail,
    ...(draft === undefined ? {} : { draft }),
    composerState,
    truncated: false,
    nextCursor: null
  }
}

describe('agent prompt submission runtime', () => {
  afterEach(async () => {
    vi.useRealTimers()
    for (const runtime of runtimes.splice(0)) {
      await runtime.onPtyExit('pty-prompt', 0)
    }
    vi.restoreAllMocks()
  })

  it('reserves the PTY write after asynchronous preflight to fence intervening human input', async () => {
    const { runtime, handle, writes } = await createAgentPromptSubmissionRuntime(
      (runtime, data) => runtime.terminalRunFacts.recordInput('pty-prompt', 'driving', data),
      'codex'
    )
    const initialSequence = runtime.terminalRunFacts.readInputSequence('pty-prompt')
    const submission = runtime.sendTerminalAgentPrompt(handle, 'owned prompt', {
      inputKind: 'driving',
      beforeWrite: async () => {
        queueMicrotask(() => {
          runtime.terminalRunFacts.recordInput('pty-prompt', 'driving', 'human input')
        })
      },
      reserveWrite: () => {
        if (runtime.terminalRunFacts.readInputSequence('pty-prompt') !== initialSequence) {
          throw new Error('agent_prompt_stalled')
        }
      }
    })

    await expect(submission).rejects.toThrow('agent_prompt_stalled')
    expect(writes).toEqual([])
  })

  it('queues only its exact pasted draft in a busy Codex composer with the captured Tab hint', async () => {
    vi.useFakeTimers()
    const { runtime, handle, writes } = await createAgentPromptSubmissionRuntime(
      (runtime, data) => runtime.terminalRunFacts.recordInput('pty-prompt', 'driving', data),
      'codex'
    )
    runtime.onPtyData('pty-prompt', '\x1b]0;Codex working\x07', Date.now())
    const hidden = 'q'.repeat(1575)
    const prompt = `handoff-prefix:${hidden}:handoff-suffix`
    const foldedPrompt = `handoff-prefix:[Pasted Content ${Array.from(hidden).length} chars]:handoff-suffix`
    const read = vi.spyOn(runtime, 'readTerminal')
    read.mockResolvedValueOnce(busyCodexScreen(undefined, 'empty', ['Ask Codex to do anything']))
    read.mockResolvedValueOnce(busyCodexScreen(foldedPrompt, 'draft'))
    read.mockResolvedValueOnce(busyCodexScreen(foldedPrompt, 'draft'))

    const submission = runtime.sendTerminalAgentPrompt(handle, prompt, {
      inputKind: 'driving',
      acceptQueued: true,
      observationTimeoutMs: 0,
      requestId: 'dispatch-queue-1'
    })
    await vi.runAllTimersAsync()

    await expect(submission).resolves.toMatchObject({
      accepted: true,
      prompt: { stages: ['input_accepted'] }
    })
    expect(writes.filter((data) => data === '\t')).toHaveLength(1)
    expect(writes.filter((data) => data === '\r')).toHaveLength(0)
  })

  it('does not Tab when human input changes the fence after the owned draft appears', async () => {
    vi.useFakeTimers()
    const { runtime, handle, writes } = await createAgentPromptSubmissionRuntime(
      (runtime, data) => runtime.terminalRunFacts.recordInput('pty-prompt', 'driving', data),
      'codex'
    )
    runtime.onPtyData('pty-prompt', '\x1b]0;Codex working\x07', Date.now())
    const read = vi.spyOn(runtime, 'readTerminal')
    read.mockResolvedValueOnce(busyCodexScreen(undefined, 'empty', ['Ask Codex to do anything']))
    read.mockResolvedValueOnce(busyCodexScreen('handoff sentinel', 'draft'))
    read.mockResolvedValueOnce(busyCodexScreen('handoff sentinel', 'draft'))
    let beforeWriteCalls = 0
    const submission = runtime.sendTerminalAgentPrompt(handle, 'handoff sentinel', {
      inputKind: 'driving',
      acceptQueued: true,
      requestId: 'dispatch-queue-input-race',
      beforeWrite: () => {
        beforeWriteCalls += 1
        if (beforeWriteCalls === 2) {
          runtime.terminalRunFacts.recordInput('pty-prompt', 'driving', 'human keystroke')
        }
      }
    })
    const rejected = expect(submission).rejects.toThrow('agent_prompt_stalled')
    await vi.runAllTimersAsync()
    await rejected

    expect(writes.some((data) => data === '\t')).toBe(false)
  })

  it('preserves an existing busy-composer draft instead of pasting over it', async () => {
    vi.useFakeTimers()
    const { runtime, handle, writes } = await createAgentPromptSubmissionRuntime(
      (runtime, data) => runtime.terminalRunFacts.recordInput('pty-prompt', 'driving', data),
      'codex'
    )
    runtime.onPtyData('pty-prompt', '\x1b]0;Codex working\x07', Date.now())
    vi.spyOn(runtime, 'readTerminal').mockResolvedValue(busyCodexScreen('user draft', 'draft'))

    const submission = runtime.sendTerminalAgentPrompt(handle, 'handoff sentinel', {
      inputKind: 'driving',
      acceptQueued: true,
      requestId: 'dispatch-existing-draft'
    })
    const rejected = expect(submission).rejects.toThrow('agent_prompt_stalled')
    await vi.runAllTimersAsync()
    await rejected

    expect(writes).toEqual([])
  })

  it('submits once with Enter if the same busy turn finishes while its exact draft renders', async () => {
    vi.useFakeTimers()
    const { runtime, handle, writes } = await createAgentPromptSubmissionRuntime(
      (runtime, data) => {
        runtime.terminalRunFacts.recordInput('pty-prompt', 'driving', data)
        if (data.includes(AGENT_PROMPT_BRACKETED_PASTE_END)) {
          runtime.onPtyData('pty-prompt', '\x1b]0;Codex idle\x07', Date.now())
        }
      },
      'codex'
    )
    runtime.onPtyData('pty-prompt', '\x1b]0;Codex working\x07', Date.now())
    const prompt = 'handoff completed while pasting'
    const read = vi.spyOn(runtime, 'readTerminal')
    read.mockResolvedValueOnce(busyCodexScreen(undefined, 'empty', ['Ask Codex to do anything']))
    read.mockResolvedValueOnce(busyCodexScreen(prompt, 'draft', ['Press Enter to send']))
    read.mockResolvedValueOnce(busyCodexScreen(prompt, 'draft', ['Press Enter to send']))

    const submission = runtime.sendTerminalAgentPrompt(handle, prompt, {
      inputKind: 'driving',
      acceptQueued: true,
      observationTimeoutMs: 0,
      requestId: 'dispatch-queue-turn-finished'
    })
    await vi.runAllTimersAsync()

    await expect(submission).resolves.toMatchObject({
      accepted: true,
      prompt: { stages: ['input_accepted'] }
    })
    expect(writes.filter((data) => data === '\r')).toHaveLength(1)
    expect(writes.filter((data) => data === '\t')).toHaveLength(0)
  })

  it('does not submit a draft after a new turn replaces the original busy turn', async () => {
    vi.useFakeTimers()
    const { runtime, handle, writes } = await createAgentPromptSubmissionRuntime(
      (runtime, data) => {
        runtime.terminalRunFacts.recordInput('pty-prompt', 'driving', data)
        if (data.includes(AGENT_PROMPT_BRACKETED_PASTE_END)) {
          runtime.onPtyData('pty-prompt', '\x1b]0;Codex idle\x07', Date.now())
          runtime.onPtyData('pty-prompt', '\x1b]0;Codex working\x07', Date.now())
        }
      },
      'codex'
    )
    runtime.onPtyData('pty-prompt', '\x1b]0;Codex working\x07', Date.now())
    const read = vi.spyOn(runtime, 'readTerminal')
    read.mockResolvedValueOnce(busyCodexScreen(undefined, 'empty', ['Ask Codex to do anything']))
    read.mockResolvedValueOnce(busyCodexScreen('handoff sentinel', 'draft'))

    const submission = runtime.sendTerminalAgentPrompt(handle, 'handoff sentinel', {
      inputKind: 'driving',
      acceptQueued: true,
      requestId: 'dispatch-queue-new-turn'
    })
    const rejected = expect(submission).rejects.toThrow('agent_prompt_stalled')
    await vi.runAllTimersAsync()
    await rejected

    expect(writes.filter((data) => data === '\t' || data === '\r')).toHaveLength(0)
  })
})
