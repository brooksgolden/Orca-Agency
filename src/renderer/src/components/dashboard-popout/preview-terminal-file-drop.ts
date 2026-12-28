import type { Terminal } from '@xterm/xterm'
import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import { useAppStore } from '@/store'
import { getExecutionHostIdForWorktree } from '@/lib/workspace/ownership/worktree-runtime-owner'
import { parseExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { parsePaneKey } from '../../../../shared/workspace-layout/stable-pane-id'
import {
  hasWorkspaceFileDragType,
  readWorkspaceFileDragSource,
  readWorkspaceFileDragPaths,
  getWorkspaceFileDragRejectionMessage,
  isResolvedWorkspaceFileDragExecutionHost
} from '@/lib/files/drop/workspace-file-drag'
import { handleInternalTerminalFileDrop } from '../terminal-pane/input/file-drop/terminal-drop-handler'
import { handleNativeTerminalFileDrop } from '../terminal-pane/input/file-drop/terminal-native-file-drop-destination'
import type {
  TerminalDropSurface,
  TerminalDropTransport
} from '../terminal-pane/terminal-drop-surface'
import type { PreviewTerminalWorkspace } from './agent-terminal-preview-props'
import { terminalPreviewApiFor } from '../dashboard/terminal-preview/transport/terminal-preview-api'

export function installPreviewTerminalFileDrop(args: {
  container: HTMLElement
  terminal: Terminal
  ptyId: string
  workspace: PreviewTerminalWorkspace
  isCurrent: () => boolean
}): () => void {
  const { container, workspace } = args
  let disposed = false
  const isCurrent = (): boolean =>
    !disposed &&
    container.isConnected &&
    args.isCurrent() &&
    getExecutionHostIdForWorktree(useAppStore.getState(), workspace.worktreeId) ===
      workspace.executionHostId
  const leafId = workspace.paneKey ? parsePaneKey(workspace.paneKey)?.leafId : undefined
  const pane = { id: 0, leafId: leafId ?? args.ptyId, container, terminal: args.terminal }
  const manager: TerminalDropSurface = {
    getPanes: () => (isCurrent() ? [pane] : []),
    getActivePane: () => (isCurrent() ? pane : null)
  }
  const transport: TerminalDropTransport = {
    getPtyId: () => args.ptyId,
    isConnected: isCurrent,
    sendInput: () => false,
    sendInputAccepted: (data) => terminalPreviewApiFor(args.ptyId).input(args.ptyId, data),
    getExecutionHostId: () => workspace.executionHostId,
    getRuntimeEnvironmentId: () => {
      const host = parseExecutionHostId(workspace.executionHostId)
      return host?.kind === 'runtime' ? host.environmentId : null
    }
  }
  const paneTransports = new Map([[pane.id, transport]])
  const dropArgs = {
    manager,
    paneTransports,
    worktreeId: workspace.worktreeId,
    tabId: workspace.tabId,
    cwd: workspace.cwd
  }
  const onDragOver = (event: DragEvent): void => {
    if (!event.dataTransfer || !hasWorkspaceFileDragType(event.dataTransfer)) {
      return
    }
    event.preventDefault()
    event.stopPropagation()
    event.dataTransfer.dropEffect = isCurrent() ? 'copy' : 'none'
  }
  const onDrop = (event: DragEvent): void => {
    const dataTransfer = event.dataTransfer
    if (!dataTransfer || !hasWorkspaceFileDragType(dataTransfer)) {
      return
    }
    event.preventDefault()
    event.stopPropagation()
    if (!isCurrent()) {
      return
    }
    const source = readWorkspaceFileDragSource(dataTransfer)
    if (!source || !isResolvedWorkspaceFileDragExecutionHost(source.executionHostId)) {
      return
    }
    if (source.executionHostId === workspace.executionHostId) {
      void handleInternalTerminalFileDrop({ ...dropArgs, dataTransfer, dropTarget: container })
      return
    }
    if (source.executionHostId === 'local') {
      const paths = readWorkspaceFileDragPaths(dataTransfer)
      if (paths.status === 'rejected') {
        toast.error(getWorkspaceFileDragRejectionMessage(paths.reason))
        return
      }
      void handleNativeTerminalFileDrop({ ...dropArgs, pane, paths: paths.paths })
      return
    }
    toast.error(
      translate(
        'sessionGrid.drop.differentHost',
        'Files from another remote host cannot be dropped here.'
      )
    )
  }
  container.addEventListener('dragover', onDragOver)
  container.addEventListener('drop', onDrop)
  return () => {
    disposed = true
    container.removeEventListener('dragover', onDragOver)
    container.removeEventListener('drop', onDrop)
  }
}
