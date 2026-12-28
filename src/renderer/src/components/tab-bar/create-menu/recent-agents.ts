import { useAppStore } from '@/store/index'
import { activateResidentSidebarChat } from '@/components/sidebar/chat-sidebar-open'
import { chatResumeSession } from '@/components/sidebar/chat-sidebar-resume'
import { buildChatSidebarRows } from '@/components/sidebar/chat-sidebar-rows'
import { chatSidebarWorktrees } from '@/components/sidebar/chat-sidebar-worktrees'
import { selectChatSidebarState } from '@/components/sidebar/use-chat-sidebar-data'
import { chatSessionKey, type ChatSidebarRow } from '@/components/sidebar/chat-sidebar-types'
import type { AiVaultResumePlacement } from '@/components/right-sidebar/ai-vault/session-actions/ai-vault-session-launch-actions'
import type { AiVaultSession } from '../../../../../shared/ai-vault/contracts/ai-vault-types'
import {
  getSettingsFocusedExecutionHostId,
  getWorktreeExecutionHostId
} from '../../../../../shared/execution-host/execution-host'
import { selectRecentAgentRows } from './recent-agent-rows'

/** Read once when the submenu opens; the saved snapshot covers every chat that is not open. */
export function loadRecentAgentRows(worktreeId: string): ChatSidebarRow[] {
  const state = useAppStore.getState()
  const chatState = selectChatSidebarState(state)
  const worktree = chatSidebarWorktrees(chatState).find((item) => item.id === worktreeId)
  if (!worktree) {
    return []
  }
  const repo = state.repos.find((item) => item.id === worktree.repoId)
  const hostId = getWorktreeExecutionHostId(
    worktree,
    repo,
    getSettingsFocusedExecutionHostId(state.settings)
  )
  const rows = buildChatSidebarRows(chatState, [], Date.now(), undefined, false)
  return selectRecentAgentRows(rows, {
    worktreeId,
    hostId,
    hidden: state.settings?.chatSidebar?.hidden ?? []
  })
}

type ResumeSession = (
  session: AiVaultSession,
  workspaceId: string,
  placement: AiVaultResumePlacement
) => void

const opening = new Set<string>()

/** Activates the chat if it is already open, else resumes it as a tab in the clicked pane. */
export function resumeRecentAgentInGroup(
  row: ChatSidebarRow,
  worktreeId: string,
  groupId: string,
  resume: ResumeSession
): void {
  const session = chatResumeSession(row)
  if (!session) {
    return
  }
  const sessionKey = chatSessionKey(session.executionHostId, session.agent, session.sessionId)
  const live = buildChatSidebarRows(
    selectChatSidebarState(useAppStore.getState()),
    [session],
    Date.now()
  ).find((item) => item.tabId && item.hostId === row.hostId && item.sessionKey === sessionKey)
  if (live) {
    activateResidentSidebarChat(live)
    return
  }
  if (opening.has(sessionKey)) {
    return
  }
  opening.add(sessionKey)
  resume(session, worktreeId, {
    targetGroupId: groupId,
    onSettled: () => opening.delete(sessionKey)
  })
}
