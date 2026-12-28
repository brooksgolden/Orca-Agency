export {
  HOST_TERMINAL_SURFACE_SEPARATOR,
  isWebTerminalSurfaceTabId,
  toHostSessionTabId,
  toWebTerminalSurfaceTabId,
  WEB_TERMINAL_SURFACE_TAB_PREFIX
} from '../../../shared/workspace-layout/terminal-surface-id'

export { isWebRuntimeSessionActive } from './web-session-tabs-sync/identity/web-runtime-session-environment'
export type { WebRuntimeTerminalCreateOutcome } from './hosted-terminals/creation/terminal-create-contracts'
export {
  createWebRuntimeSessionTerminal,
  createWebRuntimeSessionTerminalWithIdentity
} from './hosted-terminals/creation/web-runtime-terminal-creation'
export { createWebRuntimeSessionBrowserTab } from './browser/creation/web-runtime-browser-creation'
export { refreshWebRuntimeSessionTabsSnapshot } from './web-session-tabs-sync/inventory/web-runtime-session-snapshot'
export { activateWebRuntimeSessionWorktree } from './web-session-tabs-sync/actions/web-runtime-worktree-activation'
export { activateWebRuntimeSessionTab } from './web-session-tabs-sync/actions/web-runtime-session-tab-lifecycle'
export type { WebRuntimeSessionTabCloseOutcome } from './web-session-tabs-sync/actions/web-runtime-session-tab-lifecycle'
export { closeWebRuntimeSessionTab } from './web-session-tabs-sync/actions/web-runtime-session-tab-lifecycle'
export { moveWebRuntimeSessionTab } from './web-session-tabs-sync/actions/web-runtime-session-tab-move'
export {
  splitWebRuntimeTerminal,
  consumePendingWebRuntimeSplitMirrorTelemetry
} from './hosted-terminals/actions/web-runtime-terminal-split'
export { closeWebRuntimeTerminal } from './hosted-terminals/actions/web-runtime-terminal-close'
export { updateWebRuntimePaneLayout } from './hosted-terminals/actions/web-runtime-pane-layout-update'
export { setWebRuntimeTabProps } from './hosted-terminals/actions/web-runtime-tab-properties'
export {
  clearWebRuntimeTerminalBuffer,
  resetWebRuntimeTerminalInputModes
} from './hosted-terminals/actions/web-runtime-terminal-buffer-actions'
export type { WebRuntimeSplitSource } from './hosted-terminals/actions/web-runtime-split-focus'
