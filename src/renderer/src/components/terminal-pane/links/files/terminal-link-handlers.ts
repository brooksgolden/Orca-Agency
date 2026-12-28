import type { ReplyFileLinkReader } from './terminal-reply-file-links'

import type { IDisposable, Terminal } from '@xterm/xterm'

import { openFilePathLinkAtBufferPosition } from './terminal-file-link-hit-testing'

import { isTerminalLinkDirectActivation } from '../gestures/terminal-link-activation'
import { getTerminalBufferPositionForMouseEvent } from '../../input/pointer/terminal-mouse-buffer-position'

import { showFileLinkOpenFailureToast } from '@/lib/files/open/file-link-open-failure-toast'

import type { LinkHandlerDeps } from './terminal-file-path-link-provider'
export type { LinkHandlerDeps } from './terminal-file-path-link-provider'
export { paneFileLinkHost } from './terminal-file-path-link-provider'
export { fileLinkHandlers } from './terminal-file-path-link-provider'
export { createFilePathLinkProvider } from './terminal-file-path-link-provider'

export function installFilePathLinkClickFallback(
  paneId: number,
  terminal: Terminal,
  deps: LinkHandlerDeps,
  readReplyLinks: ReplyFileLinkReader
): IDisposable {
  const mouseUpListenerOptions = { capture: true }
  const handleMouseUp = (event: MouseEvent): void => {
    if (!isTerminalLinkDirectActivation(event)) {
      return
    }

    const position = getTerminalBufferPositionForMouseEvent(terminal, event)
    // A filename used as a label may name a different file than the Markdown destination.
    if (
      !position ||
      readReplyLinks(position.y).some(
        ({ range }) => position.x >= range.start.x && position.x <= range.end.x
      )
    ) {
      return
    }
    const runtimeEnvironmentId =
      deps.getRuntimeEnvironmentIdForPane?.(paneId) ?? deps.runtimeEnvironmentId ?? null
    // Retry hit testing on modifier mouseup: wrapped links can hover active without clickable-row activation. Opening coalesces duplicates.
    const opened = openFilePathLinkAtBufferPosition(
      terminal.buffer.active,
      position,
      terminal.cols,
      {
        startupCwd: deps.getPaneLinkCwd?.(paneId) ?? deps.startupCwd,
        terminalHomePath: deps.terminalHomePath,
        worktreeId: deps.worktreeId,
        worktreePath: deps.worktreePath,
        runtimeEnvironmentId,
        wslDistro: deps.wslDistro,
        terminalHandle: deps.getRuntimeTerminalHandleForPane?.(paneId) ?? null,
        pathExistsCache: deps.pathExistsCache,
        openWithSystemDefault: Boolean(event.shiftKey),
        sourceTabId: deps.sourceTabId ?? deps.terminalTabId ?? undefined,
        onOpenFailure: showFileLinkOpenFailureToast
      }
    )
    if (opened) {
      event.preventDefault()
      event.stopPropagation()
      terminal.clearSelection()
    }
  }

  const terminalElement = terminal.element
  terminalElement?.addEventListener('mouseup', handleMouseUp, mouseUpListenerOptions)
  return {
    dispose: () => {
      terminalElement?.removeEventListener('mouseup', handleMouseUp, mouseUpListenerOptions)
    }
  }
}
