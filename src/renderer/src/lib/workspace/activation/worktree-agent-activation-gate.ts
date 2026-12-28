import { sleepingAgentRecordIndex } from '@/store/terminals/sleep/sleeping-agent-record-index'
import { useAppStore } from '@/store/index'
import type { PtyListedSession } from '../../../../../shared/terminal/pty/lifecycle/pty-listed-session'
import { ptySessionOwnerIds } from '../../../../../shared/terminal/pty/lifecycle/pty-session-id-format'
import { worktreeIdsEqual } from '../../../../../shared/worktree/id'
import { listActivationPtySessions } from './worktree-activation-pty-inventory'
import { resumeSleepingAgentSessionsForWorktree } from '../../agent-session/resume/resume-sleeping-agent-session'
import type { ResumeSleepingAgentSessionsOptions } from '../../agent-session/resume/sleeping-agent-session-launch'
import '../../agent-session/resume/sleeping-agent-pane-ownership'
import { getProviderSessionClaimKey } from '../../../../../shared/agent-session/lifecycle/resume/sleeping-record-legacy-pane-key'
import {
  adoptLiveWorkspacePtySurfaces,
  type LiveSurfaceAdoptionStore
} from './worktree-agent-live-surface-adoption'

import {
  type LiveTerminalSurfaceOwnerIndex,
  readWorktreeLiveTerminalSurfaceOwners
} from '../ownership/worktree-live-terminal-surface-owners'
import {
  readWorktreeStructuredActivationInventory,
  type StructuredActivationInventory
} from './worktree-agent-structured-inventory'
import {
  hasStructuredSession,
  sessionBelongsToWorkspace,
  mintedBeforeIdentityMigration,
  liveSleepingAgentClaims
} from './worktree-agent-activation-helpers'

export type ActivationStore = LiveSurfaceAdoptionStore &
  Pick<
    ReturnType<typeof useAppStore.getState>,
    'sleepingAgentSessionsByPaneKey' | 'unifiedTabsByWorktree' | 'worktreesByRepo'
  >

type ActivationGateDeps = {
  getState: () => ActivationStore
  awaitReady?: () => Promise<boolean>
  listSessions: () => Promise<PtyListedSession[]>
  /** Host-recorded PTY→surface ownership; null when the host could not answer. */
  listSurfaceOwners: (worktreeId: string) => Promise<LiveTerminalSurfaceOwnerIndex | null>
  hasStructuredSession?: (worktreeId: string) => Promise<boolean | StructuredActivationInventory>
  resume: (worktreeId: string, options?: ResumeSleepingAgentSessionsOptions) => number
}

export type WorktreeAgentActivationOutcome =
  | 'adopted'
  | 'structured'
  | 'resumed'
  | 'empty'
  | 'blocked'

const inFlightByWorktreeId = new Map<string, Promise<WorktreeAgentActivationOutcome>>()
const WORKSPACE_SESSION_READY_TIMEOUT_MS = 30_000

export function waitForWorkspaceSessionReady(): Promise<boolean> {
  const isReady = () => {
    const state = useAppStore.getState()
    return state.workspaceSessionReady && state.terminalStartupRestorationReady
  }
  if (isReady()) {
    return Promise.resolve(true)
  }
  return new Promise((resolve) => {
    let unsubscribe: (() => void) | null = null
    const settle = (ready: boolean) => {
      clearTimeout(timeout)
      unsubscribe?.()
      resolve(ready)
    }
    const timeout = setTimeout(() => settle(isReady()), WORKSPACE_SESSION_READY_TIMEOUT_MS)
    unsubscribe = useAppStore.subscribe((state) => {
      if (state.workspaceSessionReady && state.terminalStartupRestorationReady) {
        settle(true)
      }
    })
    if (isReady()) {
      settle(true)
    }
  })
}

export function workspaceHasSleepingAgentSessions(
  state: Pick<ReturnType<typeof useAppStore.getState>, 'sleepingAgentSessionsByPaneKey'>,
  worktreeId: string
): boolean {
  return sleepingAgentRecordIndex
    .entries(state.sleepingAgentSessionsByPaneKey, worktreeId)
    .map(([, record]) => record)
    .some((record) => record.worktreeId === worktreeId)
}

export async function runWorktreeAgentActivationGate(
  worktreeId: string,
  deps: ActivationGateDeps
): Promise<WorktreeAgentActivationOutcome> {
  try {
    if (deps.awaitReady && !(await deps.awaitReady())) {
      return 'blocked'
    }
  } catch {
    return 'blocked'
  }
  let structured = false
  let structuredInventory: StructuredActivationInventory | null = null
  try {
    const reportedStructuredSession = await deps.hasStructuredSession?.(worktreeId)
    if (
      typeof reportedStructuredSession === 'object' &&
      reportedStructuredSession.snapshot.initialSurfaceLaunch
    ) {
      return 'blocked'
    }
    structuredInventory =
      typeof reportedStructuredSession === 'object' ? reportedStructuredSession : null
    structured = Boolean(
      hasStructuredSession(deps.getState(), worktreeId) || reportedStructuredSession
    )
  } catch {
    return 'blocked'
  }

  const structuredTabs = structuredInventory?.snapshot.tabs.filter(
    (tab) => tab.type === 'agent-session'
  )
  if (structuredTabs?.some((tab) => !structuredInventory?.ownerBySessionId.has(tab.sessionId))) {
    return 'blocked'
  }
  if (
    structured &&
    !structuredInventory &&
    workspaceHasSleepingAgentSessions(deps.getState(), worktreeId)
  ) {
    return 'blocked'
  }

  let sessions: PtyListedSession[]
  try {
    sessions = await deps.listSessions()
  } catch {
    // Inventory uncertainty cannot authorize a second writer.
    return 'blocked'
  }

  // Why either signal rather than a preference: a relay row's worktreeId can be seeded from the
  // host's own ORCA_WORKTREE_ID, so it must widen the id-prefix match, never replace it — a session
  // dropped from this set is a live agent the gate would fork a second writer onto.
  const priorOwnerIds = ptySessionOwnerIds(worktreeId, deps.getState().worktreesByRepo).slice(1)
  const liveWorkspaceSessions = sessions.filter(
    (session) =>
      (session.worktreeId !== undefined && worktreeIdsEqual(session.worktreeId, worktreeId)) ||
      sessionBelongsToWorkspace(session.id, worktreeId) ||
      mintedBeforeIdentityMigration(session, priorOwnerIds)
  )
  // Killing sessions may be user-closed panes; never resurrect surfaces, but still count their live work.
  const adoptablePtyIds = liveWorkspaceSessions
    .filter((session) => session.exiting !== true)
    .map((session) => session.id)
  let liveSurfaceAdopted = false
  if (adoptablePtyIds.length > 0) {
    // Unreadable census neither adopts nor mints; report empty so caller can provide a usable surface, not adopted-with-nothing (STA-5701).
    const adoption = await adoptLiveWorkspacePtySurfaces(
      deps.getState,
      worktreeId,
      adoptablePtyIds,
      deps.listSurfaceOwners
    )
    liveSurfaceAdopted = adoption.surfaced
    // A live agent the user can no longer see has to be diagnosable from the console.
    if (adoption.declinedPtyIds.length > 0) {
      console.warn('[worktree-activation] live PTYs left without a surface', {
        worktreeId,
        declinedPtyIds: adoption.declinedPtyIds
      })
    }
    if (liveSurfaceAdopted && !workspaceHasSleepingAgentSessions(deps.getState(), worktreeId)) {
      return 'adopted'
    }
  }

  if (structured && !workspaceHasSleepingAgentSessions(deps.getState(), worktreeId)) {
    return 'structured'
  }
  const store = deps.getState()
  const claims = liveSleepingAgentClaims(
    store,
    worktreeId,
    liveWorkspaceSessions,
    structuredInventory
  )
  const hasUnclaimedRecovery = sleepingAgentRecordIndex
    .entries(store.sleepingAgentSessionsByPaneKey, worktreeId)
    .map(([, record]) => record)
    .some(
      (record) =>
        record.worktreeId === worktreeId && !claims.keys.has(getProviderSessionClaimKey(record))
    )
  // A surfaced PTY without a conversation claim may still own the sleeping session.
  if (
    hasUnclaimedRecovery &&
    liveWorkspaceSessions.some(
      (session) => session.agentOwnership !== 'absent' && !claims.claimedPtyIds.has(session.id)
    )
  ) {
    return 'blocked'
  }
  const launched = deps.resume(worktreeId, { skipClaimKeys: claims.keys })
  // Empty directs caller to seed, not a claim the host has nothing; caller rechecks its own guards.
  return launched > 0
    ? 'resumed'
    : liveSurfaceAdopted
      ? 'adopted'
      : structured
        ? 'structured'
        : 'empty'
}

export function gateWorktreeAgentActivation(
  worktreeId: string,
  resumeOptions?: ResumeSleepingAgentSessionsOptions
): Promise<WorktreeAgentActivationOutcome> {
  const existing = inFlightByWorktreeId.get(worktreeId)
  if (existing) {
    return existing
  }
  const resume = (id: string, options?: ResumeSleepingAgentSessionsOptions): number => {
    if (!resumeOptions) {
      return resumeSleepingAgentSessionsForWorktree(id, options)
    }
    const skipClaimKeys = new Set([
      ...(resumeOptions.skipClaimKeys ?? []),
      ...(options?.skipClaimKeys ?? [])
    ])
    return resumeSleepingAgentSessionsForWorktree(id, { ...resumeOptions, skipClaimKeys })
  }
  const gate = runWorktreeAgentActivationGate(worktreeId, {
    getState: () => useAppStore.getState(),
    awaitReady: waitForWorkspaceSessionReady,
    listSessions: () =>
      typeof window === 'undefined'
        ? Promise.resolve([])
        : listActivationPtySessions(useAppStore.getState(), worktreeId),
    listSurfaceOwners: readWorktreeLiveTerminalSurfaceOwners,
    hasStructuredSession: readWorktreeStructuredActivationInventory,
    resume
  }).finally(() => {
    if (inFlightByWorktreeId.get(worktreeId) === gate) {
      inFlightByWorktreeId.delete(worktreeId)
    }
  })
  inFlightByWorktreeId.set(worktreeId, gate)
  return gate
}
