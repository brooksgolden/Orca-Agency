import { sleepingAgentRecordIndex } from '@/store/terminals/sleep/sleeping-agent-record-index'
import type { PtyListedSession } from '../../../../../shared/terminal/pty/lifecycle/pty-listed-session'
import { isPtySessionMintedFor } from '../../../../../shared/terminal/pty/lifecycle/pty-session-id-format'
import {
  parsePtySessionId,
  PTY_SESSION_ID_SEPARATOR,
  windowsDriveSeparatorKey
} from '../../../../../shared/terminal/pty/lifecycle/pty-session-id-format'
import { parsePaneKey } from '../../../../../shared/workspace-layout/stable-pane-id'
import { parseWorkspaceKey } from '../../../../../shared/workspace/identity/workspace-scope'
import { worktreeIdsEqual } from '../../../../../shared/worktree/id'
import '../../agent-session/resume/sleeping-agent-pane-ownership'
import { getProviderSessionClaimKey } from '../../../../../shared/agent-session/lifecycle/resume/sleeping-record-legacy-pane-key'

import { isStructuredAgentSyntheticSleepingRecord } from '../../agent-session/resume/structured-agent-synthetic-sleeping-record'
import type { StructuredActivationInventory } from './worktree-agent-structured-inventory'
import type { ActivationStore } from './worktree-agent-activation-gate'

export function hasStructuredSession(store: ActivationStore, worktreeId: string): boolean {
  return (store.unifiedTabsByWorktree[worktreeId] ?? []).some(
    (tab) => tab.contentType === 'agent-session'
  )
}

export function sessionBelongsToWorkspace(sessionId: string, worktreeId: string): boolean {
  const mintedFor = parsePtySessionId(sessionId).worktreeId
  if (
    mintedFor !== null &&
    windowsDriveSeparatorKey(mintedFor) === windowsDriveSeparatorKey(worktreeId)
  ) {
    return true
  }
  const scope = parseWorkspaceKey(worktreeId)
  return (
    scope?.type === 'folder' &&
    sessionId.startsWith(`${worktreeId}${PTY_SESSION_ID_SEPARATOR}`) &&
    sessionId.length > worktreeId.length + PTY_SESSION_ID_SEPARATOR.length
  )
}

/** A migrated workspace keeps PTYs minted under its prior id, unless the host names another owner. */
export function mintedBeforeIdentityMigration(
  session: PtyListedSession,
  priorOwnerIds: readonly string[]
): boolean {
  const hostOwner = session.worktreeId
  return (
    isPtySessionMintedFor(session.id, priorOwnerIds) &&
    (hostOwner === undefined || priorOwnerIds.some((id) => worktreeIdsEqual(hostOwner, id)))
  )
}

export function liveSleepingAgentClaims(
  store: ActivationStore,
  worktreeId: string,
  liveSessions: readonly PtyListedSession[],
  structuredInventory: StructuredActivationInventory | null
): { keys: Set<string>; claimedPtyIds: Set<string> } {
  const keys = new Set<string>()
  const claimedPtyIds = new Set<string>()
  const livePtyIds = new Set(liveSessions.map((session) => session.id))
  // PTYs may be re-keyed (#21235) or spawned by peers; the agent still reports its original spawn pane key.
  const livePtyIdBySpawnPaneKey = new Map(
    liveSessions.flatMap((session) =>
      session.paneKey ? [[session.paneKey, session.id] as const] : []
    )
  )
  for (const record of sleepingAgentRecordIndex
    .entries(store.sleepingAgentSessionsByPaneKey, worktreeId)
    .map(([, record]) => record)) {
    if (record.worktreeId !== worktreeId) {
      continue
    }
    const stable = parsePaneKey(record.paneKey)
    const tabId = record.tabId ?? stable?.tabId
    const layoutPtyId = stable
      ? store.terminalLayoutsByTabId[stable.tabId]?.ptyIdsByLeafId?.[stable.leafId]
      : undefined
    const tabPtyIds = tabId ? store.ptyIdsByTabId[tabId] : undefined
    const structuredOwner =
      stable && isStructuredAgentSyntheticSleepingRecord(record)
        ? structuredInventory?.ownerBySessionId.get(record.providerSession.id)
        : undefined
    if (structuredOwner?.owner === 'native') {
      keys.add(getProviderSessionClaimKey(record))
      continue
    }
    const persistedPtyId = layoutPtyId ?? (tabPtyIds?.length === 1 ? tabPtyIds[0] : undefined)
    const livePtyId =
      persistedPtyId && livePtyIds.has(persistedPtyId)
        ? persistedPtyId
        : livePtyIdBySpawnPaneKey.get(record.paneKey)
    if (livePtyId) {
      claimedPtyIds.add(livePtyId)
      keys.add(getProviderSessionClaimKey(record))
    }
  }
  return { keys, claimedPtyIds }
}
