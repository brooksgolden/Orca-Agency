import type { TerminalAgent } from '../../../../shared/agent-status/identity/terminal-agent'
import { withTimeoutResult } from '../../../../shared/concurrency/promise-timeout-fallback'
import { TERMINAL_INTERACTIVE_WAIT_PROBE_TIMEOUT_MS } from '../wait/terminal-interactive-probe-budget'
import type { LocalPtyAgentOwnerObservation } from '../../local-pty-agent-owner-observation'
import type {
  PtyForegroundAgentRefresh,
  PtyForegroundProcessRead,
  PtyForegroundProcessReadEntry
} from './pty-foreground-observation-state'
import type { RuntimePtyWorktreeRecord } from '../records/runtime-terminal-state-records'
import type { Dependencies } from './runtime-pty-foreground-agent-types'

export abstract class RuntimePtyForegroundAgentBase {
  protected readonly refreshes = new Map<string, PtyForegroundAgentRefresh>()
  protected readonly reads = new Map<string, PtyForegroundProcessReadEntry>()
  protected readonly delayedTitles = new Map<string, number>()
  protected readonly observedLaunches = new WeakMap<
    RuntimePtyWorktreeRecord,
    {
      agent: RuntimePtyWorktreeRecord['launchAgent']
      token: string | null
      incarnation: string | null
    }
  >()
  protected readonly ownerProofs = new WeakMap<
    RuntimePtyWorktreeRecord,
    {
      agent: RuntimePtyWorktreeRecord['launchAgent']
      token: string | null
      incarnation: string | null
      readAgent: RuntimePtyWorktreeRecord['foregroundAgent']
      nativeStatus: RuntimePtyWorktreeRecord['lastAgentStatus']
      observation: LocalPtyAgentOwnerObservation
    }
  >()
  protected readonly identifies = new Map<string, Promise<TerminalAgent | null>>()
  // A scan's recognized agent for a version name holds while that name stays in the foreground.
  protected readonly confirmedByPtyId = new Map<
    string,
    { foregroundName: string; agent: TerminalAgent }
  >()
  // Dropped when a load() read or forget() supersedes the PTY's foreground, so an older scan cannot write.
  // Identify reads never write foregroundAgent, so they leave a running scan's answer standing.
  protected readonly foregroundEpochs = new Map<string, object>()

  constructor(protected readonly deps: Dependencies) {}

  read(ptyId: string, afterTitle = 0): Promise<PtyForegroundProcessRead> | null {
    const controller = this.deps.getController()
    if (!controller) {
      return null
    }
    const pending = this.reads.get(ptyId)
    if (pending?.controller === controller && pending.startedAfterTitleObservation >= afterTitle) {
      return pending.promise
    }
    if (pending?.controller === controller) {
      return pending.promise.then(
        () => this.read(ptyId, afterTitle) ?? { controller, process: null, available: false }
      )
    }
    const unavailable: PtyForegroundProcessRead = { controller, process: null, available: false }
    let processRead: Promise<string | null>
    try {
      processRead = Promise.resolve(controller.getForegroundProcess(ptyId))
    } catch {
      const entry: PtyForegroundProcessReadEntry = {
        controller,
        startedAfterTitleObservation: afterTitle,
        promise: Promise.resolve(unavailable)
      }
      entry.promise = entry.promise.finally(() => this.deleteRead(ptyId, entry))
      this.reads.set(ptyId, entry)
      return entry.promise
    }
    let entry: PtyForegroundProcessReadEntry
    const promise = processRead
      .then((process) => ({ controller, process, available: true }))
      .catch(() => unavailable)
      .finally(() => this.deleteRead(ptyId, entry))
    entry = { controller, startedAfterTitleObservation: afterTitle, promise }
    this.reads.set(ptyId, entry)
    return entry.promise
  }

  refresh(ptyId: string, afterTitle = 0): Promise<boolean> {
    const pending = this.refreshes.get(ptyId)
    if (pending) {
      pending.requestedAfterTitleObservation = Math.max(
        pending.requestedAfterTitleObservation,
        afterTitle
      )
      return pending.promise
    }
    const entry: PtyForegroundAgentRefresh = {
      promise: Promise.resolve(false),
      startedAfterTitleObservation: afterTitle,
      requestedAfterTitleObservation: afterTitle
    }
    entry.promise = (async () => {
      let changed = false
      // A title after this load started can name a newer foreground, even when this load changed it.
      do {
        entry.startedAfterTitleObservation = entry.requestedAfterTitleObservation
        changed = (await this.load(ptyId, entry.startedAfterTitleObservation)) || changed
      } while (entry.requestedAfterTitleObservation > entry.startedAfterTitleObservation)
      return changed
    })().finally(() => {
      if (this.refreshes.get(ptyId) === entry) {
        this.refreshes.delete(ptyId)
      }
    })
    this.refreshes.set(ptyId, entry)
    return entry.promise
  }

  /**
   * Null when launch, foreground, or command evidence owns the pane, or `isCandidate` declines; resolves undefined only on timeout.
   * Not stored on the pty: a dialog declined before any title would leave no title transition to clear it.
   */
  identifyUnowned(
    ptyId: string,
    isCandidate: () => boolean
  ): Promise<TerminalAgent | null | undefined> | null {
    const pty = this.deps.getPty(ptyId)
    if (
      !pty ||
      (pty.launchAgent ?? pty.foregroundAgent ?? pty.launchCommandAgent) ||
      !isCandidate()
    ) {
      return null
    }
    let pending = this.identifies.get(ptyId)
    if (!pending) {
      pending = this.identifyForeground(ptyId).finally(() => this.identifies.delete(ptyId))
      this.identifies.set(ptyId, pending)
    }
    return withTimeoutResult(pending, TERMINAL_INTERACTIVE_WAIT_PROBE_TIMEOUT_MS).then((result) =>
      result.ok ? result.value : undefined
    )
  }

  getPending(ptyId: string, afterTitle: number): Promise<boolean> | undefined {
    return this.refreshes.has(ptyId) ? this.refresh(ptyId, afterTitle) : undefined
  }

  getReads(): ReadonlyMap<string, PtyForegroundProcessReadEntry> {
    return this.reads
  }

  delaySnapshot(ptyId: string, titleAt: number, refresh: Promise<boolean>): void {
    this.delayedTitles.set(ptyId, titleAt)
    void refresh.then((changed) => {
      if (this.delayedTitles.get(ptyId) !== titleAt) {
        return
      }
      this.delayedTitles.delete(ptyId)
      this.deps.finishDelayedSnapshot(ptyId, changed)
    })
  }

  hasDelayedSnapshot(ptyId: string): boolean {
    return this.delayedTitles.has(ptyId)
  }

  forget(ptyId: string): void {
    this.delayedTitles.delete(ptyId)
    this.confirmedByPtyId.delete(ptyId)
    this.foregroundEpochs.delete(ptyId)
  }

  protected abstract load(ptyId: string, afterTitle: number): Promise<boolean>
  abstract identifyForeground(ptyId: string): Promise<TerminalAgent | null>
  protected abstract deleteRead(ptyId: string, entry: PtyForegroundProcessReadEntry): void
}
