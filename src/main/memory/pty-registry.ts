// Only local PTYs belong here; remote PIDs cannot be sampled by this host.
import { isTeammatePty } from '../runtime/terminal/records/pty-audience'

import { readWindowsProcessCreationTime } from '../windows/windows-process-table'

export type PtyRegistration = {
  ptyId: string
  worktreeId: string | null
  sessionId: string | null
  paneKey: string | null
  // Capture at spawn to avoid IPC lookups. Null means the tree cannot be attributed.
  pid: number | null
  /** From startup restore, before any pane mounted; only this machine's Resource Manager reads it. */
  restoredPaneKey?: string
}

const registry = new Map<string, PtyRegistration>()
// Kept on mutation so a per-tick "anything to sample?" check stays O(1).
let registeredWithPid = 0
const registeredProcessStart = new Map<string, { pid: number; createdAtMs: number | null }>()

type RegistrationListener = (entry: PtyRegistration) => void
const registrationListeners = new Set<RegistrationListener>()

export function registerPty(entry: PtyRegistration): void {
  // Re-registering keeps the entry's place: attribution of overlapping trees follows that order.
  const previous = registry.get(entry.ptyId)
  registeredWithPid += (entry.pid != null ? 1 : 0) - (previous?.pid != null ? 1 : 0)
  registry.set(entry.ptyId, entry)
  registeredProcessStart.set(entry.ptyId, {
    pid: entry.pid ?? 0,
    createdAtMs: entry.pid ? readWindowsProcessCreationTime(entry.pid) : null
  })
  for (const listener of Array.from(registrationListeners)) {
    try {
      listener(entry)
    } catch (error) {
      // A listener must never break PTY registration.
      console.warn('[pty-registry] registration listener failed', error)
    }
  }
}

/** Calls `listener` after each registerPty; returns the unsubscribe function. */
export function subscribePtyRegistrations(listener: RegistrationListener): () => void {
  registrationListeners.add(listener)
  return () => {
    registrationListeners.delete(listener)
  }
}

export function unregisterPty(ptyId: string): void {
  const existing = registry.get(ptyId)
  if (existing && registry.delete(ptyId) && existing.pid != null) {
    registeredWithPid -= 1
  }
  registeredProcessStart.delete(ptyId)
}

/** The shell PID a PTY published at spawn or adoption; null when its host published none. */
export function getRegisteredPtyPid(ptyId: string): number | null {
  return registry.get(ptyId)?.pid ?? null
}

export function hasRegisteredPtyWithPid(): boolean {
  return registeredWithPid > 0
}

/** Start time captured when this PTY registration was made, before its PID could be reused. */
export function getRegisteredPtyProcessStartTime(ptyId: string, pid: number): number | null {
  const captured = registeredProcessStart.get(ptyId)
  return captured?.pid === pid ? captured.createdAtMs : null
}

export function reassignRegisteredPtyWorkspace(ptyId: string, worktreeId: string): void {
  const entry = registry.get(ptyId)
  if (entry && entry.worktreeId !== worktreeId) {
    registry.set(ptyId, { ...entry, worktreeId })
  }
}

export function listRegisteredPtys(): PtyRegistration[] {
  return [...registry.values()]
}

/** The owner's terminals (`isOwnerPty`'s complement of a teammate's own), which the Resource
 *  Manager files under workspaces, and each teammate's own, which it groups by teammate. */
export function partitionRegisteredPtys(): {
  owner: PtyRegistration[]
  teammates: PtyRegistration[]
} {
  const owner: PtyRegistration[] = []
  const teammates: PtyRegistration[] = []
  for (const pty of registry.values()) {
    ;(isTeammatePty(pty.ptyId, pty) ? teammates : owner).push(pty)
  }
  return { owner, teammates }
}

export function registeredPtyCount(): number {
  return registry.size
}

export function countPtysWithoutPid(): number {
  return registry.size - registeredWithPid
}
