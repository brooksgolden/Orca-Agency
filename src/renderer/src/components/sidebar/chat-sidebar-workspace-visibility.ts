import { collectWorkspaceIds, type WorkspaceSplitGroup } from '@/lib/workspace-split-layout'
import type { ChatSidebarRow } from './chat-sidebar-types'

const DONE_OPEN_RETENTION_MS = 24 * 60 * 60 * 1000

/** An open workspace ages out only after every member has been done for a full day. */
export function protectedDoneOpenChats(
  rows: readonly ChatSidebarRow[],
  splits: readonly WorkspaceSplitGroup[],
  now: number
): ReadonlySet<string> {
  const workspaces = new Map<string, ChatSidebarRow[]>()
  const hosts = new Map<string, Set<string>>()
  const protectedIds = new Set<string>()
  const inGracePeriod = (row: ChatSidebarRow) =>
    !Number.isFinite(row.timestamp) ||
    row.timestamp <= 0 ||
    now - row.timestamp < DONE_OPEN_RETENTION_MS
  for (const row of rows) {
    if (row.automated) {
      continue
    }
    if (!row.tabId) {
      if (inGracePeriod(row)) {
        protectedIds.add(row.id)
      }
      continue
    }
    const key = JSON.stringify([row.hostId, row.worktree.id])
    const members = workspaces.get(key) ?? []
    members.push(row)
    workspaces.set(key, members)
    const known = hosts.get(row.worktree.id) ?? new Set<string>()
    known.add(row.hostId)
    hosts.set(row.worktree.id, known)
  }
  for (const split of splits) {
    const keys = collectWorkspaceIds(split.layout).flatMap((id) => {
      const known = hosts.get(id)
      return known?.size === 1 ? [JSON.stringify([[...known][0], id])] : []
    })
    const members = [...new Set(keys.flatMap((key) => workspaces.get(key) ?? []))]
    for (const key of keys) {
      workspaces.set(key, members)
    }
  }
  for (const members of workspaces.values()) {
    if (
      members.some((row) => {
        const done = row.completed || (row.displayState ?? row.state) === 'done'
        return !done || inGracePeriod(row)
      })
    ) {
      for (const row of members) {
        protectedIds.add(row.id)
      }
    }
  }
  return protectedIds
}
