import { readRuntimeStatuses } from '@/store/slices/runtime-status/views/runtime-status-owner'
import { mailWakeLaunchToken } from '@/lib/agent-session/resume/sleeping-agent-wake-requests'
import {
  getConnectionIdForWorktreeCopy,
  getConnectionIdFromState
} from '@/lib/workspace/ownership/connection-owner-resolution'
import { normalizeExecutionHostId } from '../../../../../../shared/execution-host/execution-host'
import { parseWorkspaceKey } from '../../../../../../shared/workspace/identity/workspace-scope'
import { useAppStore } from '@/store/index'
import { createNonSecureContextUuid as createBrowserUuid } from '../../../../../../shared/identifiers/non-secure-context-uuid'
import { buildAgentResumeStartupPlan } from '../../../../../../shared/agent-launch/startup/tui-agent-resume-startup'
import {
  resolveRuntimeHostReportedPlatform,
  resolveRuntimeHostTerminalWindowsShell,
  resolveSshHostReportedPlatform,
  resolveAgentResumeLaunchTarget
} from '@/lib/agent-session/resume/agent-resume-launch-target'
import {
  agentResumeOriginNamesAnotherExecutionHost,
  sleepingRecordNamesAnotherExecutionHost
} from '@/lib/agent-session/resume/sleeping-record-execution-host-scope'
import { resolveResumeLaunchRecipe } from '../../../../../../shared/agent-launch/choices/resume-launch-recipe'
import {
  isResumableTuiAgent,
  normalizeAgentProviderSession
} from '../../../../../../shared/agent-session/lifecycle/agent-session-resume'
import { agentProviderSessionsEqual } from '../../../../../../shared/agent-session/lifecycle/resume/agent-provider-session-equality'

import type { HeldPaneReopenOutcome } from '../../session-restore/newer-daemon/newer-daemon-hold-state'
import type { ColdRestoreAgentResumeStartup } from './fresh-spawn-types'

import type { ConnectPanePtySession } from '../connect-pane-pty-session'
import { savedTabResume } from '../saved-tab-resume'
import { savedResumePaths } from '../saved-resume-paths'
import { getAiVaultAgentProviderSession } from '../../../../../../shared/ai-vault/resume/ai-vault-resume-startup'
import { parseWslUncPath } from '../../../../../../shared/file-access/wsl-paths'
import {
  buildAiVaultResumeShellCommand,
  realHomeCodexResumeEnvDeletion
} from '../../../../../../shared/ai-vault/resume/ai-vault-resume-command'

export const NOT_REOPENED: HeldPaneReopenOutcome = { reopened: false, agentResumed: false }

type AppState = ReturnType<typeof useAppStore.getState>

/** The agent session a cold restore of this pane would resume; read-only, so pre-spawn checks can share it. */
export function findColdRestoreResumeSource(session: ConnectPanePtySession, state: AppState) {
  const entry = state.agentStatusByPaneKey.get(session.cacheKey)
  const sleepingRecordEntry = session.getSleepingRecordForPane(state)
  const sleepingRecord = sleepingRecordEntry?.record
  const liveEntry = entry && entry.state !== 'done' ? entry : null
  const agent = liveEntry ? liveEntry.agentType : sleepingRecord?.agent
  if (!agent || !isResumableTuiAgent(agent)) {
    return null
  }
  const providerSession = normalizeAgentProviderSession(
    liveEntry ? liveEntry.providerSession : sleepingRecord?.providerSession
  )
  return providerSession ? { agent, providerSession, liveEntry, sleepingRecordEntry } : null
}

export function bindBuildColdRestoreAgentResumeStartup(session: ConnectPanePtySession): void {
  session.buildColdRestoreAgentResumeStartup = (): ColdRestoreAgentResumeStartup | null => {
    if (session.pendingStartupCommand) {
      return null
    }
    const state = useAppStore.getState()
    const entry = state.agentStatusByPaneKey.get(session.cacheKey)
    const sleepingRecordEntry = session.getSleepingRecordForPane(state)
    const sleepingRecord = sleepingRecordEntry?.record

    const savedCandidate = !session.paneStartup?.command
      ? savedTabResume(
          state,
          session.deps.worktreeId,
          session.deps.tabId,
          session.executionHostId,
          session.cacheKey
        )
      : null
    // A verified launcher can outlive the real background conversation in hook and sleeping
    // metadata. Its persisted target is the session that must be resumed after a cold restart.
    const useSavedProof = Boolean(savedCandidate?.resumeLauncher)
    const useLiveEntry = entry && entry.state !== 'done' && !useSavedProof
    const saved =
      useSavedProof || (!useLiveEntry && !sleepingRecord && session.manager.getPanes().length === 1)
        ? savedCandidate
        : null
    if (
      saved &&
      entry?.providerSession &&
      (entry.agentType !== saved.agent ||
        (entry.providerSession.id !== saved.sessionId &&
          entry.providerSession.id !== saved.resumeLauncher?.sessionId))
    ) {
      return null
    }
    const agent = useLiveEntry
      ? entry.agentType
      : useSavedProof
        ? saved?.agent
        : (sleepingRecord?.agent ?? saved?.agent)
    if (!agent || !isResumableTuiAgent(agent)) {
      return null
    }
    const providerSession = normalizeAgentProviderSession(
      useLiveEntry
        ? entry.providerSession
        : ((useSavedProof ? undefined : sleepingRecord?.providerSession) ??
            (saved ? getAiVaultAgentProviderSession(saved) : undefined))
    )
    if (!providerSession) {
      return null
    }
    // Why: this is the second issuer of `--resume`, and the one that handles a quit/live record
    // whose pane still exists — the sweep hands those here rather than launching them. A session id
    // names a transcript on the machine that captured it, so replaying one over a pane now attached
    // to a different host answers `No conversation found`. Returning null leaves the pane with a
    // plain shell and the record intact, which the user can resume by hand.
    //
    // Two sources are consulted because either can be the one that knows. `session.executionHostId`
    // is the pane's own transport and is authoritative when set, but it is still unresolved on an
    // early reattach frame — and failing open on that frame is precisely when a wrong resume slips
    // out. The catalog's answer for the record's worktree covers that window.
    if (
      agentResumeOriginNamesAnotherExecutionHost(
        useLiveEntry ? entry.connectionId : sleepingRecord?.connectionId,
        session.executionHostId
      ) ||
      (sleepingRecord && sleepingRecordNamesAnotherExecutionHost(sleepingRecord, state))
    ) {
      return null
    }
    const matchingSleepingRecord =
      sleepingRecord?.agent === agent &&
      agentProviderSessionsEqual(agent, sleepingRecord.providerSession, providerSession)
        ? sleepingRecord
        : undefined
    // A live invocation takes the decision's answer, none included; only otherwise the saved record.
    const launchConfig = entry
      ? state.getAgentLaunchConfigForStatusEntry(entry)
      : matchingSleepingRecord?.launchConfig
    // Quote resume for the live pane’s effective Windows shell rather than the platform’s PowerShell default.
    // Why: a nested-SSH pane on a server runs on its SSH target; the pane's host names a worktree
    // copy, while a folder's own record carries its connection.
    const paneHostId = normalizeExecutionHostId(session.executionHostId)
    const connectionId =
      (paneHostId && parseWorkspaceKey(session.deps.worktreeId)?.type !== 'folder'
        ? getConnectionIdForWorktreeCopy(state, session.deps.worktreeId, paneHostId)
        : getConnectionIdFromState(state, session.deps.worktreeId)) ?? null
    const resumeTarget = resolveAgentResumeLaunchTarget({
      projectRuntime: session.projectRuntime,
      connectionId,
      executionHostId: session.executionHostId,
      worktreePath: session.worktree?.path,
      terminalWindowsShell: state.settings?.terminalWindowsShell,
      tabShellOverride: session.shellOverride,
      // Why the transport's runtime: the pane's own connection names the SSH target's owner.
      remotePlatform: resolveSshHostReportedPlatform(
        state,
        session.executionHostId,
        session.transport.getRuntimeEnvironmentId?.() ?? null,
        connectionId
      ),
      runtimeHostPlatform: resolveRuntimeHostReportedPlatform(
        readRuntimeStatuses(),
        session.executionHostId
      ),
      runtimeHostTerminalWindowsShell: resolveRuntimeHostTerminalWindowsShell(
        readRuntimeStatuses(),
        session.executionHostId
      )
    })
    const savedPaths = saved
      ? savedResumePaths(
          saved,
          session.worktree?.path,
          resumeTarget.platform,
          session.projectRuntime?.status === 'resolved' &&
            session.projectRuntime.runtime.kind === 'wsl'
            ? session.projectRuntime.runtime.distro
            : parseWslUncPath(session.worktree?.path ?? '')?.distro
        )
      : null
    if (saved && !savedPaths) {
      return null
    }
    const startupPlan = buildAgentResumeStartupPlan({
      agent,
      providerSession,
      cmdOverrides: state.settings?.agentCmdOverrides ?? {},
      ...resolveResumeLaunchRecipe(launchConfig, agent, providerSession),
      platform: resumeTarget.platform,
      agentHostPlatform: resumeTarget.agentHostPlatform,
      shell: resumeTarget.shell,
      resumeInLaunchCwd: agent === 'codex',
      launchCwd: session.worktree?.path
    })
    if (!startupPlan) {
      return null
    }
    const coldRestoreLaunchToken = mailWakeLaunchToken(sleepingRecord) ?? createBrowserUuid()
    return {
      agent,
      command: saved
        ? buildAiVaultResumeShellCommand({
            resumeCommand: startupPlan.launchCommand,
            cwd: savedPaths?.cwd ?? null,
            platform: resumeTarget.platform,
            shell: resumeTarget.shell,
            codexHome: savedPaths?.codexHome ?? null,
            clearEnvNames: realHomeCodexResumeEnvDeletion(saved).envToDelete
          })
        : startupPlan.launchCommand,
      env: {
        ...startupPlan.env,
        ORCA_AGENT_LAUNCH_TOKEN: coldRestoreLaunchToken
      },
      launchConfig: startupPlan.launchConfig,
      resumeProviderSession: providerSession,
      connectionId:
        entry?.connectionId !== undefined
          ? entry.connectionId
          : matchingSleepingRecord?.connectionId,
      resumeOrigin: 'saved',
      resumeSource: {
        cancelled: false,
        ...(matchingSleepingRecord ? { record: matchingSleepingRecord } : {}),
        ...(useLiveEntry && entry
          ? {
              expectedStatus: {
                paneKey: session.cacheKey,
                receivedAt: entry.updatedAt,
                stateStartedAt: entry.stateStartedAt
              }
            }
          : {})
      },
      launchToken: coldRestoreLaunchToken,
      useLiveEntry: Boolean(useLiveEntry),
      hasSleepingRecord: Boolean(sleepingRecord),
      sleepingRecordEntry
    }
  }
}

/** Keeps the reattach fallback's actual fresh-agent outcome with the pane's start. */
export function reopenPaneAfterMissingReattach(
  session: ConnectPanePtySession,
  startup: ColdRestoreAgentResumeStartup | null,
  resumedAgent: (ptyId: string) => boolean
): Promise<HeldPaneReopenOutcome> {
  let resumeUnavailable = false
  return session
    .startFreshColdRestoreAgentResume(startup, {
      forceBlankRestoredViewport: true,
      onAgentResumeUnavailable: () => {
        resumeUnavailable = true
      }
    })
    .then(
      (ptyId: string | null) => ({
        reopened: ptyId !== null,
        agentResumed: ptyId !== null && resumedAgent(ptyId) && !resumeUnavailable
      }),
      () => NOT_REOPENED
    )
}
