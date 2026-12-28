import type { OpenFile } from '@/store/slices/editor/types/open-file'
import type {
  BrowserSessionProfile,
  BrowserWorkspace
} from '../../../../shared/browser/workspaces/browser-workspace-types'
import {
  RECENT_WORKSPACE_ITEMS_STORAGE_KEY,
  parseRecentWorkspaceItems,
  recordRecentWorkspaceItem,
  redactRecentWebsiteUrl,
  serializeRecentWorkspaceItems,
  type RecentFileItem,
  type RecentWebsiteItem,
  type RecentWorkspaceItem,
  type RecentWorkspaceItemsByWorkspace
} from './recent-workspace-items-model'

export type RecentItemsStorage = Pick<Storage, 'getItem' | 'setItem'>

export type RecentItemsSource = {
  openFiles: readonly OpenFile[]
  browserTabsByWorktree: Readonly<Record<string, readonly BrowserWorkspace[]>>
  browserSessionProfiles: readonly BrowserSessionProfile[]
}

type RecentItemsEvent = { worktreeId: string; item: RecentWorkspaceItem }

/** The workspace's saved recent items, newest first; corrupt or missing storage reads as empty. */
export function readRecentWorkspaceItems(
  worktreeId: string,
  storage: RecentItemsStorage = window.localStorage
): RecentWorkspaceItem[] {
  return loadStored(storage)[worktreeId] ?? []
}

function loadStored(storage: RecentItemsStorage): RecentWorkspaceItemsByWorkspace {
  try {
    return parseRecentWorkspaceItems(storage.getItem(RECENT_WORKSPACE_ITEMS_STORAGE_KEY))
  } catch {
    return {}
  }
}

/**
 * Records a file or website when it opens and again when it closes (so the list keeps its
 * last-used time). Unrelated store updates return at the slice identity check and cost nothing.
 */
export function createRecentWorkspaceItemsRecorder(options: {
  subscribe: (
    listener: (state: RecentItemsSource, previous: RecentItemsSource) => void
  ) => () => void
  storage: RecentItemsStorage
  now?: () => number
}): () => void {
  const now = options.now ?? Date.now
  return options.subscribe((state, previous) => {
    if (
      state.openFiles === previous.openFiles &&
      state.browserTabsByWorktree === previous.browserTabsByWorktree
    ) {
      return
    }
    const before = snapshotOpenItems(previous)
    const after = snapshotOpenItems(state)
    const events: RecentItemsEvent[] = []
    for (const [key, event] of after) {
      if (!before.has(key)) {
        events.push(event)
      }
    }
    for (const [key, event] of before) {
      if (!after.has(key)) {
        events.push(event)
      }
    }
    if (events.length === 0) {
      return
    }
    // Why: read fresh so a second Orca window's saved items are not erased by a stale copy.
    const at = now()
    let next = loadStored(options.storage)
    for (const event of events) {
      next = recordRecentWorkspaceItem(next, event.worktreeId, { ...event.item, at })
    }
    try {
      options.storage.setItem(
        RECENT_WORKSPACE_ITEMS_STORAGE_KEY,
        serializeRecentWorkspaceItems(next)
      )
    } catch {
      // Why: recents are a convenience, so a full or blocked store must not break the app.
    }
  })
}

function snapshotOpenItems(source: RecentItemsSource): Map<string, RecentItemsEvent> {
  const items = new Map<string, RecentItemsEvent>()
  for (const file of source.openFiles) {
    const item = recentFileItem(file)
    if (item) {
      items.set(`file:${file.id}`, { worktreeId: file.worktreeId, item })
    }
  }
  for (const [worktreeId, tabs] of Object.entries(source.browserTabsByWorktree)) {
    for (const tab of tabs) {
      const item = recentWebsiteItem(tab, source.browserSessionProfiles)
      if (item) {
        items.set(`tab:${tab.id}`, { worktreeId, item })
      }
    }
  }
  return items
}

/** Only plain files; untitled files, diffs, previews, reviews and check runs are never saved. */
function recentFileItem(file: OpenFile): RecentFileItem | null {
  if (
    file.mode !== 'edit' ||
    file.isUntitled ||
    file.markdownPreviewSourceFileId ||
    file.diffSource ||
    file.checkRunDetails ||
    !file.filePath
  ) {
    return null
  }
  return {
    kind: 'file',
    filePath: file.filePath,
    relativePath: file.relativePath,
    language: file.language,
    runtimeEnvironmentId: file.runtimeEnvironmentId ?? null,
    externalSshTargetId: file.externalSshTargetId ?? null,
    at: 0
  }
}

/** Only web pages in a persistent profile; workspace documents and blank tabs are not saved. */
function recentWebsiteItem(
  tab: BrowserWorkspace,
  profiles: readonly BrowserSessionProfile[]
): RecentWebsiteItem | null {
  if (tab.docLocation || !tab.url) {
    return null
  }
  const partition =
    tab.sessionPartition ??
    profiles.find((profile) => profile.id === tab.sessionProfileId)?.partition ??
    null
  if (partition !== null && !partition.startsWith('persist:')) {
    return null
  }
  const url = redactRecentWebsiteUrl(tab.url)
  if (!url) {
    return null
  }
  return {
    kind: 'website',
    tabId: tab.id,
    url,
    title: (tab.title || '').trim().slice(0, 200),
    sessionProfileId: tab.sessionProfileId ?? null,
    at: 0
  }
}
