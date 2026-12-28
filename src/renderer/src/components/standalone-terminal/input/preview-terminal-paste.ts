import { getShortcutPlatform } from '@/lib/keyboard/shortcut-platform'
import { executeTerminalPastePlan } from '@/components/terminal-pane/input/paste/terminal-paste-executor'
import { planTerminalPasteWithYield } from '@/components/terminal-pane/input/paste/terminal-paste-coordinator'
import { resolveTerminalPasteRuntime } from '@/components/terminal-pane/input/paste/terminal-paste-runtime'
import { pasteTerminalText } from '@/components/terminal-pane/input/paste/terminal-bracketed-paste'
import { isTerminalPanePasteFocusCurrent } from '@/components/terminal-pane/input/paste/terminal-paste-target-state'
import type { DashboardCardTerminalInput } from '../../../../../shared/agent-status/presentation/dashboard-snapshot'
import { noteTerminalWebglAtlasTyping } from '@/lib/pane-manager/terminal-rendering/terminal-webgl-atlas-rebuild-interaction'
import type {
  TerminalPasteSource,
  TerminalPasteTextOptions
} from '@/components/terminal-pane/input/paste/terminal-paste-model'
import { pasteTerminalClipboard } from '@/components/terminal-pane/clipboard/terminal-clipboard-paste'
import { terminalPreviewApiFor } from '@/components/dashboard/terminal-preview/transport/terminal-preview-api'

type PreviewPasteTerminal = Parameters<typeof pasteTerminalText>[0]

export type PreviewTerminalPasteSource = 'keyboard' | 'app-menu' | 'right-click'

/**
 * Clipboard paste for the preview terminal, on the pane's coordinator: large
 * pastes stream as bounded IPC payloads, and the plan re-checks that the same
 * terminal still owns focus between chunks. Text first, then an image-only
 * clipboard as a temp file on the pty's host — the same order as the pane.
 */
export function createPreviewClipboardPaster(deps: {
  /** Names the session for paste planning; a remote-runtime pty id routes as remote. */
  ptyId: string
  /** Where pasted bytes go when they bypass xterm, e.g. a bracketed paste's closing marker. */
  writeInput?: (data: string) => boolean | Promise<boolean>
  container: HTMLElement
  getTerminal: () => PreviewPasteTerminal | null
  getTerminalInput: () => DashboardCardTerminalInput | null
  isDisposed: () => boolean
}): (activeElementAtDispatch: Element | null, source: PreviewTerminalPasteSource) => Promise<void> {
  return async (activeElementAtDispatch, source) => {
    const pasteTerminal = deps.getTerminal()
    if (!pasteTerminal) {
      return
    }
    const terminalInput = deps.getTerminalInput()
    const targetIsCurrent = (): boolean =>
      !deps.isDisposed() &&
      deps.getTerminal() === pasteTerminal &&
      deps.getTerminalInput()?.connectionId === terminalInput?.connectionId &&
      deps.getTerminalInput()?.runtimeEnvironmentId === terminalInput?.runtimeEnvironmentId &&
      activeElementAtDispatch !== null &&
      isTerminalPanePasteFocusCurrent({
        requireSameFocusedElement: true,
        activeElementAtDispatch,
        paneContainer: deps.container
      })
    // Why: checked before the clipboard read too — an image paste writes a file
    // on the pty's host, which must not happen for a card that lost focus.
    if (!targetIsCurrent()) {
      return
    }
    const pasteText = createPreviewTextPaster({
      ptyId: deps.ptyId,
      writeInput: deps.writeInput,
      terminal: pasteTerminal,
      terminalInput,
      source,
      isTargetCurrent: targetIsCurrent
    })
    await pasteTerminalClipboard({
      readClipboardContent: (options) => window.api.ui.readClipboardPasteContent(options),
      saveClipboardImageAsTempFile: (args) =>
        targetIsCurrent()
          ? window.api.ui.saveClipboardImageAsTempFile(args)
          : Promise.resolve(null),
      connectionId: terminalInput?.connectionId ?? null,
      runtimeEnvironmentId: terminalInput?.runtimeEnvironmentId ?? null,
      pasteText
    })
  }
}

export function createPreviewTextPaster(deps: {
  ptyId: string
  writeInput?: (data: string) => boolean | Promise<boolean>
  terminal: PreviewPasteTerminal
  terminalInput: DashboardCardTerminalInput | null
  source: TerminalPasteSource
  isTargetCurrent: () => boolean
}): (text: string, options?: TerminalPasteTextOptions) => Promise<boolean> {
  return async (text: string, options?: TerminalPasteTextOptions): Promise<boolean> => {
    if (!text || !deps.isTargetCurrent()) {
      return false
    }
    const platform = deps.terminalInput?.hostPlatform ?? getShortcutPlatform()
    const plan = await planTerminalPasteWithYield({
      text,
      source: deps.source,
      target: {
        kind: 'terminal',
        paneId: 0,
        leafId: deps.ptyId,
        ptyId: deps.ptyId,
        runtime: resolveTerminalPasteRuntime({
          platform,
          ptyId: deps.ptyId,
          connectionId: deps.terminalInput?.connectionId
        })
      },
      forceBracketedPaste: options?.forceBracketedPaste,
      forceBracketedPasteForMultiline: deps.terminalInput?.forceBracketedMultilineTextPaste,
      windowsInputRecordNewline: deps.terminalInput?.windowsInputRecordPasteNewline,
      terminalBracketedPasteMode: deps.terminal.modes.bracketedPasteMode
    })
    const execution = await executeTerminalPastePlan(plan, {
      // Why: stream large pastes so the renderer never emits one huge IPC payload.
      pasteText: (chunk, chunkOptions) => pasteTerminalText(deps.terminal, chunk, chunkOptions),
      // Why: the standalone caller passes its own writer; the preview card keeps the terminal-preview IPC route.
      writePty: (data) => {
        noteTerminalWebglAtlasTyping()
        return deps.writeInput
          ? deps.writeInput(data)
          : terminalPreviewApiFor(deps.ptyId).input(deps.ptyId, data)
      },
      isTargetCurrent: deps.isTargetCurrent,
      // Why: if focus changes mid-bracketed paste, the closing marker must still reach the live PTY.
      canContinue: () => true
    })
    // The preview renders with the DOM renderer, so the image path's WebGL atlas recovery has nothing to do.
    return execution.status === 'pasted'
  }
}
