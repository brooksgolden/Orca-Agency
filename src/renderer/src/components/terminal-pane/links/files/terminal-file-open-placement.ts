import type { useAppStore } from '@/store/index'
import type {
  captureEditorOpenLinkIntent,
  findTerminalOriginGroupId
} from '@/store/slices/editor/tabs/editor-open-target-group'
import { isLiveLinkOpenGroup } from '@/lib/links/placement/link-open-intent'
import type { resolveLinkedFileEditorTarget } from '../../host-files/terminal-file-editor-target'

type PlacementState = ReturnType<typeof useAppStore.getState>
type LinkIntent = ReturnType<typeof captureEditorOpenLinkIntent>
type ResolvedEditorTarget = ReturnType<typeof resolveLinkedFileEditorTarget>

/** Decides whether a terminal link open stays in the group that held the origin terminal. */
export function resolveTerminalFilePlacementIntent(input: {
  placementState: PlacementState
  linkIntent: LinkIntent
  originGroupAtActivation: ReturnType<typeof findTerminalOriginGroupId>
  worktreeId: string
  targetWorktreeId: ResolvedEditorTarget['worktreeId']
  targetExecutionHostId: ResolvedEditorTarget['executionHostId']
  clientLocal: boolean
}): LinkIntent {
  const {
    placementState,
    linkIntent,
    originGroupAtActivation,
    worktreeId,
    targetWorktreeId,
    targetExecutionHostId,
    clientLocal
  } = input
  const originStillPresent =
    linkIntent &&
    (placementState.unifiedTabsByWorktree[worktreeId] ?? []).some(
      (tab) =>
        tab.id === linkIntent.sourceTabId &&
        tab.groupId === originGroupAtActivation &&
        (tab.executionHostId ?? null) === linkIntent.hostId
    )
  return linkIntent &&
    !linkIntent.targetGroupId &&
    originStillPresent &&
    originGroupAtActivation &&
    targetWorktreeId === worktreeId &&
    !clientLocal &&
    (linkIntent.hostId === null || linkIntent.hostId === targetExecutionHostId) &&
    isLiveLinkOpenGroup(placementState, targetWorktreeId, originGroupAtActivation)
    ? { ...linkIntent, targetGroupId: originGroupAtActivation }
    : linkIntent
}
