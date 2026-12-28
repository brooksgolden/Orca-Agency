import type { TabsSliceGet } from './tabs-slice-contract'

export type TransferState = ReturnType<TabsSliceGet>
export type TransferSnapshot = {
  before: TransferState
  after: TransferState
  movedTabIds: string[]
}
type TerminalRecord = TransferState['tabsByWorktree'][string][number]
type UnifiedRecord = TransferState['unifiedTabsByWorktree'][string][number]

/** The per-worktree records a transfer writes for each workspace it touches. */
export const TRANSFER_ENTRY_KEYS = [
  'groupsByWorktree',
  'layoutByWorktree',
  'activeGroupIdByWorktree',
  'tabsByWorktree',
  'unifiedTabsByWorktree'
] as const

export function withEntry<T>(
  record: Record<string, T>,
  key: string,
  value: T | undefined
): Record<string, T> {
  const next = { ...record }
  if (value === undefined) {
    delete next[key]
  } else {
    next[key] = value
  }
  return next
}

export function insertAt<T>(list: readonly T[], item: T, index: number): T[] {
  const next = [...list]
  next.splice(Math.max(0, Math.min(index, next.length)), 0, item)
  return next
}

/** Puts each id back at its pre-move position when the pre-move list held it. */
export function restoreListOrder(
  list: readonly string[],
  beforeList: readonly string[] | undefined,
  ids: readonly string[]
): string[] {
  if (!beforeList) {
    return [...list]
  }
  let next = [...list]
  const ordered = ids
    .filter((id) => beforeList.includes(id) && !next.includes(id))
    .sort((a, b) => beforeList.indexOf(a) - beforeList.indexOf(b))
  for (const id of ordered) {
    next = insertAt(next, id, beforeList.indexOf(id))
  }
  return next
}

export type RestoreCandidate = {
  tabId: string
  terminalId: string
  groupId: string
  index: number
  wasActive: boolean
  beforeUnified: UnifiedRecord
  beforeTerminal: TerminalRecord
  /** The live destination records: edits made since the move (titles, status) are kept. */
  liveUnified: UnifiedRecord
  liveTerminal: TerminalRecord
}

/** What the restore records step hands the finishing step: the rebuilt per-worktree records and the restored ids. */
export type RestoredRecords = {
  inserted: RestoreCandidate[]
  groupsByWorktree: TransferState['groupsByWorktree']
  layoutByWorktree: TransferState['layoutByWorktree']
  activeGroupIdByWorktree: TransferState['activeGroupIdByWorktree']
  tabsByWorktree: TransferState['tabsByWorktree']
  unifiedTabsByWorktree: TransferState['unifiedTabsByWorktree']
  tabBarOrderByWorktree: TransferState['tabBarOrderByWorktree']
  destinationUntouched: boolean
  restoredTerminalIds: Set<string>
  restoredTerminalIdList: string[]
}
