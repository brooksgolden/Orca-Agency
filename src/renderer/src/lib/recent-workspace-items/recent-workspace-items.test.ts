import { describe, expect, it, vi } from 'vitest'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import type { BrowserWorkspace } from '../../../../shared/browser/workspaces/browser-workspace-types'
import {
  MAX_RECENT_ITEMS_PER_WORKSPACE,
  MAX_RECENT_WORKSPACES,
  RECENT_WORKSPACE_ITEMS_STORAGE_KEY,
  excludeOpenRecentItems,
  parseRecentWorkspaceItems,
  redactRecentWebsiteUrl
} from './recent-workspace-items-model'
import {
  createRecentWorkspaceItemsRecorder,
  readRecentWorkspaceItems,
  type RecentItemsSource
} from './recent-workspace-items-recorder'

function makeFile(id: string, overrides: Partial<OpenFile> = {}): OpenFile {
  return {
    id,
    filePath: `/repo/src/${id}.ts`,
    relativePath: `src/${id}.ts`,
    worktreeId: 'wt-1',
    language: 'typescript',
    isDirty: false,
    mode: 'edit',
    ...overrides
  }
}

function makeTab(id: string, overrides: Partial<BrowserWorkspace> = {}): BrowserWorkspace {
  return {
    id,
    worktreeId: 'wt-1',
    url: 'https://example.com/docs',
    title: 'Docs',
    loading: false,
    faviconUrl: null,
    canGoBack: false,
    canGoForward: false,
    loadError: null,
    createdAt: 1,
    ...overrides
  }
}

function emptySource(): RecentItemsSource {
  return { openFiles: [], browserTabsByWorktree: {}, browserSessionProfiles: [] }
}

function setupRecorder(initialStored: string | null = null) {
  const values = new Map<string, string>()
  if (initialStored !== null) {
    values.set(RECENT_WORKSPACE_ITEMS_STORAGE_KEY, initialStored)
  }
  const storage = {
    getItem: vi.fn((key: string) => values.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => {
      values.set(key, value)
    })
  }
  let listener: ((state: RecentItemsSource, previous: RecentItemsSource) => void) | null = null
  let clock = 1000
  createRecentWorkspaceItemsRecorder({
    subscribe: (next) => {
      listener = next
      return () => {
        listener = null
      }
    },
    storage,
    now: () => clock
  })
  const emit = (next: RecentItemsSource, previous: RecentItemsSource) => {
    clock += 1
    listener?.(next, previous)
  }
  return { storage, emit, values }
}

describe('recent workspace items recorder', () => {
  it('records a file on open and refreshes its time on close', () => {
    const { emit, values } = setupRecorder()
    const file = makeFile('a')
    emit({ ...emptySource(), openFiles: [file] }, emptySource())
    const opened = parseRecentWorkspaceItems(values.get(RECENT_WORKSPACE_ITEMS_STORAGE_KEY) ?? null)
    expect(opened['wt-1']).toEqual([
      expect.objectContaining({ kind: 'file', filePath: '/repo/src/a.ts', at: 1001 })
    ])

    emit(emptySource(), { ...emptySource(), openFiles: [file] })
    const closed = parseRecentWorkspaceItems(values.get(RECENT_WORKSPACE_ITEMS_STORAGE_KEY) ?? null)
    expect(closed['wt-1']).toHaveLength(1)
    expect(closed['wt-1'][0].at).toBe(1002)
  })

  it('never saves untitled files, diffs, previews or check runs', () => {
    const { storage, emit } = setupRecorder()
    emit(
      {
        ...emptySource(),
        openFiles: [
          makeFile('u', { isUntitled: true }),
          makeFile('d', { mode: 'diff' }),
          makeFile('p', { mode: 'markdown-preview' }),
          makeFile('c', { checkRunDetails: {} as never }),
          makeFile('m', { markdownPreviewSourceFileId: 'x' })
        ]
      },
      emptySource()
    )
    expect(storage.setItem).not.toHaveBeenCalled()
  })

  it('saves web pages, strips credentials and skips login-like or private ones', () => {
    const { emit, values } = setupRecorder()
    const tabs = [
      makeTab('ok', { url: 'https://user:pw@example.com/page' }),
      makeTab('token', { url: 'https://example.com/?access_token=abc' }),
      makeTab('private', { url: 'https://example.com/private', sessionPartition: 'memory-only' }),
      makeTab('doc', {
        url: '',
        docLocation: { kind: 'workspace-doc', worktreeId: 'wt-1', filePath: 'a.md' }
      })
    ]
    emit({ ...emptySource(), browserTabsByWorktree: { 'wt-1': tabs } }, emptySource())
    const stored = parseRecentWorkspaceItems(values.get(RECENT_WORKSPACE_ITEMS_STORAGE_KEY) ?? null)
    expect(stored['wt-1']).toEqual([
      expect.objectContaining({ kind: 'website', tabId: 'ok', url: 'https://example.com/page' })
    ])
  })

  it('does not write when the open slices keep their identity or only a tab navigates', () => {
    const { storage, emit } = setupRecorder()
    const file = makeFile('same')
    const shared = emptySource()
    emit({ ...shared, openFiles: [file] }, { ...shared, openFiles: [file] })
    expect(storage.setItem).not.toHaveBeenCalled()

    const before = {
      ...emptySource(),
      browserTabsByWorktree: { 'wt-1': [makeTab('t', { url: 'https://a.example/' })] }
    }
    const after = {
      ...emptySource(),
      browserTabsByWorktree: { 'wt-1': [makeTab('t', { url: 'https://b.example/' })] }
    }
    emit(after, before)
    expect(storage.setItem).not.toHaveBeenCalled()
  })

  it('caps each workspace list and keeps the newest first', () => {
    const { emit, values } = setupRecorder()
    for (let index = 0; index < MAX_RECENT_ITEMS_PER_WORKSPACE + 5; index += 1) {
      emit({ ...emptySource(), openFiles: [makeFile(`f${index}`)] }, emptySource())
    }
    const stored = parseRecentWorkspaceItems(values.get(RECENT_WORKSPACE_ITEMS_STORAGE_KEY) ?? null)
    expect(stored['wt-1']).toHaveLength(MAX_RECENT_ITEMS_PER_WORKSPACE)
    expect(stored['wt-1'][0]).toEqual(expect.objectContaining({ filePath: '/repo/src/f34.ts' }))
  })

  it('records an image file opened in the editor', () => {
    const { emit, values } = setupRecorder()
    emit(
      {
        ...emptySource(),
        openFiles: [
          makeFile('logo', {
            filePath: '/repo/assets/logo.png',
            relativePath: 'assets/logo.png',
            language: 'image'
          })
        ]
      },
      emptySource()
    )
    const stored = parseRecentWorkspaceItems(values.get(RECENT_WORKSPACE_ITEMS_STORAGE_KEY) ?? null)
    expect(stored['wt-1']).toEqual([
      expect.objectContaining({ kind: 'file', filePath: '/repo/assets/logo.png' })
    ])
  })

  it('keeps items saved by another window when two recorders share one storage', () => {
    const values = new Map<string, string>()
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => {
        values.set(key, value)
      }
    }
    const listeners: ((state: RecentItemsSource, previous: RecentItemsSource) => void)[] = []
    const subscribe = (next: (state: RecentItemsSource, previous: RecentItemsSource) => void) => {
      listeners.push(next)
      return () => {}
    }
    createRecentWorkspaceItemsRecorder({ subscribe, storage, now: () => 1 })
    createRecentWorkspaceItemsRecorder({ subscribe, storage, now: () => 2 })
    const [first, second] = listeners
    first({ ...emptySource(), openFiles: [makeFile('one')] }, emptySource())
    second(
      { ...emptySource(), openFiles: [makeFile('two', { filePath: '/repo/src/two.ts' })] },
      emptySource()
    )
    const stored = parseRecentWorkspaceItems(values.get(RECENT_WORKSPACE_ITEMS_STORAGE_KEY) ?? null)
    expect(stored['wt-1'].map((item) => (item.kind === 'file' ? item.filePath : ''))).toEqual([
      '/repo/src/two.ts',
      '/repo/src/one.ts'
    ])
  })

  it('starts fresh when the saved value is corrupt', () => {
    const { emit, values } = setupRecorder('{not json')
    emit({ ...emptySource(), openFiles: [makeFile('x')] }, emptySource())
    const stored = parseRecentWorkspaceItems(values.get(RECENT_WORKSPACE_ITEMS_STORAGE_KEY) ?? null)
    expect(stored['wt-1']).toHaveLength(1)
  })

  it('reads an empty list for a workspace with no saved items', () => {
    const { values } = setupRecorder()
    expect(
      readRecentWorkspaceItems('missing', {
        getItem: (key: string) => values.get(key) ?? null,
        setItem: () => {}
      })
    ).toEqual([])
  })
})

describe('recent workspace items model', () => {
  it('redacts credentials and rejects login codes, tokens and non-web URLs', () => {
    expect(redactRecentWebsiteUrl('https://me:secret@example.com/a?b=1')).toBe(
      'https://example.com/a?b=1'
    )
    expect(redactRecentWebsiteUrl('https://example.com/?code=123')).toBeNull()
    expect(redactRecentWebsiteUrl('https://example.com/#access_token=abc')).toBeNull()
    expect(redactRecentWebsiteUrl('https://example.com/#/route?state=x')).toBeNull()
    expect(redactRecentWebsiteUrl('file:///etc/hosts')).toBeNull()
    expect(redactRecentWebsiteUrl('not a url')).toBeNull()
  })

  it('drops token-like paths and auth query names but keeps ordinary readable pages', () => {
    expect(redactRecentWebsiteUrl('https://app.example.com/invite/friendly-name')).toBeNull()
    expect(
      redactRecentWebsiteUrl('https://app.example.com/files/7fK9dQ2xLp0ZsW8mRt3VbN6yH1cE4aJ')
    ).toBeNull()
    expect(
      redactRecentWebsiteUrl('https://app.example.com/files/7fK9xQ2xLp0ZsW8mRt3VbN6yH1cE4aJ')
    ).toBeNull()
    expect(redactRecentWebsiteUrl('https://example.com/wiki/Woodlandwildernessadventures')).toBe(
      'https://example.com/wiki/Woodlandwildernessadventures'
    )
    expect(redactRecentWebsiteUrl('https://example.com/?jwt=abc')).toBeNull()
    expect(redactRecentWebsiteUrl('https://example.com/?ticket=t&sid=s')).toBeNull()
    expect(redactRecentWebsiteUrl('https://example.com/?X-Session-Token=abc')).toBeNull()
    expect(redactRecentWebsiteUrl('https://en.wikipedia.org/wiki/Quantum_computing')).toBe(
      'https://en.wikipedia.org/wiki/Quantum_computing'
    )
    expect(redactRecentWebsiteUrl('https://github.com/orca/orca/pull/1077?tab=files')).toBe(
      'https://github.com/orca/orca/pull/1077?tab=files'
    )
    expect(redactRecentWebsiteUrl('https://www.google.com/search?q=session+management')).toBe(
      'https://www.google.com/search?q=session+management'
    )
    expect(redactRecentWebsiteUrl('https://example.com/docs/keyword?keyword=monkey')).toBe(
      'https://example.com/docs/keyword?keyword=monkey'
    )
  })

  it('drops corrupt entries and unknown versions when parsing', () => {
    expect(parseRecentWorkspaceItems(JSON.stringify({ version: 2, workspaces: {} }))).toEqual({})
    const raw = JSON.stringify({
      version: 1,
      workspaces: {
        'wt-1': [
          { kind: 'file', filePath: '/a.ts', relativePath: 'a.ts', language: 'ts', at: 1 },
          { kind: 'file', filePath: '', relativePath: 'b.ts', at: 2 },
          { kind: 'website', tabId: 't', url: 'https://example.com/?token=1', title: '', at: 3 },
          { kind: 'terminal', at: 4 }
        ]
      }
    })
    const parsed = parseRecentWorkspaceItems(raw)
    expect(parsed['wt-1']).toEqual([expect.objectContaining({ kind: 'file', filePath: '/a.ts' })])
  })

  it('keeps at most 50 workspaces, dropping the least recently used', () => {
    const stored = Object.fromEntries(
      Array.from({ length: MAX_RECENT_WORKSPACES + 3 }, (_, index) => [
        `wt-${index}`,
        [
          {
            kind: 'file',
            filePath: `/f${index}.ts`,
            relativePath: 'f.ts',
            language: 'ts',
            at: index + 1
          }
        ]
      ])
    )
    const state = parseRecentWorkspaceItems(JSON.stringify({ version: 1, workspaces: stored }))
    expect(Object.keys(state)).toHaveLength(MAX_RECENT_WORKSPACES)
    expect(state['wt-0']).toBeUndefined()
    expect(state[`wt-${MAX_RECENT_WORKSPACES + 2}`]).toBeDefined()
  })

  it('excludes files and sites that are open right now', () => {
    const items = [
      {
        kind: 'file' as const,
        filePath: '/a.ts',
        relativePath: 'a.ts',
        language: 'ts',
        runtimeEnvironmentId: null,
        externalSshTargetId: null,
        at: 1
      },
      {
        kind: 'website' as const,
        tabId: 't',
        url: 'https://example.com/',
        title: '',
        sessionProfileId: null,
        at: 2
      }
    ]
    expect(
      excludeOpenRecentItems(items, {
        files: [{ filePath: '/a.ts' }],
        openUrls: new Set()
      })
    ).toEqual([items[1]])
    expect(
      excludeOpenRecentItems(items, {
        files: [],
        openUrls: new Set(['https://example.com/'])
      })
    ).toEqual([items[0]])
  })
})
