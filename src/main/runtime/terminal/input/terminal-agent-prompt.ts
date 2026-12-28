import {
  agentPromptObservationSignal,
  assertAgentPromptRequestActive,
  createAgentPromptSignals,
  waitForAgentPromptDelay,
  waitForAgentPromptPromise
} from './agent-prompt-signals'
import { deliverPastedAgentPromptSubmit } from './agent-prompt-submit-delivery'
import { assertTerminalInputAdmitted } from './terminal-input-admission'
import type { RuntimeAgentPromptWriteOptions } from './agent-prompt-write-options'
import type {
  RuntimeTerminalPromptDelivery,
  RuntimeTerminalPromptSubmit,
  RuntimeTerminalPromptSubmitHold
} from '../../../../shared/terminal/runtime/runtime-terminal-send-contract'

import {
  AGENT_PROMPT_SUBMIT,
  agentPromptSubmitJoinsPasteFrame
} from '../../../../shared/agent-launch/startup/agent-prompt-injection'

import type {
  AgentPromptActivity,
  AgentPromptWaitTextCache
} from './agent-prompt-submission-verification'
import { OrcaRuntimeWithAgentPromptFinish } from './terminal-agent-prompt-finish'
import type { OrcaRuntimeWithCreateAgentPromptRenderGate } from './terminal-agent-prompt-render'
import {
  prepareWindowsAntigravityPromptWrite,
  type ResolvedTerminalAgentPromptWrite
} from './windows-antigravity-prompt-file'
import { submitCodexBusyPrompt } from '../../codex-busy-queue-submission'
import { sanitizeAgentPromptText } from '../../../../shared/agent-launch/startup/agent-prompt-sanitize'

export abstract class OrcaRuntimeWithWriteTerminalAgentPrompt extends OrcaRuntimeWithAgentPromptFinish {
  protected async writeTerminalAgentPrompt(
    handle: string,
    ptyId: string,
    generation: number,
    pastePayload: string,
    options: RuntimeAgentPromptWriteOptions
  ): Promise<{ submits: number; bytesWritten: number; prompt?: RuntimeTerminalPromptDelivery }> {
    const observationSignal = agentPromptObservationSignal(options)
    assertAgentPromptRequestActive(observationSignal)
    this.assertAgentPromptGeneration(ptyId, generation)
    const lifecycleSignal = this.getPtyLifecycleSignal(ptyId)
    const { deliverySignal, admissionSignal } = createAgentPromptSignals(
      observationSignal,
      options.signal,
      lifecycleSignal
    )
    const incarnationId = this.ptysById.get(ptyId)?.incarnationId
    const permission = await this.createAgentPromptPermissionGuard(
      handle,
      ptyId,
      admissionSignal,
      options.onPermission
    )
    const permissionBaseline = permission.baseline
    const writeHostPlatform = this.getPtyWriteHostPlatform(ptyId)
    const pty = this.ptysById.get(ptyId)
    // OMP needs paste and submit in one write; the foreground consumer wins, with launchAgent only a startup fallback.
    const submitWithPaste = agentPromptSubmitJoinsPasteFrame(
      pty?.foregroundAgent ?? pty?.launchAgent
    )
    // Why: a Codex turn that is already working takes a queued prompt only through its visible draft; no Enter may follow.
    const codexBusyQueue =
      options.acceptQueued === true &&
      (pty?.foregroundAgent ?? pty?.launchAgent) === 'codex' &&
      permissionBaseline.status === 'working'
    let busyQueueInputSequence = codexBusyQueue
      ? this.terminalRunFacts.readInputSequence(ptyId)
      : undefined
    const waitTextCache: AgentPromptWaitTextCache = {}
    let preSubmitBaseline = submitWithPaste
      ? this.getAgentPromptActivity(handle, ptyId, waitTextCache)
      : undefined
    const { assertWritable, beforeWrite } = this.createAgentPromptWritabilityGuard(
      handle,
      ptyId,
      generation,
      incarnationId,
      options
    )
    let baseline!: AgentPromptActivity
    let pastedAt = 0
    let pasteWrites = 0
    let enteredAt = 0
    let renderWait: RuntimeTerminalPromptSubmit['renderWait']
    let withheldFor: RuntimeTerminalPromptSubmitHold | null = null
    let activeWrite: ResolvedTerminalAgentPromptWrite
    let stagedFilePath: string | null = null
    let renderGate: ReturnType<
      OrcaRuntimeWithCreateAgentPromptRenderGate['createAgentPromptRenderGate']
    > = null
    const ensurePermissionSafe = (): Promise<void> | null => {
      assertWritable(admissionSignal)
      const catchUp = permission.checkSafe()
      if (!catchUp) {
        return null
      }
      return catchUp.then(() => {
        assertWritable(admissionSignal)
        permission.assertSafe()
      })
    }
    const createArmedRenderGate = () => {
      renderGate?.dispose()
      const next =
        options.composerReady || codexBusyQueue
          ? null
          : this.createAgentPromptRenderGate(ptyId, activeWrite.pasteIngestMs, activeWrite.prompt)
      next?.arm()
      return next
    }
    try {
      await beforeWrite(admissionSignal)
      const prepSafe = ensurePermissionSafe()
      if (prepSafe) {
        await prepSafe
      }
      activeWrite = await waitForAgentPromptPromise(
        prepareWindowsAntigravityPromptWrite({
          platform: writeHostPlatform,
          pty: this.ptysById.get(ptyId),
          pastePayload,
          prompt: options.promptForSchedule,
          inputKind: options.inputKind,
          signal: admissionSignal
        }),
        admissionSignal
      )
      if (codexBusyQueue) {
        const screen = await this.readTerminal(handle, { screen: true, limit: 80 })
        this.assertCodexBusyQueueFence(
          handle,
          ptyId,
          generation,
          permissionBaseline.workingSequence,
          busyQueueInputSequence!
        )
        if (screen.source !== 'screen' || screen.composerState !== 'empty') {
          throw new Error('agent_prompt_stalled')
        }
      }
      stagedFilePath = activeWrite.filePath
      const pasteSafe = ensurePermissionSafe()
      if (pasteSafe) {
        await pasteSafe
      }
      // Build renderGate after prompt rewrite so it waits on the actual written bytes and prompt text.
      renderGate = createArmedRenderGate()
      const initialWrite = submitWithPaste
        ? activeWrite.pastePayload + AGENT_PROMPT_SUBMIT
        : activeWrite.pastePayload
      if (codexBusyQueue) {
        this.assertCodexBusyQueueFence(
          handle,
          ptyId,
          generation,
          permissionBaseline.workingSequence,
          busyQueueInputSequence!
        )
      }
      assertTerminalInputAdmitted(this, ptyId, options.inputSource)
      options.reserveWrite?.(ptyId)
      if (!this.ptyController?.write(ptyId, initialWrite, options.inputKind)) {
        throw new Error('terminal_not_writable')
      }
      pastedAt = Date.now()
      pasteWrites = 1
      this.windowsAntigravityPromptFiles.track(ptyId, stagedFilePath)
      if (codexBusyQueue) {
        const afterPasteInputSequence = this.terminalRunFacts.readInputSequence(ptyId)
        if (afterPasteInputSequence !== busyQueueInputSequence! + 1) {
          throw new Error('agent_prompt_stalled')
        }
        busyQueueInputSequence = afterPasteInputSequence
        // The queue key accepts the already visible draft. It must never be followed by Enter.
        preSubmitBaseline = await submitCodexBusyPrompt({
          expectedDraft: sanitizeAgentPromptText(activeWrite.prompt ?? ''),
          pasteIngestMs: activeWrite.pasteIngestMs,
          signal: deliverySignal,
          readScreen: () => this.readTerminal(handle, { screen: true, limit: 80 }),
          assertFence: (allowIdle) =>
            this.assertCodexBusyQueueFence(
              handle,
              ptyId,
              generation,
              permissionBaseline.workingSequence,
              busyQueueInputSequence!,
              allowIdle
            ),
          beforeWrite: () => beforeWrite(deliverySignal),
          getActivity: () => this.getAgentPromptActivity(handle, ptyId, waitTextCache),
          assertPermissionSafe: (activity) => permission.assertSubmitSafe(activity),
          reserveWrite: () => options.reserveWrite?.(ptyId),
          write: (key) => {
            assertWritable(deliverySignal)
            assertTerminalInputAdmitted(this, ptyId, options.inputSource)
            return Boolean(this.ptyController?.write(ptyId, key, options.inputKind))
          },
          wait: waitForAgentPromptDelay
        })
        enteredAt = Date.now()
        baseline = preSubmitBaseline
        options.onSubmitWritten?.()
      }
      if (submitWithPaste) {
        enteredAt = pastedAt
        options.onSubmitWritten?.()
        assertWritable(deliverySignal)
        baseline = preSubmitBaseline ?? this.getAgentPromptActivity(handle, ptyId, waitTextCache)
      } else if (!codexBusyQueue) {
        const lastWrite = (): Promise<void> =>
          beforeWrite(deliverySignal).catch((error: unknown) => {
            throw options.suffixFailureError ? new Error(options.suffixFailureError) : error
          })
        ;({ baseline, pastedAt, pasteWrites, enteredAt, renderWait, withheldFor } =
          await deliverPastedAgentPromptSubmit({
            initialPastedAt: pastedAt,
            renderGate,
            composerReady: options.composerReady,
            pasteIngestMs: activeWrite.pasteIngestMs,
            pasteByteLength: activeWrite.pasteByteLength,
            prompt: activeWrite.prompt,
            writeHostPlatform,
            signal: deliverySignal,
            suffixFailureError: options.suffixFailureError,
            readAgent: () => this.getPtyAgent(ptyId),
            readLaunchWatch: () =>
              this.launchComposerReadyByPtyId.get(ptyId) ?? Promise.resolve(true),
            guardSubmit: (currentPastedAt) =>
              this.guardAgentPromptSubmit(
                handle,
                ptyId,
                { ...options, promptForSchedule: activeWrite.prompt },
                {
                  permissionBaseline,
                  pastedAt: currentPastedAt,
                  signal: deliverySignal,
                  beforeWrite: lastWrite
                }
              ),
            assertWritable: () => assertWritable(deliverySignal),
            readActivity: () => this.getAgentPromptActivity(handle, ptyId, waitTextCache),
            catchUpPermissionIfLagging: (current) =>
              permission.catchUpIfLagging(current, deliverySignal, waitTextCache),
            assertSubmitSafe: (current) => permission.assertSubmitSafe(current),
            classifyAntigravityComposer: (current, screen) =>
              this.classifyAntigravityComposerBeforeSubmit(
                ptyId,
                options,
                permissionBaseline,
                current,
                screen
              ),
            rearmRenderGate: () => {
              renderGate = createArmedRenderGate()
              return renderGate
            },
            writePaste: () => {
              assertTerminalInputAdmitted(this, ptyId, options.inputSource)
              return Boolean(
                this.ptyController?.write(ptyId, activeWrite.pastePayload, options.inputKind)
              )
            },
            writeSubmit: (bytes) =>
              Boolean(this.ptyController?.write(ptyId, bytes, options.inputKind)),
            onSubmitWritten: options.onSubmitWritten
          }))
      }
    } catch (error) {
      if (stagedFilePath && (pastedAt === 0 || lifecycleSignal.aborted)) {
        void this.windowsAntigravityPromptFiles.discardFile(stagedFilePath)
      }
      this.assertAgentPromptGeneration(ptyId, generation)
      throw error
    } finally {
      renderGate?.dispose()
    }
    return this.finishAgentPromptWrite({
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
    })
  }
}
