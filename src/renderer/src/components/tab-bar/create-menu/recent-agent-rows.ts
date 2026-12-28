import { chatResumeSession } from '@/components/sidebar/chat-sidebar-resume'
import type { ChatSidebarRow } from '@/components/sidebar/chat-sidebar-types'
import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'

export const MAX_RECENT_AGENT_ROWS = 15

/**
 * Saved chats that ran in this workspace on this host and are not open now, newest first.
 * `row.worktree` is where the chat ran, not the folder the sidebar filed it under.
 */
export function selectRecentAgentRows(
  rows: readonly ChatSidebarRow[],
  options: { worktreeId: string; hostId: ExecutionHostId; hidden: readonly string[] }
): ChatSidebarRow[] {
  const hidden = new Set(options.hidden)
  return rows
    .filter(
      (row) =>
        !row.tabId &&
        !row.automated &&
        row.worktree.id === options.worktreeId &&
        row.hostId === options.hostId &&
        ![row.id, ...row.aliases, ...(row.sessionKey ? [row.sessionKey] : [])].some((id) =>
          hidden.has(id)
        ) &&
        chatResumeSession(row) !== null
    )
    .sort((a, b) => b.timestamp - a.timestamp || a.id.localeCompare(b.id))
    .slice(0, MAX_RECENT_AGENT_ROWS)
}
