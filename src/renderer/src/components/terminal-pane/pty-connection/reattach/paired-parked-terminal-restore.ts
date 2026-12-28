import { readRuntimeStatuses } from '@/store/slices/runtime-status/views/runtime-status-owner'
import '../../../../../../shared/remote-runtime/protocol/protocol-version'
import { TERMINAL_PAIRED_PARKING_RUNTIME_CAPABILITY } from '../../../../../../shared/terminal/runtime-policy/terminal-runtime-capabilities'
import { getRemoteRuntimePtyEnvironmentId } from '@/runtime/hosted-terminals/identity/remote-runtime-pty-owner'
import {
  isRuntimeHostContactRevoked,
  lastVerifiedRuntimeStatus
} from '../../../../../../shared/remote-runtime/host-status/runtime-host-status'
import { isPtySessionIdOwnedByWorktree } from '../../../../../../shared/terminal/pty/lifecycle/pty-session-id-format'

export function canRestorePairedParkedTerminal(ptyId: string): boolean {
  const environmentId = getRemoteRuntimePtyEnvironmentId(ptyId)
  if (environmentId === null) {
    return false
  }
  // Retain last-verified capability across contact loss so reattach cannot cold-resume a duplicate (docs/reference/ssh-execution-boundary.md).
  const entry = readRuntimeStatuses().get(environmentId)
  if (isRuntimeHostContactRevoked(entry)) {
    return false
  }
  const status = lastVerifiedRuntimeStatus(entry)
  return status?.capabilities?.includes(TERMINAL_PAIRED_PARKING_RUNTIME_CAPABILITY) === true
}

// Why: daemon session IDs use the format `${worktreeId}@@${shortUuid}`.
// This validates that a session ID actually belongs to the given worktree,
// preventing cross-workspace contamination during restore. `ownerIds` comes from
// ptySessionOwnerIds, so a migrated workspace still owns PTYs minted under its prior id.
export function isSessionOwnedByWorktree(sessionId: string, ownerIds: readonly string[]): boolean {
  return ownerIds.some((ownerId) => isPtySessionIdOwnedByWorktree(sessionId, ownerId))
}
