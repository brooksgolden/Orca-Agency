import { describe, expect, it, vi } from 'vitest'
import type { StoreApi } from 'zustand'
import { createEditorTabsStore } from './editor/editor-slice-test-harness'
import type { AppState } from '../types'

// Exercise the local store path without a main-process layout owner in this test harness.
vi.mock('@/runtime/workspace-layout/commands/layout-apply-send', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@/runtime/workspace-layout/commands/layout-apply-send')
  >()),
  sendLayoutApply: () => false
}))

// Plus-menu scenario: a file outside the worktree opened from a non-active split pane.
// Tab-create-entry passes targetGroupId; this checks the store keeps it and the tab's
// worktree stays the acting workspace.
function seedSplitWorkspace(store: StoreApi<AppState>): {
  chatGroupId: string
  markdownGroupId: string
} {
  store.getState().createUnifiedTab('wt-1', 'terminal', {
    id: 'chat-terminal',
    entityId: 'chat-terminal',
    label: 'Chat'
  })
  const chatGroupId = store.getState().groupsByWorktree['wt-1']?.[0]?.id
  if (!chatGroupId) {
    throw new Error('Expected chat group')
  }
  const markdownGroupId = store.getState().createEmptySplitGroup('wt-1', chatGroupId, 'right')
  if (!markdownGroupId) {
    throw new Error('Expected split group')
  }
  store.setState({
    activeGroupIdByWorktree: { 'wt-1': markdownGroupId },
    activeTabType: 'editor',
    activeTabTypeByWorktree: { 'wt-1': 'editor' }
  } as Partial<AppState>)
  return { chatGroupId, markdownGroupId }
}

describe('plus-menu absolute file open keeps the acting pane', async () => {
  it('places a file outside the worktree in the requested non-active group', async () => {
    const store = createEditorTabsStore()
    const { chatGroupId } = seedSplitWorkspace(store)

    const fileId = await store.getState().openFile(
      {
        filePath: '/Users/demo/dev/projects/Example Studio/plan.md',
        relativePath: '/Users/demo/dev/projects/Example Studio/plan.md',
        worktreeId: 'wt-1',
        language: 'markdown',
        mode: 'edit'
      },
      { preview: false, targetGroupId: chatGroupId }
    )

    expect(store.getState().openFiles.find((file) => file.id === fileId)?.filePath).toBe(
      '/Users/demo/dev/projects/Example Studio/plan.md'
    )
    const tab = store
      .getState()
      .unifiedTabsByWorktree['wt-1']?.find((candidate) => candidate.entityId === fileId)
    expect(tab?.groupId).toBe(chatGroupId)
    expect(tab?.worktreeId).toBe('wt-1')
  })

  it('keeps the tab in the requested group when a runtime environment is active', async () => {
    const store = createEditorTabsStore()
    const { chatGroupId } = seedSplitWorkspace(store)
    store.setState({
      settings: { activeRuntimeEnvironmentId: 'env-remote' }
    } as unknown as Partial<AppState>)

    const fileId = await store.getState().openFile(
      {
        filePath: '/Users/demo/dev/projects/Example Studio/plan.md',
        relativePath: '/Users/demo/dev/projects/Example Studio/plan.md',
        worktreeId: 'wt-1',
        language: 'markdown',
        mode: 'edit'
      },
      { preview: false, targetGroupId: chatGroupId }
    )

    expect(store.getState().openFiles.find((file) => file.id === fileId)?.filePath).toBe(
      '/Users/demo/dev/projects/Example Studio/plan.md'
    )
    const tab = store
      .getState()
      .unifiedTabsByWorktree['wt-1']?.find((candidate) => candidate.entityId === fileId)
    expect(tab?.groupId).toBe(chatGroupId)
    expect(tab?.worktreeId).toBe('wt-1')
  })
})
