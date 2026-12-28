import { useAppStore } from '../../../store/index'
import {
  applyBackgroundMountTabRestriction,
  canDeferColdActivationTabsForHost,
  planColdActivationTabDeferral,
  revealActivationDeferredTabs
} from './background-terminal-worktree-mount'
import { hasRegisteredRuntimeTerminalTab } from '../../../runtime/hosted-terminals/mounted-surfaces/mounted-terminal-tab-registry'
import { isParkRestorableTerminalPty } from '../../terminal-pane/parking/retention/terminal-hidden-view-parking'
import { canWatcherCoverParkedTerminalTab } from '../../terminal-pane/parking/output-watchers/parked-terminal-tab-coverage'
import { isRemoteRuntimePtyId } from '../../../../../shared/remote-runtime/remote-runtime-pty-id'
import { terminalProviderHasAuthoritativeSnapshot } from '../provider-snapshots/terminal-provider-snapshot-capability'
import { canDeferUnwatchedVisiblePartnerTab } from '../local-startup-pty-liveness'
import { getResolvedExecutionHostIdForWorktree } from '@/lib/workspace/ownership/resolved-worktree-execution-host'
import type { TerminalParkingFoundation } from './use-terminal-parking-foundation'
import { touchMountedWorktreeRecency } from './mounted-worktree-lru-eviction'

/** Applies cold-activation deferral to each visible split partner worktree other than the rendered one. */
export function applyVisibleSplitPartnerActivation(
  controller: TerminalParkingFoundation,
  renderedActiveWorktreeId: string,
  coldActivationDeferralEnabled: boolean
): void {
  const {
    activationDeferralPlanRevisionRef,
    activationDeferredMountTabIdsByWorktreeRef,
    activeTabIdByWorktree,
    activityTerminalPortals,
    backgroundMountTabIdsByWorktreeRef,
    groupsByWorktree,
    mountedWorktreeIdsRef,
    pairedRuntimeParkingEnvironmentIds,
    pendingStartupByTabId,
    tabsByWorktree
  } = controller
  const visibleWorkspaceIds = controller.visibleWorkspaceIds ?? []
  // A visible split partner must admit its selected terminal without mounting hidden siblings.
  for (const id of visibleWorkspaceIds) {
    if (id !== renderedActiveWorktreeId) {
      const hadRestriction = backgroundMountTabIdsByWorktreeRef.current.has(id)
      const freshPartner = !mountedWorktreeIdsRef.current.has(id) && !hadRestriction
      if (!hadRestriction && !freshPartner) {
        continue
      }
      const partnerTabs = tabsByWorktree[id] ?? []
      const partnerTabIds = new Set(partnerTabs.map((tab) => tab.id))
      const terminalEntityIdByUnifiedId = new Map(
        (useAppStore.getState().unifiedTabsByWorktree[id] ?? [])
          .filter((tab) => tab.contentType === 'terminal')
          .map((tab) => [tab.id, tab.entityId])
      )
      const immediateTabIds = new Set<string>()
      const admit = (tabId: string | null | undefined) => {
        if (!tabId) {
          return
        }
        const entityId = terminalEntityIdByUnifiedId.get(tabId) ?? tabId
        if (partnerTabIds.has(entityId)) {
          immediateTabIds.add(entityId)
        }
      }
      admit(activeTabIdByWorktree[id])
      for (const group of groupsByWorktree[id] ?? []) {
        admit(group.activeTabId)
      }
      for (const portal of activityTerminalPortals) {
        if (portal.worktreeId === id) {
          admit(portal.tabId)
        }
      }
      for (const tab of partnerTabs) {
        if (pendingStartupByTabId[tab.id] !== undefined) {
          admit(tab.id)
        }
      }
      if (freshPartner && coldActivationDeferralEnabled) {
        const state = useAppStore.getState()
        const partnerHostId = getResolvedExecutionHostIdForWorktree(state, id)
        if (
          canDeferColdActivationTabsForHost({
            executionHostId: partnerHostId,
            pairedRuntimeParkingEnvironmentIds
          })
        ) {
          const partnerTabById = new Map(partnerTabs.map((tab) => [tab.id, tab]))
          const installedDeferralPlan = planColdActivationTabDeferral({
            restrictions: backgroundMountTabIdsByWorktreeRef.current,
            deferredMountTabIdsByWorktree: activationDeferredMountTabIdsByWorktreeRef.current,
            worktreeId: id,
            allTabIds: partnerTabs.map((tab) => tab.id),
            isTabLive: (tabId, worktreeId) => hasRegisteredRuntimeTerminalTab(tabId, worktreeId),
            isTabDeferrable: (tabId) => {
              const tab = partnerTabById.get(tabId)
              if (!tab || tab.pendingActivationSpawn) {
                return false
              }
              const isPtyEligible = (ptyId: string): boolean =>
                isRemoteRuntimePtyId(ptyId)
                  ? isParkRestorableTerminalPty(ptyId, id, {
                      pairedRuntimeParkingEnvironmentIds
                    })
                  : terminalProviderHasAuthoritativeSnapshot(ptyId)
              return (
                canWatcherCoverParkedTerminalTab(id, tab, isPtyEligible) ||
                // Saved IDs are hints. The local startup inventory must prove
                // every PTY exited before this tab can wait without a watcher.
                canDeferUnwatchedVisiblePartnerTab(partnerHostId, tab, state)
              )
            },
            immediateTabIds
          })
          if (installedDeferralPlan) {
            activationDeferralPlanRevisionRef.current += 1
          }
        }
      }
      if (activationDeferredMountTabIdsByWorktreeRef.current.has(id)) {
        revealActivationDeferredTabs({
          restrictions: backgroundMountTabIdsByWorktreeRef.current,
          deferredMountTabIdsByWorktree: activationDeferredMountTabIdsByWorktreeRef.current,
          worktreeId: id,
          allTabIds: partnerTabs.map((tab) => tab.id),
          immediateTabIds
        })
      } else if (hadRestriction && immediateTabIds.size > 0) {
        applyBackgroundMountTabRestriction(
          backgroundMountTabIdsByWorktreeRef.current,
          mountedWorktreeIdsRef.current,
          id,
          [...immediateTabIds]
        )
      }
    }
    mountedWorktreeIdsRef.current.add(id)
    touchMountedWorktreeRecency(mountedWorktreeIdsRef.current, id)
  }
}
