import type { TerminalTab } from '../../../../../shared/workspace-layout/terminal-tab-types'
import type { getRecentlyClosedTabPosition } from '../../slices/tabs/recently-closed-tab-position'

// Only explicit user closes feed the Cmd+Shift+T reopen stack.
export function captureClosedTabSnapshot(args: {
  closeReason: string
  captureRecentlyClosed: boolean | undefined
  closedTab: TerminalTab | null
  closedWorktreeId: string | null
  closedPosition: ReturnType<typeof getRecentlyClosedTabPosition> | undefined
}) {
  const { closedTab, closedPosition } = args
  return args.closeReason === 'user' &&
    args.captureRecentlyClosed !== false &&
    closedTab &&
    args.closedWorktreeId
    ? {
        ...(closedTab.startupCwd ? { startupCwd: closedTab.startupCwd } : {}),
        ...(closedTab.shellOverride ? { shellOverride: closedTab.shellOverride } : {}),
        ...(closedTab.customTitle ? { customTitle: closedTab.customTitle } : {}),
        ...(closedTab.color ? { color: closedTab.color } : {}),
        ...(closedPosition ? { position: closedPosition } : {})
      }
    : null
}
