import type { RuntimeAgentPromptWriteOptions } from './agent-prompt-write-options'
import type {
  RuntimeTerminalPromptDelivery,
  RuntimeTerminalPromptSubmit,
  RuntimeTerminalPromptSubmitHold
} from '../../../../shared/terminal/runtime/runtime-terminal-send-contract'
import { getAgentPromptHeldSubmitBudgetMs } from '../../../../shared/agent-launch/startup/agent-prompt-injection'
import {
  type AgentPromptActivity,
  type AgentPromptWaitTextCache,
  buildAcceptedAgentPromptDelivery,
  resolveAgentPromptEffectTimeoutMs,
  settleAcceptedAgentPromptDelivery,
  verifyAgentPromptSubmission
} from './agent-prompt-submission-verification'
import { OrcaRuntimeWithAgentPromptWriteGuards } from './terminal-agent-prompt-guards'
import type { ResolvedTerminalAgentPromptWrite } from './windows-antigravity-prompt-file'
import { isShellInFront } from './terminal-command-paint-record'
import type { OrcaRuntimeWithCreateAgentPromptRenderGate } from './terminal-agent-prompt-render'

type AgentPromptFinishContext = {
  handle: string
  ptyId: string
  generation: number
  options: RuntimeAgentPromptWriteOptions
  observationSignal: AbortSignal | undefined
  admissionSignal: AbortSignal
  stagedFilePath: string | null
  baseline: AgentPromptActivity
  withheldFor: RuntimeTerminalPromptSubmitHold | null
  codexBusyQueue: boolean
  submitWithPaste: boolean
  activeWrite: ResolvedTerminalAgentPromptWrite
  pasteWrites: number
  writeHostPlatform: NodeJS.Platform
  beforeWrite: (signal: AbortSignal) => Promise<void>
  assertWritable: (signal: AbortSignal) => void
  waitTextCache: AgentPromptWaitTextCache
  pastedAt: number
  renderWait: RuntimeTerminalPromptSubmit['renderWait']
  enteredAt: number
}

/** Runs the post-paste submit, verification and acceptance steps of one agent prompt write. */
export abstract class OrcaRuntimeWithAgentPromptFinish extends OrcaRuntimeWithAgentPromptWriteGuards {
  protected abstract createAgentPromptRenderGate(
    ...args: Parameters<OrcaRuntimeWithCreateAgentPromptRenderGate['createAgentPromptRenderGate']>
  ): ReturnType<OrcaRuntimeWithCreateAgentPromptRenderGate['createAgentPromptRenderGate']>

  protected assertCodexBusyQueueFence(
    handle: string,
    ptyId: string,
    generation: number,
    workingSequence: number,
    inputSequence: number,
    allowIdle = false
  ): AgentPromptActivity {
    const current = this.getAgentPromptActivity(handle, ptyId)
    if (
      this.getPtyLifecycleGeneration(ptyId) !== generation ||
      this.terminalRunFacts.readInputSequence(ptyId) !== inputSequence ||
      current.workingSequence !== workingSequence ||
      (current.status !== 'working' && !(allowIdle && current.status === 'idle'))
    ) {
      throw new Error('agent_prompt_stalled')
    }
    return current
  }

  protected async finishAgentPromptWrite(
    ctx: AgentPromptFinishContext
  ): Promise<{ submits: number; bytesWritten: number; prompt?: RuntimeTerminalPromptDelivery }> {
    const {
      handle,
      ptyId,
      generation,
      options,
      observationSignal,
      admissionSignal,
      stagedFilePath,
      baseline,
      withheldFor,
      codexBusyQueue,
      submitWithPaste,
      activeWrite,
      pasteWrites,
      writeHostPlatform,
      beforeWrite,
      assertWritable,
      waitTextCache,
      pastedAt,
      renderWait,
      enteredAt
    } = ctx
    const agent = this.getPtyAgent(ptyId)
    // Why: the joined write follows the foreground agent but the retry the launch agent, so OMP run in another agent's pane keeps one Enter.
    const submits = withheldFor
      ? 0
      : codexBusyQueue || (submitWithPaste && agent !== 'omp')
        ? 1
        : 1 +
          (await this.resubmitHeldAgentPromptForSend(
            ptyId,
            generation,
            {
              ...options,
              signal: admissionSignal,
              beforeWrite: () => beforeWrite(admissionSignal)
            },
            {
              baseline,
              readActivity: () => this.getAgentPromptActivity(handle, ptyId, waitTextCache),
              assertWritable: () => assertWritable(admissionSignal),
              prompt: activeWrite.prompt,
              heldBudgetMs: getAgentPromptHeldSubmitBudgetMs(
                writeHostPlatform,
                agent,
                activeWrite.pastePayload
              )
            }
          ))
    const bytesWritten = activeWrite.pasteByteLength * pasteWrites + submits
    const effectTimeoutMs = resolveAgentPromptEffectTimeoutMs(this.getPtyAgent(ptyId))
    if (!options.acceptQueued || !options.requestId) {
      await verifyAgentPromptSubmission({
        baseline,
        readActivity: () => this.getAgentPromptActivity(handle, ptyId, waitTextCache),
        timeoutMs: effectTimeoutMs,
        signal: observationSignal
      })
      const turnStarted = !withheldFor && baseline.status !== 'working'
      this.windowsAntigravityPromptFiles.markTurnStarted(stagedFilePath, turnStarted)
      return { submits, bytesWritten }
    }
    const binding = this.getTerminalPromptRequestBinding(handle)
    const currentPty = this.ptysById.get(ptyId)
    const { settlementAgent, inputAccepted } = buildAcceptedAgentPromptDelivery({
      requestId: options.requestId,
      foregroundAgent: currentPty?.foregroundAgent,
      launchAgent:
        currentPty?.launchAgent ??
        (currentPty && !isShellInFront(currentPty) ? currentPty.launchCommandAgent : null),
      processIncarnation: binding.processIncarnation,
      generation,
      baseline,
      submit: withheldFor
        ? { pastedAt, renderWait, withheldFor }
        : { pastedAt, renderWait, enteredAt }
    })
    options.onInputAccepted?.({ handle, accepted: true, bytesWritten, prompt: inputAccepted })
    // Without a lifecycle verifier, report accepted input; inability to prove submission must not fail Dispatch.
    if (!settlementAgent || withheldFor) {
      return { submits, bytesWritten, prompt: inputAccepted }
    }
    this.registerAgentPromptRequest(
      ptyId,
      generation,
      options.requestId,
      baseline.workingSequence,
      baseline.explicitWorkingStartedAt
    )
    const prompt = await settleAcceptedAgentPromptDelivery({
      inputAccepted,
      baseline,
      readActivity: () => this.getAgentPromptActivity(handle, ptyId, waitTextCache),
      acceptTurnStart: (evidence) =>
        this.acceptAgentPromptTurnStart(
          ptyId,
          generation,
          options.requestId!,
          baseline.workingSequence,
          baseline.explicitWorkingStartedAt,
          evidence
        ),
      forgetRequest: () => this.forgetAgentPromptRequest(ptyId, generation, options.requestId!),
      markTurnStarted: () => this.windowsAntigravityPromptFiles.markTurnStarted(stagedFilePath),
      signal: observationSignal,
      timeoutMs: options.observationTimeoutMs ?? effectTimeoutMs
    })
    return { submits, bytesWritten, prompt }
  }
}
