import type { AutomationRun } from '../../../shared/automations/history/automation-run'
import { parsePaneKey } from '../../../shared/workspace-layout/stable-pane-id'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host/execution-host'

type WorkspaceSessionReader = Pick<OrcaRuntimeService, 'getWorkspaceSessionForWorktree'>

/** The tab and group fields on-screen checks read; a full workspace session satisfies it. */
export type OnScreenSessionFields = {
  unifiedTabs?: Record<string, { id: string; groupId: string }[]>
  tabGroups?: Record<string, { id: string; activeTabId: string | null }[]>
}

/** Whether the run's tab is on the desktop now: its worktree is the active one and the tab is
 *  its group's active tab, so a split's other visible groups count too. A remembered tab does not. */
export function isRunTabOnScreen(
  worktreeSession: OnScreenSessionFields | null | undefined,
  activeWorktreeId: string | null | undefined,
  run: AutomationRun
): boolean {
  const worktreeId = run.workspaceId
  if (!worktreeId || !run.terminalSessionId || activeWorktreeId !== worktreeId) {
    return false
  }
  const tab = worktreeSession?.unifiedTabs?.[worktreeId]?.find(
    (candidate) => candidate.id === run.terminalSessionId
  )
  const group = worktreeSession?.tabGroups?.[worktreeId]?.find(
    (candidate) => candidate.id === tab?.groupId
  )
  return Boolean(tab) && group?.activeTabId === tab?.id
}

/** The desktop's active worktree lives in the local partition, which renderer saves keep
 *  current. */
export function runTabOnScreen(
  runtime: Pick<
    OrcaRuntimeService,
    'getWorkspaceSessionForWorktree' | 'getWorkspaceSessionForHost'
  >,
  run: AutomationRun
): boolean {
  const worktreeSession = run.workspaceId
    ? runtime.getWorkspaceSessionForWorktree(run.workspaceId)
    : null
  const local = runtime.getWorkspaceSessionForHost(LOCAL_EXECUTION_HOST_ID)
  return isRunTabOnScreen(worktreeSession, local?.activeWorktreeId, run)
}

/** A desktop visit stamps the shown tab's focus; main-created run tabs start unstamped. */
export function runTabFocusedAt(
  runtime: WorkspaceSessionReader,
  run: AutomationRun
): number | null {
  const tabs = run.workspaceId
    ? runtime.getWorkspaceSessionForWorktree(run.workspaceId)?.unifiedTabs?.[run.workspaceId]
    : undefined
  return tabs?.find((tab) => tab.id === run.terminalSessionId)?.lastFocusedAt ?? null
}

function runPaneLayout(runtime: WorkspaceSessionReader, run: AutomationRun) {
  const pane = parsePaneKey(run.terminalPaneKey ?? '')
  const layout =
    pane && run.workspaceId
      ? runtime.getWorkspaceSessionForWorktree(run.workspaceId)?.terminalLayoutsByTabId?.[
          pane.tabId
        ]
      : undefined
  return pane && layout ? { leafId: pane.leafId, layout } : null
}

/** A sleep keeps the run's pane bound to its PTY to resume; a close or a respawned pane does
 *  not. */
export function runPaneKeepsRunPty(runtime: WorkspaceSessionReader, run: AutomationRun): boolean {
  const found = runPaneLayout(runtime, run)
  return Boolean(
    found && run.terminalPtyId && found.layout.ptyIdsByLeafId?.[found.leafId] === run.terminalPtyId
  )
}

/** The PTY the layout binds the run's pane to; null when unbound, which a sleep also looks like. */
export function runPaneBoundPtyId(
  runtime: WorkspaceSessionReader,
  run: AutomationRun
): string | null {
  const found = runPaneLayout(runtime, run)
  return found?.layout.ptyIdsByLeafId?.[found.leafId] ?? null
}
