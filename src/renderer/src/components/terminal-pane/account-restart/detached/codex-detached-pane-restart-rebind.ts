import { useAppStore } from '@/store/index'
import { singlePaneLayoutSnapshot } from '@/store/terminals/layout/terminal-single-pane-layout'
import type { LocatedCodexPane } from './located-codex-pane'
import { restartReplacesLayoutRoot } from './codex-detached-pane-restart-layout'

export function reopenCurrentCodexRestartPrompt(
  located: LocatedCodexPane,
  replacedPtyId: string
): void {
  const state = useAppStore.getState()
  const currentTab = state.tabsByWorktree[located.worktreeId]?.find(
    (candidate) => candidate.id === located.tab.id
  )
  const currentPtyId = located.leafId
    ? state.terminalLayoutsByTabId[located.tab.id]?.ptyIdsByLeafId?.[located.leafId]
    : currentTab?.ptyId
  for (const candidate of [currentPtyId, replacedPtyId]) {
    if (candidate && state.codexRestartNoticeByPtyId[candidate]?.restartRequested) {
      state.reopenCodexRestartPrompt(candidate)
      return
    }
  }
}

// Rewrite only sole-pane roots to name the replacement leaf; split roots must retain siblings and reveal must not mint another leaf.
export function rebindCodexPaneLayoutLeaf(tabId: string, leafId: string, newPtyId: string): void {
  const store = useAppStore.getState()
  const layout = store.terminalLayoutsByTabId[tabId]
  if (restartReplacesLayoutRoot(layout, leafId)) {
    store.setTabLayout(
      tabId,
      singlePaneLayoutSnapshot(leafId, newPtyId, layout?.titlesByLeafId?.[leafId] ?? null)
    )
    return
  }
  store.replaceTerminalLayoutPanePtyId(tabId, leafId, newPtyId)
}
