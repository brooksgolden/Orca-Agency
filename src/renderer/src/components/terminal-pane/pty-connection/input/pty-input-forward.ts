import { isPassiveTerminalInputReport } from '../../input/terminal-passive-input-report'
import { installTerminalImeCompositionRoute } from '../../input/ime/terminal-ime-composition-route'
import { useAppStore } from '@/store/index'
import { isTerminalQueryReply } from '../../../../../../shared/terminal/protocol/queries/terminal-query-reply'
import { installPtyInputStreamSubscription } from '../pty-input-stream-subscription'
import { createHumanSubmitTracker } from '../../../../../../shared/human-submit-signal'
import { recordHumanChatMessage } from '@/lib/register-automation-chat'
import { isPtyLocked } from '@/lib/pane-manager/mobile-driver-state'
import { isPaneReplaying } from '../../snapshots/replay-guard'
import {
  isXtermMouseReport,
  isXtermWheelCursorKey
} from '../../input/pointer/terminal-pointer-input-sequences'
import { shouldDropQuarantinedTerminalInput } from '../../input/terminal-input-quarantine'
import {
  TERMINAL_FOCUS_IN_SEQUENCE,
  TERMINAL_FOCUS_OUT_SEQUENCE
} from '../../../../../../shared/terminal/protocol/input-modes/terminal-focus-reports'
import { isCodexPaneStale } from './codex-pane-stale'
import { installTerminalSelectionFitGuard } from '../../viewport/terminal-selection-fit-guard'
import type { ConnectPanePtySession } from '../connect-pane-pty-session'
import { recordAdmittedTerminalUserInput } from '@/diagnostics/telemetry/telemetry'
import { noteTerminalWebglAtlasTyping } from '@/lib/pane-manager/terminal-rendering/terminal-webgl-atlas-rebuild-interaction'

export function installPtyInputForward(session: ConnectPanePtySession): void {
  const humanSubmit = createHumanSubmitTracker()
  session.forwardPtyInput = (data: string, wasUserInput = false): void => {
    if (wasUserInput) {
      noteTerminalWebglAtlasTyping()
    }
    // During replay, drop query replies and pointer-generated mouse/arrows but preserve typing; stale TUI modes could send reports or recall history in the fresh shell (replay-guard.ts).
    if (
      isPaneReplaying(session.deps.replayingPanesRef, session.pane.id) &&
      (!wasUserInput ||
        isXtermMouseReport(data) ||
        (isXtermWheelCursorKey(data) && session.pane.terminal.buffer.active.type === 'alternate'))
    ) {
      return
    }
    const currentPtyId = session.transport.getPtyId()
    // Protocol replies keep the TUI responsive while an account notice blocks typing; user-typed modified F3 shares CPR bytes and stays typing.
    if (!wasUserInput && isTerminalQueryReply(data)) {
      session.sendDesktopQueryReplyImmediate(data)
      return
    }
    // Why: only a submitted line the person typed here counts; scripts and CLI sends never reach this renderer path.
    if (humanSubmit.observe(data, wasUserInput)) {
      recordHumanChatMessage(session.deps.worktreeId, {
        tabId: session.deps.tabId,
        paneKey: session.cacheKey,
        status: useAppStore.getState().agentStatusByPaneKey.get(session.cacheKey) ?? undefined
      }).catch(() => {})
    }
    // Why: after a Codex account switch, the runtime auth has already moved to
    // the newly selected account. Stale panes must not keep sending input until
    // they restart, or work can execute under the wrong account while the UI
    // still says the pane is stale. Fall back to the tab's persisted PTY ID so
    // the block still holds during reconnect races before the live transport has
    // updated its local PTY binding.
    if (
      isCodexPaneStale({
        tabId: session.deps.tabId,
        worktreeId: session.deps.worktreeId,
        panePtyId: currentPtyId
      })
    ) {
      session.clearPendingTerminalInputIntent()
      return
    }
    // Mobile driver lock withholds desktop input until explicit Take back restores input and dimensions.
    if (currentPtyId && isPtyLocked(currentPtyId)) {
      session.clearPendingTerminalInputIntent()
      return
    }
    if (
      session.isNativeWindowsConpty &&
      session.suppressNativeWindowsIdleCodexFocusReports &&
      (data === TERMINAL_FOCUS_IN_SEQUENCE || data === TERMINAL_FOCUS_OUT_SEQUENCE)
    ) {
      // Why: Codex can leave focus reporting armed after a Windows turn, but
      // disabling the mode would permanently silence focus events on resume.
      return
    }
    // Reply to device queries before blocking stale-line tails; dropping replies hangs TUIs, but replaying a replaced shell’s partial command could execute its suffix (#10065).
    if (shouldDropQuarantinedTerminalInput(session.deps.tabId, data)) {
      session.clearPendingTerminalInputIntent()
      return
    }
    if (session.captureAgentPreReadyInput?.(data, wasUserInput)) {
      session.clearPendingTerminalInputIntent()
      return
    }
    if (!wasUserInput && !isPassiveTerminalInputReport(data)) {
      session.noteTerminalInputForPty(currentPtyId)
    }
    // Why xterm's provenance: its own focus reports reach onData too, and no person typed them.
    const inputKind = wasUserInput ? 'driving' : 'query-reply'
    const intent = session.pendingTerminalInputIntentFor(data)
    // Missed DOM keydowns can still yield exact Ctrl+C/Escape bytes; infer only on acknowledged transports, excluding fire-and-forget SSH.
    const acknowledgedIntent = intent ?? session.inferIntentFromExactTerminalInput(data)
    if (acknowledgedIntent && session.transport.sendInputAccepted) {
      session.predictiveEcho?.onBoundaryInput()
      const interruptStatusBaseline =
        useAppStore.getState().agentStatusByPaneKey.get(session.cacheKey) ?? null
      // Why: equal snapshots retain double-Escape semantics while older snapshots lose ack races.
      if (session.sequencedInterruptStatusBaseline !== interruptStatusBaseline) {
        session.sequencedInterruptStatusBaseline = interruptStatusBaseline
        session.interruptStatusBaselineSequence += 1
      }
      const capturedBaselineSequence = session.interruptStatusBaselineSequence
      session.claimViewportForUserActivity(data)
      if (acknowledgedIntent === 'ctrl-c') {
        // Async acknowledgments must not delay fresh inference after cancelling an oversized line.
        session.cancelSuspendedShellCommandInference()
      }
      session.clearPendingTerminalInputIntent()
      const writePromise = session.transport
        .sendInputAccepted(data, inputKind)
        .then((accepted): boolean | Promise<boolean> | null => {
          if (accepted) {
            if (wasUserInput) {
              recordAdmittedTerminalUserInput()
            }
            // Why: rejected writes use transport recovery and must not arm a parser probe.
            session.markAcceptedTerminalInputSent()
            session.observeAcceptedShellCommandInput(data)
            session.observeAcceptedTerminalInput(data, acknowledgedIntent)
            const immediateResult = session.interruptInference.observeInputIntent(
              acknowledgedIntent,
              interruptStatusBaseline,
              capturedBaselineSequence
            )
            session.observeTitleOnlyInterrupt()
            return immediateResult ?? null
          }
          // Frozen-pane Escape/Ctrl+C rejects must still arm unbound recovery.
          session.requestRecoveryForUndeliverableInput()
          return null
        })
        .catch((err) => {
          console.warn('[agent-interrupt] acknowledged terminal input failed:', err)
          return null
        })
      session.setPendingTerminalInputWrite(writePromise)
      return
    }
    if (intent) {
      session.predictiveEcho?.onBoundaryInput()
      session.claimViewportForUserActivity(data)
      if (session.transport.sendInput(data, inputKind)) {
        if (wasUserInput) {
          recordAdmittedTerminalUserInput()
        }
        session.markAcceptedTerminalInputSent()
        session.observeAcceptedShellCommandInput(data)
        session.observeAcceptedTerminalInput(data, intent)
      } else {
        session.requestRecoveryForUndeliverableInput()
      }
      session.clearPendingTerminalInputIntent()
      return
    }
    session.claimViewportForUserActivity(data)
    const sent = session.predictiveEcho?.isRemote()
      ? session.predictiveEcho.runForwardedInput(() => session.transport.sendInput(data, inputKind))
      : session.transport.sendInput(data, inputKind)
    if (sent) {
      if (wasUserInput) {
        recordAdmittedTerminalUserInput()
      }
      session.predictiveEcho?.onUserInput(data, wasUserInput)
      session.markAcceptedTerminalInputSent()
      session.observeAcceptedShellCommandInput(data)
      session.observeAcceptedTerminalInput(data)
      session.observeSentTerminalInputIntent(data)
    } else {
      session.predictiveEcho?.onBoundaryInput()
      session.clearPendingTerminalInputIntent()
      session.requestRecoveryForUndeliverableInput()
    }
  }
  installPtyInputStreamSubscription(session)
  session.imeCompositionRouteDisposable = installTerminalImeCompositionRoute({
    terminalElement: session.pane.terminal.element,
    terminal: session.pane.terminal,
    capturedTransport: session.transport,
    getCurrentTransport: () => session.deps.paneTransportsRef.current.get(session.pane.id)
  })
  session.terminalSelectionFitGuard = installTerminalSelectionFitGuard(session.pane.terminal, () =>
    session.scheduleForegroundGridDriftCheck(true)
  )
}
