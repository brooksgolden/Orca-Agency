import type { TabsSlice, TabsSliceGet, TabsSliceSet } from './tabs-slice-contract'
import { buildActiveSurfacePatch } from './tabs-surface'
import { scheduleRuntimeGraphSync } from '@/runtime/sync-runtime-graph/graph-sync-scheduler'
import { moveParkedTerminalTabWorkspace } from '@/components/terminal-pane/parking/output-watchers/terminal-parked-watcher-registry'
import { sendLayoutApply } from '@/runtime/workspace-layout/commands/layout-apply-send'
import { layoutFramesFlowing } from '@/runtime/workspace-layout/frames/layout-frame-position'
import {
  projectTerminalTransfer,
  type OwnerMove,
  type TransferOptions
} from './tabs-workspace-transfer-project'
import { finishRestoreRefusedTransfer } from './tabs-workspace-transfer-restore-finish'
import { restoreRefusedRecords } from './tabs-workspace-transfer-restore'
import type { TransferSnapshot, TransferState } from './tabs-workspace-transfer-records'

/** How main answered one source batch. `ambiguous` is a transport failure: main may have committed. */
export type ReplyOutcome = 'accepted' | 'refused' | 'ambiguous'

let loggedAmbiguousTransfer = false

/** Why: main owns layout in current builds, so its frames redraw both folders; it must hear the move
 *  the window already drew or the source strip keeps the tab. Terminals keep their ids and panes. */
function recordMovesWithLayoutOwner(
  state: ReturnType<TabsSliceGet>,
  destinationId: string,
  moves: readonly { sourceId: string; move: OwnerMove }[],
  index: number | undefined,
  settle: (sourceId: string, tabIds: string[], outcome: ReplyOutcome) => void
): void {
  const bySource = new Map<string, OwnerMove[]>()
  for (const { sourceId, move } of moves) {
    bySource.set(sourceId, [...(bySource.get(sourceId) ?? []), move])
  }
  for (const [sourceId, sourceMoves] of bySource) {
    const tabIds = sourceMoves.map((move) => move.tabId)
    let settled = false
    const answer = (outcome: ReplyOutcome): void => {
      if (settled) {
        return
      }
      settled = true
      settle(sourceId, tabIds, outcome)
    }
    const sent = sendLayoutApply(
      state,
      sourceId,
      {
        type: 'moveTabToWorkspace',
        toWorkspace: destinationId,
        tabs: sourceMoves.map((move) => ({
          tabId: move.tabId,
          newTabId: move.tabId,
          newEntityId: move.entityId,
          ...(move.startupCwd ? { startupCwd: move.startupCwd } : {})
        })),
        groupId: sourceMoves[0].groupId,
        ...(index === undefined ? {} : { index })
      },
      {
        apply: () => answer('accepted'),
        // Why: as today, the window keeps its own copy of a workspace main routes elsewhere, so that is accepted.
        asToday: () => answer('accepted'),
        drawn: true,
        refused: (code) => answer(code === 'call_failed' ? 'ambiguous' : 'refused')
      }
    )
    // Why: false means a paired-server workspace the window still owns, so the window keeps today's ownership and the move stands.
    if (!sent) {
      answer('accepted')
    }
  }
}

/**
 * Pure inverse of a transfer for the tabs main refused. Only tabs still where the move left them
 * (in the destination at the post-move revision) come back; a tab moved on or closed is skipped.
 * `moveTabIds` is every tab in the whole move, so a multi-source move is only restored wholesale when all of it was refused.
 */
export function restoreRefusedTransfer(
  current: TransferState,
  before: TransferState,
  after: TransferState,
  sourceId: string,
  destinationId: string,
  tabIds: readonly string[],
  moveTabIds: readonly string[] = tabIds
): { patch: Partial<TransferState>; tabIds: string[]; terminalIds: string[] } | null {
  const records = restoreRefusedRecords(
    current,
    before,
    after,
    sourceId,
    destinationId,
    tabIds,
    moveTabIds
  )
  if (!records) {
    return null
  }
  return finishRestoreRefusedTransfer(current, before, after, sourceId, destinationId, records)
}

/** Move live terminal surfaces in one store update so a failed transfer cannot split the pane. */
export function createTabsWorkspaceTransferActions(
  set: TabsSliceSet,
  get: TabsSliceGet
): Pick<TabsSlice, 'moveTerminalTabToWorkspace' | 'moveTerminalTabsToWorkspace'> {
  /** Undoes the refused tabs from the move's own snapshot. Returns the tab ids actually restored. */
  const rollBackRefusedTransfer = (
    snapshot: TransferSnapshot,
    sourceId: string,
    destinationId: string,
    tabIds: readonly string[]
  ): string[] => {
    const result: { plan: ReturnType<typeof restoreRefusedTransfer> } = { plan: null }
    set((current) => {
      result.plan = restoreRefusedTransfer(
        current,
        snapshot.before,
        snapshot.after,
        sourceId,
        destinationId,
        tabIds,
        snapshot.movedTabIds
      )
      return result.plan ? result.plan.patch : current
    })
    if (!result.plan) {
      return []
    }
    for (const terminalId of result.plan.terminalIds) {
      moveParkedTerminalTabWorkspace(terminalId, destinationId, sourceId)
    }
    scheduleRuntimeGraphSync()
    return result.plan.tabIds
  }

  const move = (
    tabIds: readonly string[],
    destinationId: string,
    options?: TransferOptions
  ): boolean => {
    const transfers: {
      sourceId: string
      terminalTabId: string
      move: OwnerMove
    }[] = []
    const captured: { snapshot?: TransferSnapshot } = {}
    set((initial) => {
      let state = initial
      for (const id of tabIds) {
        const transfer = projectTerminalTransfer(state, id, destinationId, options)
        if (!transfer) {
          transfers.length = 0
          return initial
        }
        const { patch, sourceId, terminalTabId, ownerMove } = transfer
        transfers.push({ sourceId, terminalTabId, move: ownerMove })
        state = {
          ...state,
          ...patch,
          ...(state.activeWorktreeId === sourceId
            ? buildActiveSurfacePatch({ ...state, ...patch }, sourceId)
            : {})
        }
      }
      captured.snapshot = {
        before: initial,
        after: state,
        movedTabIds: transfers.map((item) => item.move.tabId)
      }
      return state
    })
    const snapshot = captured.snapshot
    if (transfers.length === 0 || !snapshot) {
      return false
    }
    for (const { sourceId, terminalTabId } of transfers) {
      moveParkedTerminalTabWorkspace(terminalTabId, sourceId, destinationId)
    }

    // The move's callbacks fire once, after every source batch has answered (or failed synchronously).
    const sourceIds = new Set(transfers.map((item) => item.sourceId))
    let outstanding = sourceIds.size
    const accepted: string[] = []
    const restored: string[] = []
    let finished = false
    const finish = (): void => {
      if (finished) {
        return
      }
      finished = true
      const destinationTabs = get().unifiedTabsByWorktree[destinationId] ?? []
      // Why: a tab moved away and back since this move has a higher revision, so its old acceptance must not fire callers.
      const stillThere = accepted.filter((id) => {
        const movedTab = destinationTabs.find((tab) => tab.id === id)
        if (!movedTab) {
          return false
        }
        const postMoveRevision = snapshot.after.tabsByWorktree[destinationId]?.find(
          (item) => item.id === movedTab.entityId
        )?.workspaceMoveRevision
        const liveRevision = get().tabsByWorktree[destinationId]?.find(
          (item) => item.id === movedTab.entityId
        )?.workspaceMoveRevision
        return (liveRevision ?? 0) === (postMoveRevision ?? 0)
      })
      if (stillThere.length > 0) {
        options?.onAccepted?.(stillThere)
      }
      if (restored.length > 0) {
        options?.onRefused?.(restored)
      }
      // Why: callers wait on this to clear their pending state, so it fires even when no tab was accepted or restored.
      options?.onSettled?.()
    }
    const settle = (sourceId: string, ids: string[], outcome: ReplyOutcome): void => {
      if (outcome === 'accepted') {
        accepted.push(...ids)
      } else if (outcome === 'refused') {
        restored.push(...rollBackRefusedTransfer(snapshot, sourceId, destinationId, ids))
      } else if (layoutFramesFlowing()) {
        // Why: while main's frame stream is open, its next frame redraws both workspaces from its truth, so the rollback converges either way.
        rollBackRefusedTransfer(snapshot, sourceId, destinationId, ids)
      } else if (!loggedAmbiguousTransfer) {
        // Why: with no frame stream nothing would correct a rollback, so the optimistic draw stays and is logged once.
        loggedAmbiguousTransfer = true
        console.warn('[layout-owner] move reply lost with no frame stream; keeping the drawn move')
      }
      outstanding -= 1
      if (outstanding === 0) {
        finish()
      }
    }
    recordMovesWithLayoutOwner(get(), destinationId, transfers, options?.index, settle)
    scheduleRuntimeGraphSync()
    get().recordFeatureInteraction?.('tab-splits')
    // Why: a move every tab of which was refused synchronously did nothing, so the caller sees false.
    return transfers.some((item) =>
      (get().unifiedTabsByWorktree[destinationId] ?? []).some((tab) => tab.id === item.move.tabId)
    )
  }
  return {
    moveTerminalTabToWorkspace: (tabId, destinationId, options) =>
      move([tabId], destinationId, options),
    moveTerminalTabsToWorkspace: (tabIds, destinationId, options) =>
      move(tabIds, destinationId, options)
  }
}
