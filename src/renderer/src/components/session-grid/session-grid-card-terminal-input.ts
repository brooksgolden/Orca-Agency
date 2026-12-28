import { useMemo } from 'react'
import { acceptedAgentStatuses } from '@/store/slices/agent-status/status-ownership/accepted-agent-statuses'
import { useAppStoreFields, useAppStoreKey } from '@/store/use-app-store-keys'
import { readDashboardClientHost } from '@/components/dashboard/snapshot/dashboard-client-host'
import { resolveDashboardCardTerminalInput } from '@/components/dashboard/snapshot/dashboard-card-terminal-input'
import type { DashboardCardTerminalInput } from '../../../../shared/agent-status/presentation/dashboard-snapshot'
import type { SessionGridItem } from '../../../../shared/session-grid-types'

/** Resolved per card, not in the grid's item memo: the resolver reads a dozen slices that memo must not rerun every card on. */
export function useSessionGridCardTerminalInput(
  item: SessionGridItem
): DashboardCardTerminalInput | null {
  const { ptyId, paneKey, worktreeId, cwd, shellOverride, launchAgent } = item
  const state = useAppStoreFields(
    [
      'repos',
      'worktreesByRepo',
      'detectedWorktreesByRepo',
      'folderWorkspaces',
      'projectGroups',
      'settings',
      'sshConnectionStates',
      'sshStateByEnvironment',
      'runtimeStatusByEnvironmentId',
      'restoredRuntimeHostIdByWorkspaceSessionKey',
      'runtimeEnvironments',
      'runtimeEnvironmentCatalogHydrated',
      'removedRuntimeEnvironmentIds'
    ],
    (picked) => picked
  )
  // Why: each pane's entry is selected on its own, so another pane's status publish returns the same value and does not rerender this card.
  const foregroundAgent = useAppStoreKey('paneForegroundAgentByPaneKey', (byPane) =>
    paneKey ? byPane[paneKey] : undefined
  )
  const agentStatus = useAppStoreKey('agentStatusByPaneKey', (byPane) =>
    paneKey ? byPane.get(paneKey) : undefined
  )
  const launchConfig = useAppStoreKey('agentLaunchConfigByPaneKey', (byPane) =>
    paneKey ? byPane[paneKey] : undefined
  )

  return useMemo(() => {
    if (!ptyId || !paneKey) {
      return null
    }
    const clientHost = readDashboardClientHost()
    return resolveDashboardCardTerminalInput(
      {
        ...state,
        paneForegroundAgentByPaneKey: foregroundAgent ? { [paneKey]: foregroundAgent } : {},
        agentStatusByPaneKey: acceptedAgentStatuses(agentStatus ? [[paneKey, agentStatus]] : []),
        agentLaunchConfigByPaneKey: launchConfig ? { [paneKey]: launchConfig } : {}
      },
      {
        ptyId,
        worktreeId,
        paneKey,
        cwd,
        shellOverride,
        launchAgent,
        clientPlatform: clientHost.platform,
        userAgent: clientHost.userAgent,
        osRelease: clientHost.osRelease
      }
    )
  }, [
    state,
    foregroundAgent,
    agentStatus,
    launchConfig,
    ptyId,
    paneKey,
    worktreeId,
    cwd,
    shellOverride,
    launchAgent
  ])
}
