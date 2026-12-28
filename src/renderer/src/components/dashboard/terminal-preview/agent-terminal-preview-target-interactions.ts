import type { Terminal } from '@xterm/xterm'
import type { AgentTerminalPreviewProps } from '../../dashboard-popout/agent-terminal-preview-props'
import { installPreviewTerminalFileLinks } from '../../dashboard-popout/preview-terminal-file-links'
import { installPreviewTerminalFileDrop } from '../../dashboard-popout/preview-terminal-file-drop'
import { installPreviewTerminalDictation } from '../../dashboard-popout/preview-terminal-dictation'

type PreviewWorkspace = AgentTerminalPreviewProps['workspace']

export function isSamePreviewWorkspace(a: PreviewWorkspace, b: PreviewWorkspace): boolean {
  return (
    a?.worktreeId === b?.worktreeId &&
    a?.tabId === b?.tabId &&
    a?.paneKey === b?.paneKey &&
    a?.cwd === b?.cwd &&
    a?.executionHostId === b?.executionHostId
  )
}

export function installAgentTerminalPreviewTargetInteractions({
  container,
  terminal,
  ptyId,
  targetWorkspace,
  isCurrent,
  getTerminalInput
}: {
  container: HTMLDivElement
  terminal: Terminal
  ptyId: string
  targetWorkspace: PreviewWorkspace
  isCurrent: () => boolean
  getTerminalInput: Parameters<typeof installPreviewTerminalDictation>[0]['getTerminalInput']
}): () => void {
  const disposeFileLinks = installPreviewTerminalFileLinks(terminal, {
    container,
    workspace: targetWorkspace,
    isCurrent
  })
  const disposeDrop = targetWorkspace
    ? installPreviewTerminalFileDrop({
        container: container.parentElement ?? container,
        terminal,
        ptyId,
        workspace: targetWorkspace,
        isCurrent
      })
    : undefined
  const disposeDictation = installPreviewTerminalDictation({
    ptyId,
    getPtyId: () => ptyId,
    container,
    terminal,
    getTerminalInput
  })
  return () => {
    disposeFileLinks()
    disposeDrop?.()
    disposeDictation()
  }
}
