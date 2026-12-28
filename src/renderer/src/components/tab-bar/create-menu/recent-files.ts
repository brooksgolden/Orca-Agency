import { useAppStore } from '@/store/index'
import {
  excludeOpenRecentItems,
  redactRecentWebsiteUrl,
  type RecentFileItem,
  type RecentWebsiteItem,
  type RecentWorkspaceItem
} from '@/lib/recent-workspace-items/recent-workspace-items-model'
import { readRecentWorkspaceItems } from '@/lib/recent-workspace-items/recent-workspace-items-recorder'

export const MAX_RECENT_FILE_ROWS = 15

/** Read once when the submenu opens: saved files and sites that are not open in this workspace now. */
export function loadRecentFileItems(worktreeId: string): RecentWorkspaceItem[] {
  const state = useAppStore.getState()
  const openUrls = new Set<string>()
  for (const tab of state.browserTabsByWorktree[worktreeId] ?? []) {
    const url = redactRecentWebsiteUrl(tab.url)
    if (url) {
      openUrls.add(url)
    }
  }
  const openFiles = state.openFiles.filter((file) => file.worktreeId === worktreeId)
  return excludeOpenRecentItems(readRecentWorkspaceItems(worktreeId), {
    files: openFiles,
    openUrls
  }).slice(0, MAX_RECENT_FILE_ROWS)
}

export function openRecentFile(item: RecentFileItem, worktreeId: string, groupId: string): void {
  void useAppStore.getState().openFile(
    {
      filePath: item.filePath,
      relativePath: item.relativePath,
      worktreeId,
      language: item.language,
      mode: 'edit',
      runtimeEnvironmentId: item.runtimeEnvironmentId,
      externalSshTargetId: item.externalSshTargetId ?? undefined
    },
    { targetGroupId: groupId, placementWorkspaceId: worktreeId }
  )
}

/** Focuses the site if it is open, else reopens it from memory or creates it in the clicked pane. */
export function openRecentWebsite(
  item: RecentWebsiteItem,
  worktreeId: string,
  groupId: string
): void {
  const state = useAppStore.getState()
  const openTab = (state.browserTabsByWorktree[worktreeId] ?? []).find(
    (tab) => redactRecentWebsiteUrl(tab.url) === item.url
  )
  if (openTab) {
    state.setActiveBrowserTab(openTab.id, worktreeId)
    return
  }
  if (state.reopenClosedBrowserTab(worktreeId, item.tabId)) {
    return
  }
  state.createBrowserTab(worktreeId, item.url, {
    title: item.title || undefined,
    activate: true,
    sessionProfileId: item.sessionProfileId,
    targetGroupId: groupId
  })
}
