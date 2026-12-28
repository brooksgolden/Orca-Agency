import { readFileSync } from 'node:fs'
import { Terminal } from '@xterm/headless'
import type { ILink } from '@xterm/xterm'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { getConnectionId } from '@/lib/workspace/ownership/connection-context'
import { findTerminalFileLinksAtBufferPosition } from '../../../../shared/terminal/links/terminal-link-buffer-hit-testing'
import { createTerminalLinkTestDoubles } from './terminal-link-handlers-test-fixtures'
import {
  createDeferred,
  flushAsyncWork,
  installTerminalLinkTestEnvironment,
  setPlatform
} from './terminal-link-handlers-test-harness'
import {
  createProviderSetup,
  makeBufferLine,
  makeExistsCache,
  type TestBufferLine
} from './terminal-link-provider-buffer-fixtures'

const doubles = createTerminalLinkTestDoubles()
const { storeState, fsPathExistsMock, runtimeEnvironmentCallMock, statMock } = doubles
vi.mock('@/store', () => ({ useAppStore: { getState: () => storeState } }))
vi.mock('../../../../shared/editor-language/editor-language-detect', () => ({
  detectLanguage: () => 'plaintext'
}))
vi.mock('@/lib/workspace/activation/worktree-activation', () => ({
  activateAndRevealWorkspace: vi.fn(),
  activateAndRevealWorktree: vi.fn()
}))
vi.mock('@/lib/workspace/ownership/connection-context', () => ({
  getConnectionId: vi.fn(() => null)
}))
installTerminalLinkTestEnvironment(doubles)

const firstPath = '/home/alice/dev/notes/README.md'
const secondPath = '/home/alice/dev/renderer/package.json'
const capture = readFileSync(
  new URL('./terminal-link-transcripts/consecutive-absolute-file-paths.txt', import.meta.url),
  'utf8'
)
const terminals: Terminal[] = []
afterEach(() => {
  for (const terminal of terminals.splice(0)) {
    terminal.dispose()
  }
})

async function replayRows(data = capture): Promise<TestBufferLine[]> {
  const terminal = new Terminal({ cols: 80, rows: 10, allowProposedApi: true })
  terminals.push(terminal)
  await new Promise<void>((resolve) => terminal.write(data, resolve))
  const rows: TestBufferLine[] = []
  for (let y = 0; y < terminal.rows; y++) {
    const row = terminal.buffer.active.getLine(y)
    if (row) {
      rows.push(row)
    }
  }
  return rows
}

function hover(
  provider: ReturnType<typeof createProviderSetup>['provider'],
  row: number
): Promise<ILink[]> {
  return new Promise((resolve) => provider.provideLinks(row, (links) => resolve(links ?? [])))
}

function sshProbe(): void {
  vi.mocked(getConnectionId).mockReturnValue('ssh-notes')
  fsPathExistsMock.mockImplementation(async ({ filePath }) => {
    if (filePath === firstPath || filePath === secondPath) {
      return true
    }
    throw new Error('ENOTDIR: joined path is not a file')
  })
}

describe('terminal link candidates fail independently', () => {
  it.each([
    ['narrow', ['C:', '\\Users\\example\\dev\\repo\\DECIS', 'IONS.md:12:4']],
    ['wide', ['C:\\Users\\example\\dev\\repo\\DECISIONS.md:12:4']]
  ])(
    'offers the same file actions from every path row in a %s Codex table',
    async (_width, fragments) => {
      setPlatform('Windows')
      const path = 'C:/Users/example/dev/repo/DECISIONS.md'
      const displayText = fragments.join('')
      const linesColumn = Math.max(...fragments.map((fragment) => fragment.length)) + 3
      const rows = await replayRows(
        [
          `${'File'.padEnd(linesColumn)}Lines`,
          `${'─'.repeat(linesColumn - 2)}  ─────`,
          `${fragments[0].padEnd(linesColumn)}12, 22`,
          ...fragments.slice(1),
          `${'─'.repeat(linesColumn - 2)}  ─────`,
          `${'C:\\Users\\example\\other.md'.padEnd(linesColumn)}42`
        ].join('\r\n')
      )
      expect(rows.slice(2, 2 + fragments.length).every((row) => !row.isWrapped)).toBe(true)
      vi.mocked(window.api.shell.pathExists).mockImplementation(async (value) => value === path)
      const request = vi.fn()
      const { provider, linkTooltip } = createProviderSetup(rows, new Map(), {
        startupCwd: 'C:/Users/example/dev/repo',
        worktreePath: 'C:/Users/example/dev/repo',
        getLinkActionContext: () => ({
          paneId: 1,
          pointerGesture: { canRequestAction: () => true, dispose: vi.fn() },
          claimPtyMouse: vi.fn(() => true),
          request,
          focusTerminal: vi.fn(),
          sourceOwner: { kind: 'local' }
        })
      })
      // SAFETY: activation only reads these mouse coordinates, button and modifiers, and preventDefault.
      const click = {
        button: 0,
        clientX: 12,
        clientY: 24,
        preventDefault: vi.fn()
      } as unknown as MouseEvent
      for (const [index, fragment] of fragments.entries()) {
        const y = index + 3
        const links = await hover(provider, y)
        expect(links.map((link) => [link.text, link.range])).toEqual([
          [displayText, { start: { x: 1, y }, end: { x: fragment.length, y } }]
        ])
        const [link] = links
        link.hover?.(click, link.text)
        expect(linkTooltip.textContent).toBe(
          `${path} (Click for actions, Ctrl+click to open, or Shift+Ctrl+click for default app)`
        )
        link.activate(click, link.text)
        expect(request).toHaveBeenLastCalledWith(
          expect.objectContaining({
            destination: path,
            primary: expect.objectContaining({ label: 'Open file' }),
            alternate: expect.objectContaining({ label: 'Open with default app' })
          })
        )
        const buffer = { getLine: (row: number) => rows[row] }
        const hit = (x: number) => findTerminalFileLinksAtBufferPosition(buffer, { x, y }, 80)
        expect(hit(1).links).toContainEqual(
          expect.objectContaining({
            pathText: path.replaceAll('/', '\\'),
            line: 12,
            column: 4
          })
        )
        expect(hit(fragment.length + 1).links).not.toContainEqual(
          expect.objectContaining({ displayText })
        )
      }
      expect(request).toHaveBeenCalledTimes(fragments.length)
    }
  )

  it('keeps two independently wrapped path columns clickable on their own cells', async () => {
    const left = ['/repo/Local Apps', '/notes.md']
    const right = ['/repo/src', '/main.ts']
    const rightColumn = 20
    const rows = await replayRows(
      left.map((cell, index) => cell.padEnd(rightColumn) + right[index]).join('\r\n')
    )
    vi.mocked(window.api.shell.pathExists).mockImplementation(async (path) =>
      [left.join(''), right.join('')].includes(path)
    )
    const { provider } = createProviderSetup(rows, new Map())
    const links = await hover(provider, 2)
    expect(links.map((link) => [link.text, link.range])).toEqual([
      [left.join(''), { start: { x: 1, y: 2 }, end: { x: left[1].length, y: 2 } }],
      [
        right.join(''),
        { start: { x: rightColumn + 1, y: 2 }, end: { x: rightColumn + right[1].length, y: 2 } }
      ]
    ])
  })

  it('keeps valid SSH links on consecutive captured rows when the joined path probe rejects', async () => {
    const rows = await replayRows()
    expect(
      rows.slice(0, 2).map((row) => [row.translateToString(true), row.isWrapped, row.length])
    ).toEqual([
      [firstPath, false, 80],
      [secondPath, false, 80]
    ])
    sshProbe()
    const cache = makeExistsCache()
    const { provider } = createProviderSetup(rows, cache, {
      startupCwd: '/home/alice/dev',
      worktreePath: '/home/alice/dev'
    })
    expect((await hover(provider, 1)).map((link) => link.text)).toEqual([firstPath])
    expect((await hover(provider, 2)).map((link) => link.text)).toEqual([secondPath])
    expect(fsPathExistsMock).toHaveBeenCalledWith({
      filePath: firstPath + secondPath,
      connectionId: 'ssh-notes'
    })
    expect(window.api.shell.pathExists).not.toHaveBeenCalled()
    expect([...cache.values()].map((entry) => entry.exists)).toEqual([true, true])
    expect([...cache.keys()].some((key) => key.includes(firstPath + secondPath))).toBe(false)
  })

  it('preserves a real hard-wrapped path beside a rejected joined candidate', async () => {
    const rows = await replayRows(`/home/alice/dev/notes/\r\nREADME.md\r\n${secondPath}\r\n`)
    sshProbe()
    const { provider } = createProviderSetup(rows, new Map(), {
      startupCwd: '/home/alice/dev',
      worktreePath: '/home/alice/dev'
    })
    const links = await hover(provider, 1)
    expect(links.map((link) => link.text)).toEqual([firstPath])
    expect(links[0]?.range).toEqual({ start: { x: 1, y: 1 }, end: { x: 'README.md'.length, y: 2 } })
  })

  it('preserves verified client links when an uncached neighbor probe fails', async () => {
    const rows = await replayRows()
    const cache = makeExistsCache([
      [`active\0${firstPath}`, true],
      [`active\0${secondPath}`, true]
    ])
    window.api.shell.pathsExist = vi.fn().mockRejectedValue(new Error('ENOTDIR: joined path'))
    const { provider } = createProviderSetup(rows, cache, {
      startupCwd: '/home/alice/dev',
      worktreePath: '/home/alice/dev'
    })
    expect((await hover(provider, 1)).map((link) => link.text)).toEqual([firstPath])
    expect(fsPathExistsMock).not.toHaveBeenCalled()
    expect(runtimeEnvironmentCallMock).not.toHaveBeenCalled()
    expect([...cache.values()].map((entry) => entry.exists)).toEqual([true, true])
  })

  it('uses paired-host per-path answers without consulting the client filesystem', async () => {
    const rows = await replayRows()
    runtimeEnvironmentCallMock.mockImplementation(async ({ method, params }) => {
      if (method !== 'files.pathsExist' || !Array.isArray(params?.relativePaths)) {
        throw new Error('Unexpected remote probe')
      }
      return {
        id: 'paths',
        ok: true,
        result: params.relativePaths.map((path) =>
          path === 'notes/README.md' || path === 'renderer/package.json'
            ? { exists: true }
            : { error: 'ENOTDIR: joined path' }
        ),
        _meta: { runtimeId: 'remote' }
      }
    })
    const cache = makeExistsCache()
    const { provider } = createProviderSetup(rows, cache, {
      startupCwd: '/home/alice/dev',
      worktreePath: '/home/alice/dev',
      runtimeEnvironmentId: 'env-notes'
    })
    expect((await hover(provider, 1)).map((link) => link.text)).toEqual([firstPath])
    expect(runtimeEnvironmentCallMock).toHaveBeenCalledWith(
      expect.objectContaining({ selector: 'env-notes', method: 'files.pathsExist' })
    )
    expect(fsPathExistsMock).not.toHaveBeenCalled()
    expect(window.api.shell.pathExists).not.toHaveBeenCalled()
    expect([...cache.values()].map((entry) => entry.exists)).toEqual([true])
  })

  it('does not cache a transport failure as missing and can retry the next hover', async () => {
    const rows = await replayRows()
    vi.mocked(getConnectionId).mockReturnValue('ssh-notes')
    fsPathExistsMock.mockRejectedValue(new Error('Connection lost'))
    const cache = makeExistsCache()
    const { provider } = createProviderSetup(rows, cache, {
      startupCwd: '/home/alice/dev',
      worktreePath: '/home/alice/dev'
    })
    expect(await hover(provider, 1)).toEqual([])
    expect(cache.size).toBe(0)
    sshProbe()
    expect((await hover(provider, 1)).map((link) => link.text)).toEqual([firstPath])
    expect([...cache.values()].map((entry) => entry.exists)).toEqual([true])
  })

  it('retries an expired missing sibling-workspace path on its paired host', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000)
    let available = false
    runtimeEnvironmentCallMock.mockImplementation(async ({ method }) => {
      if (method !== 'files.resolveTerminalPath') {
        throw new Error('Unexpected remote probe')
      }
      return {
        id: 'sibling',
        ok: true,
        result: {
          worktree: 'sibling-worktree',
          relativePath: 'notes/README.md',
          absolutePath: firstPath,
          exists: available,
          isDirectory: false
        },
        _meta: { runtimeId: 'remote' }
      }
    })
    const { provider } = createProviderSetup([makeBufferLine(firstPath)], makeExistsCache(), {
      startupCwd: '/srv/repo',
      worktreePath: '/srv/repo',
      runtimeEnvironmentId: 'env-notes'
    })
    try {
      expect(await hover(provider, 1)).toEqual([])
      available = true
      now.mockReturnValue(10_999)
      expect(await hover(provider, 1)).toEqual([])
      expect(runtimeEnvironmentCallMock).toHaveBeenCalledOnce()
      now.mockReturnValue(11_000)
      expect((await hover(provider, 1)).map((link) => link.text)).toEqual([firstPath])
      expect(runtimeEnvironmentCallMock).toHaveBeenCalledTimes(2)
      expect(statMock).not.toHaveBeenCalled()
      expect(window.api.shell.pathExists).not.toHaveBeenCalled()
    } finally {
      now.mockRestore()
    }
  })

  it('drops a verified candidate when its buffer row changes while another candidate rejects', async () => {
    const rows = await replayRows()
    const pending = createDeferred<boolean>()
    vi.mocked(getConnectionId).mockReturnValue('ssh-notes')
    fsPathExistsMock.mockImplementation(async ({ filePath }) => {
      if (filePath === firstPath) {
        return pending.promise
      }
      throw new Error('ENOTDIR: joined path')
    })
    const { provider } = createProviderSetup(rows, new Map(), {
      startupCwd: '/home/alice/dev',
      worktreePath: '/home/alice/dev'
    })
    const callback = vi.fn()
    provider.provideLinks(1, callback)
    await flushAsyncWork()
    rows[0] = makeBufferLine('changed terminal output')
    pending.resolve(true)
    await flushAsyncWork()
    await flushAsyncWork()
    expect(callback).not.toHaveBeenCalled()
  })
})
