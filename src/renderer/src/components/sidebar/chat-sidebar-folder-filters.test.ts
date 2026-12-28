import { describe, expect, it } from 'vitest'
import { chatSidebarListItems } from './chat-sidebar-groups'
import { chatRow, chatState, chatTab, chatWorktree } from './chat-sidebar-test-fixtures'
import type { ChatSidebarSettings } from '../../../../shared/chat-sidebar-settings'
import { placeWorkspaceAtEdge } from '@/lib/workspace-split-layout'

const rows = [
  chatRow({ id: 'open', tabId: 'a', state: 'idle' }),
  chatRow({ id: 'closed', tabId: null }),
  chatRow({ id: 'done', folder: 'Finished', tabId: null, completed: true }),
  chatRow({ id: 'open-done', folder: 'Finished', tabId: 'b', completed: true })
].map((row) => ({ ...row, title: row.id }))

function items(settings: ChatSidebarSettings, query = '', collapsed = new Set<string>()) {
  const state = chatState({
    tabsByWorktree: { [chatWorktree.id]: [chatTab('a'), chatTab('b')] }
  })
  return chatSidebarListItems(
    rows,
    { ...state, settings: { ...state.settings!, chatSidebar: settings } },
    query,
    [],
    collapsed
  )
}

describe('chat sidebar folder filters', () => {
  it('collapses idle folder history independently of working chats in Split workspaces', () => {
    const state = chatState({
      tabsByWorktree: { [chatWorktree.id]: [chatTab('active')], other: [chatTab('other')] }
    })
    state.settings!.chatSidebar = { groupBy: 'folder', collapseFolders: { idle: true } }
    const active = chatRow({ id: 'active', tabId: 'active', state: 'working' })
    const history = chatRow({ id: 'history', tabId: null, state: 'idle' })
    const other = chatRow({
      id: 'other',
      tabId: 'other',
      folder: 'Other',
      state: 'working',
      worktree: { ...chatWorktree, id: 'other' }
    })
    const split = placeWorkspaceAtEdge([], chatWorktree.id, 'other', 'right', 'joined')
    const grouped = chatSidebarListItems([active, history, other], state, '', split)
    expect(grouped.find((item) => item.id === 'chat:folder:Acme')).toMatchObject({
      collapsed: true
    })
    expect(grouped.some((item) => item.kind === 'chat' && item.id === 'history')).toBe(false)
    expect(grouped.some((item) => item.kind === 'chat' && item.id === 'active')).toBe(true)
    const detached = chatSidebarListItems([active, history, other], state, '')
    expect(detached.find((item) => item.id === 'chat:folder:Acme')).toMatchObject({
      collapsed: false
    })
    state.settings!.chatSidebar.expandedDoneFolders = ['Acme']
    expect(
      chatSidebarListItems([active, history, other], state, '', split).find(
        (item) => item.id === 'chat:folder:Acme'
      )
    ).toMatchObject({ collapsed: false })
  })
  it('keeps a registered ExampleLocal folder visible when Hide Done leaves no chat rows', () => {
    const state = chatState({
      projectGroups: [
        {
          id: 'examplelocal',
          name: 'ExampleLocal',
          parentPath: '/clients/ExampleLocal',
          parentGroupId: null,
          createdFrom: 'manual',
          tabOrder: 0,
          isCollapsed: false,
          color: null,
          createdAt: 1,
          updatedAt: 1
        }
      ]
    })
    state.settings!.chatSidebar = { groupBy: 'folder', showOnlyInProgress: true }
    const done = chatRow({
      id: 'done-examplelocal',
      folder: 'ExampleLocal',
      completed: true,
      tabId: null
    })
    expect(chatSidebarListItems([done], state, '')).toMatchObject([
      { kind: 'heading', id: 'chat:folder:ExampleLocal', label: 'ExampleLocal (0)' }
    ])
    expect(chatSidebarListItems([], state, '')).toMatchObject([
      { kind: 'heading', id: 'chat:folder:ExampleLocal', label: 'ExampleLocal (0)' }
    ])
    state.settings!.chatSidebar = { groupBy: 'folder', showOnlyOpenChats: true }
    expect(chatSidebarListItems([], state, '')).toEqual([])
    state.settings!.chatSidebar = {
      groupBy: 'folder',
      showOnlyOpenChats: true,
      showOnlyInProgress: true
    }
    expect(chatSidebarListItems([], state, '')).toMatchObject([
      { kind: 'heading', id: 'chat:folder:ExampleLocal', label: 'ExampleLocal (0)' }
    ])
  })

  it('does not expand a folder for an unprompted working startup snapshot', () => {
    const state = chatState()
    state.settings!.chatSidebar = { groupBy: 'folder', collapseDoneFolders: true }
    const row = chatRow({ state: 'working', promptBackedWorking: false })
    expect(
      chatSidebarListItems([row], state, '', [], new Set(['chat:folder:Acme']))[0]
    ).toMatchObject({ collapsed: true, workingChatIds: [] })
    expect(
      chatSidebarListItems(
        [{ ...row, promptBackedWorking: true }],
        state,
        '',
        [],
        new Set(['chat:folder:Acme'])
      )[0]
    ).toMatchObject({ collapsed: true, workingChatIds: [row.id] })
  })
  it('identifies a working folder on return from a split without overriding manual collapse', () => {
    const state = chatState()
    const preferences = new Set(['chat:folder:Acme'])
    state.settings!.chatSidebar = { groupBy: 'folder', collapseDoneFolders: true }
    const active = chatRow({ id: 'active', tabId: 'a', state: 'working' })
    const other = chatRow({
      id: 'other',
      tabId: 'b',
      folder: 'Other',
      worktree: { ...chatWorktree, id: 'other' }
    })
    const split = placeWorkspaceAtEdge([], chatWorktree.id, 'other', 'right', 'joined')
    expect(chatSidebarListItems([active, other], state, '', split, preferences)[0]).toMatchObject({
      label: 'Split workspaces (2)'
    })
    const detached = chatSidebarListItems([active, other], state, '', [], preferences)
    expect(detached.find((item) => item.id === 'chat:folder:Acme')).toMatchObject({
      collapsed: true,
      workingChatIds: ['active']
    })
    expect(detached.some((item) => item.kind === 'chat' && item.id === 'active')).toBe(false)
    expect(preferences.has('chat:folder:Acme')).toBe(true)
    state.settings!.chatSidebar.collapseDoneFolders = false
    expect(chatSidebarListItems([active], state, '', [], preferences)[0]).toMatchObject({
      collapsed: true
    })
  })

  it('does not reveal historical folder sections for a working chat in the split section', () => {
    const state = chatState()
    state.settings!.chatSidebar = { groupBy: 'folder', collapseDoneFolders: true }
    const active = chatRow({ id: 'active', tabId: 'a', state: 'working' })
    const other = chatRow({
      id: 'other',
      tabId: 'b',
      folder: 'Other',
      worktree: { ...chatWorktree, id: 'other' }
    })
    const history = chatRow({ id: 'history', tabId: null, completed: true })
    const split = placeWorkspaceAtEdge([], chatWorktree.id, 'other', 'right', 'joined')
    const result = chatSidebarListItems(
      [active, other, history],
      state,
      '',
      split,
      new Set(['chat:folder:Acme'])
    )
    expect(result.find((item) => item.id === 'chat:folder:Acme')).toMatchObject({
      collapsed: true,
      workingChatIds: []
    })
  })

  it.each(['folder', 'status', 'recent'] as const)(
    'only-open filtering keeps resident idle and Done tabs under %s grouping',
    (groupBy) => {
      expect(
        items({ groupBy, showOnlyOpenChats: true })
          .filter((item) => item.kind === 'chat')
          .map((item) => item.id)
      ).toEqual(['open', 'open-done'])
      expect(
        items({ groupBy, showOnlyOpenChats: true, showOnlyInProgress: true })
          .filter((item) => item.kind === 'chat')
          .map((item) => item.id)
      ).toEqual(['open'])
    }
  )

  it('automatically collapses only folders whose full membership is marked Done', () => {
    const settings = { groupBy: 'folder', collapseDoneFolders: true } as const
    const result = items(settings)
    expect(result.find((item) => item.id === 'chat:folder:Finished')).toMatchObject({
      collapsed: true,
      doneFolder: 'Finished',
      label: 'Finished (2)'
    })
    expect(result.find((item) => item.id === 'chat:folder:Acme')).toMatchObject({
      collapsed: false
    })
    expect(result.filter((item) => item.kind === 'chat').map((item) => item.id)).toEqual([
      'closed',
      'open'
    ])
    expect(items(settings, 'open-done')[0]).toMatchObject({ collapsed: true })
    expect(items(settings, 'closed')[0]).toMatchObject({ collapsed: false })
  })

  it('collapses visible Done chats when open-only hides unchecked folder history', () => {
    const doneRows = [
      ...['green-1', 'green-2'].map((id) =>
        chatRow({ id, folder: 'ExampleLocal', tabId: id, state: 'done', completed: false })
      ),
      ...['white-1', 'white-2', 'white-3'].map((id) =>
        chatRow({ id, folder: 'ExampleLocal', tabId: id, state: 'idle', completed: true })
      ),
      chatRow({ id: 'hidden-idle-history', folder: 'ExampleLocal', tabId: null, state: 'idle' })
    ]
    const state = chatState()
    state.settings!.chatSidebar = {
      groupBy: 'folder',
      showOnlyOpenChats: true,
      collapseFolders: { doneOpen: true, doneClosed: true }
    }

    const result = chatSidebarListItems(doneRows, state, '')

    expect(result.find((item) => item.id === 'chat:folder:ExampleLocal')).toMatchObject({
      collapsed: true,
      doneFolder: 'ExampleLocal',
      label: 'ExampleLocal (5)'
    })
    expect(result.filter((item) => item.kind === 'chat')).toHaveLength(0)
  })

  it('does not collapse an unchecked historical member when open-only is off', () => {
    const doneOpen = chatRow({
      id: 'done-open',
      folder: 'ExampleLocal',
      tabId: 'done-open',
      state: 'done',
      completed: false
    })
    const doneClosed = chatRow({
      id: 'done-closed',
      folder: 'ExampleLocal',
      tabId: 'done-closed',
      state: 'idle',
      completed: true
    })
    const hiddenIdle = chatRow({
      id: 'hidden-idle',
      folder: 'ExampleLocal',
      tabId: null,
      state: 'idle',
      completed: false
    })
    const state = chatState()
    state.settings!.chatSidebar = {
      groupBy: 'folder',
      collapseFolders: { doneOpen: true, doneClosed: true }
    }

    const result = chatSidebarListItems([doneOpen, doneClosed, hiddenIdle], state, '')

    expect(result.find((item) => item.id === 'chat:folder:ExampleLocal')).toMatchObject({
      collapsed: false,
      doneFolder: undefined,
      label: 'ExampleLocal (3)'
    })
    expect(
      result
        .filter((item) => item.kind === 'chat')
        .map((item) => item.id)
        .sort()
    ).toEqual(['done-closed', 'done-open', 'hidden-idle'])
  })

  it('does not mistake a search result for an entirely Done folder', () => {
    const state = chatState()
    const mixed = rows.map((row) => ({ ...row, folder: 'Acme' }))
    const result = chatSidebarListItems(
      mixed,
      {
        ...state,
        settings: {
          ...state.settings!,
          chatSidebar: { groupBy: 'folder', collapseDoneFolders: true }
        }
      },
      'open-done'
    )
    expect(result[0]).toMatchObject({ collapsed: false })
    expect(result.some((item) => item.kind === 'chat' && item.id === 'open-done')).toBe(true)
  })

  it('allows manually expanding Done folders and preserves existing manual collapse preferences', () => {
    const settings = {
      groupBy: 'folder',
      collapseDoneFolders: true,
      expandedDoneFolders: ['Finished']
    } as const
    expect(
      items({ ...settings, expandedDoneFolders: [...settings.expandedDoneFolders] })
    ).toHaveLength(6)
    expect(
      items(
        { ...settings, expandedDoneFolders: [...settings.expandedDoneFolders] },
        '',
        new Set(['chat:folder:Acme'])
      )
        .filter((item) => item.kind === 'chat')
        .map((item) => item.id)
    ).toEqual(['done', 'open-done'])
    expect(items({ groupBy: 'folder', collapseDoneFolders: false })).toHaveLength(6)
    expect(items({ groupBy: 'status', collapseDoneFolders: true })[0]).toMatchObject({
      label: 'In Progress (2)',
      collapsed: false
    })
    expect(items({ groupBy: 'status' }, '', new Set(['chat:status:In progress']))[0]).toMatchObject(
      {
        label: 'In Progress (2)',
        collapsed: true
      }
    )
  })

  it('expands automatically when a Done folder acquires a chat still being reviewed', () => {
    const state = chatState()
    const result = chatSidebarListItems(
      rows.map((row) =>
        row.id === 'done' ? { ...row, completed: false, state: 'idle' as const } : row
      ),
      {
        ...state,
        settings: {
          ...state.settings!,
          chatSidebar: { groupBy: 'folder', collapseDoneFolders: true }
        }
      },
      ''
    )
    expect(result.find((item) => item.id === 'chat:folder:Finished')).toMatchObject({
      collapsed: false
    })
    expect(result.some((item) => item.kind === 'chat' && item.id === 'done')).toBe(true)
  })
})
