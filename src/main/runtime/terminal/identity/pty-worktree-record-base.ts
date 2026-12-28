import { getPtyExecutionHost } from '../../../../shared/terminal/pty/lifecycle/terminal-execution-host'
import type { RuntimePtyWorktreeRecord } from '../records/runtime-terminal-state-records'
import { parseAppSshPtyId } from '../../../../shared/remote-runtime/ssh/ssh-pty-id'
import { mainDecidesLeafLiveness } from '../surface/main-terminal-surfaces'
import { mainPaneRecordFacts, noteMainPaneRecordChange } from '../surface/main-pane-record-change'
import { inferWorktreeIdFromPtyId } from '../../workspaces/catalog/runtime-worktree-path-identity'
import { indexPersistedPtySurfaceBindings } from './runtime-worktree-binding-index'
import { hasPersistedTerminalMoveEvidence } from '../../persisted-terminal-move-evidence'
import type { PtyProcessInfo } from '../../../providers/pty/process-info'
import { RuntimeWorkspaceRepoScanRefresh } from '../../workspaces/catalog/workspace-repo-scan-refresh'

export abstract class OrcaRuntimeWithRecordPtyWorktreeBase extends RuntimeWorkspaceRepoScanRefresh {
  resolveLocalTerminalMoveWorkspace(session: PtyProcessInfo): string | null {
    const executionHost = getPtyExecutionHost(session.id)
    if (parseAppSshPtyId(session.id) || (executionHost && executionHost !== 'local')) {
      return null
    }
    const live = this.ptysById.get(session.id)
    // The graph can arrive before the persistence write. Require the observed incarnation and a current surface.
    if (
      session.incarnationId &&
      live?.incarnationId === session.incarnationId &&
      !live.connectionId &&
      [...this.leaves.values()].some(
        (leaf) => leaf.ptyId === session.id && leaf.worktreeId === live.worktreeId
      )
    ) {
      return live.worktreeId
    }
    const surface = indexPersistedPtySurfaceBindings(
      this.store?.getWorkspaceSession?.('local')
    ).get(session.id)
    if (
      hasPersistedTerminalMoveEvidence(
        surface,
        session.incarnationId,
        session.worktreeId ?? inferWorktreeIdFromPtyId(session.id) ?? undefined,
        null
      )
    ) {
      return surface?.worktreeId ?? null
    }
    return null
  }

  /** Switch-on, a pane main owns is no proof its terminal runs: its record decides (L80). */
  protected mainDecidesLiveness(worktreeId: string): boolean {
    return mainDecidesLeafLiveness(this, worktreeId)
  }

  /** An inventory's connection verdict; main's panes that bind the terminal re-compose. */
  protected setPtyConnected(pty: RuntimePtyWorktreeRecord, connected: boolean): void {
    const prior = mainPaneRecordFacts(pty)
    this.terminalIdentity.setPtyConnected(pty, connected)
    pty.disconnectedAt = connected ? null : (pty.disconnectedAt ?? Date.now())
    if (!prior?.connected && connected) {
      this.onPtyConnectedLive(pty.ptyId)
    }

    noteMainPaneRecordChange(this, prior, pty)
  }

  protected abstract nextTitleObservationSequence(): number

  protected abstract setPtyManagementTitleFromObservedTitle(
    pty: RuntimePtyWorktreeRecord,
    title: string | null | undefined,
    observedAt: number
  ): void

  protected abstract invalidatePtyIncarnationHandle(ptyId: string): void

  /** Invoked only when a PTY is created or its worktree/connection changes (off the output hot path). */
  protected onPtyWorkspaceAssigned(_pty: RuntimePtyWorktreeRecord): void {}
}
