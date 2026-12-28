import { describe, expect, it } from 'vitest'
import { chatSidebarListItems } from './chat-sidebar-groups'
import { chatRow, chatState, chatWorktree } from './chat-sidebar-test-fixtures'
import { placeWorkspaceAtEdge } from '@/lib/workspace-split-layout'

const now = 100 * 24 * 60 * 60 * 1000
const day = 24 * 60 * 60 * 1000
const state = chatState()
state.settings!.chatSidebar = { groupBy: 'folder', hideChats: { doneOpen: true } }
const old = chatRow({ id: 'done', tabId: 'done-tab', state: 'done', timestamp: now - day })
const ids = (
  rows: Parameters<typeof chatSidebarListItems>[0],
  splits: Parameters<typeof chatSidebarListItems>[3] = []
) =>
  chatSidebarListItems(rows, state, '', splits, undefined, undefined, undefined, now)
    .filter((item) => item.kind === 'chat')
    .map((item) => item.id)

describe('Done Open workspace retention', () => {
  it('keeps a completed workspace until the full 24 hours elapse', () => {
    expect(ids([{ ...old, timestamp: now - day + 1 }])).toEqual(['done'])
    expect(ids([old])).toEqual([])
    expect(ids([{ ...old, tabId: null, timestamp: now }])).toEqual(['done'])
  })
  it('keeps old done siblings while another tab is working or idle', () => {
    for (const status of ['working', 'idle'] as const) {
      expect(
        ids([old, chatRow({ id: 'active', tabId: 'active-tab', state: status })]).sort()
      ).toEqual(['active', 'done'])
    }
  })
  it('starts the workspace grace period again when its last working tab finishes', () => {
    expect(
      ids([old, { ...old, id: 'newly-done', tabId: 'new-tab', timestamp: now }]).sort()
    ).toEqual(['done', 'newly-done'])
  })
  it('protects all panes of a working split but not an unrelated workspace', () => {
    const other = { ...chatWorktree, id: 'other' }
    const working = chatRow({
      id: 'active',
      tabId: 'active-tab',
      state: 'working',
      worktree: other
    })
    const unrelated = { ...old, id: 'unrelated', worktree: { ...chatWorktree, id: 'unrelated' } }
    const split = placeWorkspaceAtEdge([], chatWorktree.id, other.id, 'right', 'split')
    expect(ids([old, working, unrelated], split).sort()).toEqual(['active', 'done'])
  })
  it('does not let a hidden worker keep unrelated user chats visible', () => {
    expect(ids([old, chatRow({ id: 'worker', automated: true, state: 'working' })])).toEqual([])
  })
  it('keeps Done Closed filtering independent of the grace period', () => {
    const closed = { ...old, id: 'closed', completed: true, timestamp: now }
    expect(ids([closed])).toEqual(['closed'])
  })
})
