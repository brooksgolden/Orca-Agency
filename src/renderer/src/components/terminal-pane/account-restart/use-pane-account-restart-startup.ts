import { codexRestartResumeStartup } from '../codex-restart-resume-startup'
import { isSameCodexRestartNoticeAccount } from '@/store/terminals/pty/codex-restart-notice-account-identity'
import { useCallback } from 'react'
import { useAppStore } from '../../../store'
import { buildPaneAccountRestartStartup } from '@/lib/agent-session/accounts/agent-account-restart-startup'
import type { TerminalPaneCloseController } from '../layout/close/use-terminal-pane-close-actions'
import type { AccountRestartAgent } from '@/store/terminals/terminal-contracts'

export function usePaneAccountRestartStartup({
  tabId,
  worktreeId
}: Pick<TerminalPaneCloseController, 'tabId' | 'worktreeId'>) {
  const buildAccountRestartStartup = useCallback(
    (agent: AccountRestartAgent, leafId: string) => {
      const state = useAppStore.getState()
      const tab = state.tabsByWorktree[worktreeId]?.find((candidate) => candidate.id === tabId)
      const ptyId = state.terminalLayoutsByTabId[tabId]?.ptyIdsByLeafId?.[leafId] ?? tab?.ptyId
      const notice = ptyId ? state.codexRestartNoticeByPtyId[ptyId] : undefined
      if (
        agent === 'codex' &&
        (!notice ||
          isSameCodexRestartNoticeAccount(
            { id: notice.previousAccountId, label: notice.previousAccountLabel },
            { id: notice.nextAccountId, label: notice.nextAccountLabel }
          ))
      ) {
        return codexRestartResumeStartup(
          state,
          worktreeId,
          tabId,
          leafId,
          tab?.startupCwd ?? undefined,
          ptyId
        )
      }
      return buildPaneAccountRestartStartup(agent, {
        tabId,
        worktreeId,
        leafId,
        shellOverride: tab?.shellOverride
      })
    },
    [tabId, worktreeId]
  )
  return { buildAccountRestartStartup }
}
