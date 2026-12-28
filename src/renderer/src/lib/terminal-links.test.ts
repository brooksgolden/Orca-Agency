import { performance } from 'node:perf_hooks'
import { describe, expect, it } from 'vitest'
import {
  TERMINAL_FILE_LINK_TAP_CONFORMANCE_CASES,
  columnForTerminalFileLinkTap
} from '../../../shared/terminal/links/terminal-file-link-conformance'
import {
  extractTerminalFileLinkReadings,
  extractTerminalFileLinks,
  isPathInsideWorktree,
  resolveTerminalFileLink,
  toWorktreeRelativePath
} from '../../../shared/terminal/links/terminal-links'
import {
  parseExplicitFileLinkTarget,
  resolveExplicitFileLinkTarget
} from '../../../shared/file-links/explicit-file-link-target'

function extractTerminalFileLinkCandidates(lineText: string) {
  const { links, guesses } = extractTerminalFileLinkReadings(lineText)
  return [...links, ...guesses]
}

function resolveTerminalFileLinkText(text: string, cwd: string) {
  const parsed = parseExplicitFileLinkTarget(text)
  return parsed ? resolveExplicitFileLinkTarget(parsed, cwd) : null
}

function extractTerminalFileLinkAtColumn(lineText: string, column: number) {
  return extractTerminalFileLinkCandidates(lineText)
    .filter((link) => column >= link.startIndex && column < link.endIndex)
    .map(({ pathText, line, column }) => ({ pathText, line, column }))
}

describe('terminal path helpers', () => {
  describe('shared terminal file-link tap conformance', () => {
    it.each(TERMINAL_FILE_LINK_TAP_CONFORMANCE_CASES)('$name', (testCase) => {
      const link = extractTerminalFileLinkAtColumn(
        testCase.lineText,
        columnForTerminalFileLinkTap(testCase)
      )
      if (testCase.expected) {
        expect(link).toContainEqual(testCase.expected)
      } else {
        expect(link).toEqual([])
      }
    })
  })

  it('keeps worktree-relative paths on Windows external files', () => {
    expect(isPathInsideWorktree('C:\\repo\\src\\file.ts', 'C:\\repo')).toBe(true)
    expect(toWorktreeRelativePath('C:\\repo\\src\\file.ts', 'C:\\repo')).toBe('src/file.ts')
  })

  it('resolves parent paths from the cwd on Windows and POSIX without climbing above the root', () => {
    expect(
      resolveTerminalFileLinkText(
        '..\\..\\app-code\\docs\\agent\\README.md',
        'C:\\Users\\alex\\dev\\clients\\Client-One'
      )?.absolutePath
    ).toBe('C:/Users/alex/dev/app-code/docs/agent/README.md')
    expect(
      resolveTerminalFileLinkText('../../app/readme.md', '/home/alice/client')?.absolutePath
    ).toBe('/home/app/readme.md')
    expect(resolveTerminalFileLinkText('../../../../safe.md', '/home')?.absolutePath).toBe(
      '/safe.md'
    )
    expect(resolveTerminalFileLinkText('..\\..\\..\\safe.md', 'C:\\repo')?.absolutePath).toBe(
      'C:/safe.md'
    )
    expect(resolveTerminalFileLinkText('../../safe.md', '//host/share/repo')?.absolutePath).toBe(
      '//host/share/safe.md'
    )
    expect(resolveTerminalFileLinkText('docs/a.md', '/')?.absolutePath).toBe('/docs/a.md')
    expect(resolveTerminalFileLinkText('../x/y.md', '/')?.absolutePath).toBe('/x/y.md')
  })

  it('keeps worktree-relative paths for forward-slash Windows UNC paths', () => {
    expect(isPathInsideWorktree('//server/share/repo/src/file.ts', '\\\\server\\share\\repo')).toBe(
      true
    )
    expect(
      toWorktreeRelativePath('//server/share/repo/src/file.ts', '\\\\server\\share\\repo')
    ).toBe('src/file.ts')

    expect(isPathInsideWorktree('//server/share/repo/src/file.ts', '//Server/Share/Repo')).toBe(
      true
    )
    expect(toWorktreeRelativePath('//server/share/repo/src/file.ts', '//Server/Share/Repo')).toBe(
      'src/file.ts'
    )
  })

  describe('extractTerminalFileLinks bare-filename tokens', () => {
    it('does not treat regular URL hosts as local file paths', () => {
      expect(
        extractTerminalFileLinks(
          'PR opened: https://github.com/stablyai/orca-marketing-website/pull/82'
        )
      ).toEqual([])
    })

    it('emits tentative link candidates for each token in ls-style output', () => {
      const line = 'CLAUDE.md    package.json    pnpm-lock.yaml    README.md'
      const links = extractTerminalFileLinks(line)
      const texts = links.map((link) => link.displayText)
      expect(texts).toEqual(['CLAUDE.md', 'package.json', 'pnpm-lock.yaml', 'README.md'])
      const claudeMd = links[0]
      expect(line.slice(claudeMd.startIndex, claudeMd.endIndex)).toBe('CLAUDE.md')
    })

    it('recognises common extensionless project files (Makefile, LICENSE, …)', () => {
      const links = extractTerminalFileLinks('Makefile LICENSE README Dockerfile src tests')
      expect(links.map((link) => link.displayText).sort()).toEqual([
        'Dockerfile',
        'LICENSE',
        'Makefile',
        'README'
      ])
    })

    it('ignores pure numbers, flag-looking tokens, and dotfile-only strings', () => {
      expect(extractTerminalFileLinks('42 100 .. . -v --verbose src dist')).toEqual([])
    })

    it('still strips trailing punctuation from bare filenames', () => {
      const links = extractTerminalFileLinks('See package.json, pnpm-lock.yaml.')
      expect(links.map((link) => link.displayText)).toEqual(['package.json', 'pnpm-lock.yaml'])
    })

    it('does not double-link bare tokens that are part of an already-matched path', () => {
      const links = extractTerminalFileLinks('./src/file.ts is the entry point')
      expect(links.map((link) => link.displayText)).toEqual(['./src/file.ts'])
    })

    it('carries line:column suffix on bare filenames (e.g. stack-trace output)', () => {
      const links = extractTerminalFileLinks('foo.ts:12:3 failed')
      expect(links).toHaveLength(1)
      expect(links[0]).toMatchObject({ pathText: 'foo.ts', line: 12, column: 3 })
    })

    it('keeps huge no-separator terminal tokens off the hover hot path', () => {
      const line = `${'b'.repeat(80 * 500)} package.json`
      const startedAt = performance.now()

      const links = extractTerminalFileLinks(line)

      expect(performance.now() - startedAt).toBeLessThan(100)
      expect(links.map((link) => link.displayText)).toEqual(['package.json'])
    })
  })

  describe('extractTerminalFileLinks local path tokens', () => {
    it('keeps Unicode path segments in the detected range', () => {
      expect(extractTerminalFileLinks('/tmp/报告.html').map((link) => link.displayText)).toEqual([
        '/tmp/报告.html'
      ])
      expect(
        extractTerminalFileLinks('docs/café/report.pdf').map((link) => link.displayText)
      ).toEqual(['docs/café/report.pdf'])
    })

    it('detects tilde-prefixed POSIX paths', () => {
      const links = extractTerminalFileLinks('~/Documents/Path/file_name')
      expect(links).toHaveLength(1)
      expect(links[0]).toMatchObject({
        pathText: '~/Documents/Path/file_name',
        displayText: '~/Documents/Path/file_name'
      })
    })

    it('detects absolute paths with spaces before the filename', () => {
      const links = extractTerminalFileLinkCandidates(
        '/Users/Path/FolderName with Space/content.js'
      )
      expect(links).toContainEqual(
        expect.objectContaining({
          pathText: '/Users/Path/FolderName with Space/content.js',
          displayText: '/Users/Path/FolderName with Space/content.js'
        })
      )
    })

    it('stops a spaced absolute path before trailing prose', () => {
      const links = extractTerminalFileLinkCandidates(
        'Open /Users/Path/FolderName with Space/content.js for details'
      )
      expect(links).toContainEqual(
        expect.objectContaining({
          pathText: '/Users/Path/FolderName with Space/content.js',
          displayText: '/Users/Path/FolderName with Space/content.js'
        })
      )
    })

    it('detects an extensionless absolute path ending in a spaced segment', () => {
      const links = extractTerminalFileLinkCandidates('/Users/alice/My Folder')
      expect(links).toContainEqual(
        expect.objectContaining({
          pathText: '/Users/alice/My Folder',
          displayText: '/Users/alice/My Folder'
        })
      )
    })

    it('trims terminal padding after line-ending spaced paths', () => {
      const links = extractTerminalFileLinkCandidates('/Users/alice/My Folder   ')
      expect(links).toContainEqual(
        expect.objectContaining({
          pathText: '/Users/alice/My Folder',
          displayText: '/Users/alice/My Folder'
        })
      )
    })

    it('does not treat mid-line command arguments as line-ending spaced paths', () => {
      const links = extractTerminalFileLinks('run /usr/bin/env node, then continue')
      expect(links.map((link) => link.pathText)).not.toContain('/usr/bin/env node')
    })

    it('keeps trailing separators on directory-like absolute paths', () => {
      const links = extractTerminalFileLinks('/Users/alice/worktree/')
      expect(links).toHaveLength(1)
      expect(links[0]).toMatchObject({
        pathText: '/Users/alice/worktree/',
        displayText: '/Users/alice/worktree/'
      })
    })

    it('does not linkify root-only or relative trailing separator tokens', () => {
      expect(extractTerminalFileLinks('progress 1 / 3')).toEqual([])
      expect(extractTerminalFileLinks('/')).toEqual([])
      expect(extractTerminalFileLinks('./')).toEqual([])
      expect(extractTerminalFileLinks('../')).toEqual([])
      expect(extractTerminalFileLinks('~/')).toEqual([])
      expect(extractTerminalFileLinks('C:\\')).toEqual([])
    })

    it('detects an extensionless relative path ending in a spaced segment', () => {
      const links = extractTerminalFileLinkCandidates('./My Folder')
      expect(links).toContainEqual(
        expect.objectContaining({
          pathText: './My Folder',
          displayText: './My Folder'
        })
      )
    })

    it('detects framework route paths with bracket and paren segments', () => {
      const links = extractTerminalFileLinks(
        'Error in app/(shop)/products/[productId]/page.tsx:42:7'
      )
      expect(links).toHaveLength(1)
      expect(links[0]).toMatchObject({
        pathText: 'app/(shop)/products/[productId]/page.tsx',
        line: 42,
        column: 7,
        displayText: 'app/(shop)/products/[productId]/page.tsx:42:7'
      })
    })

    it('handles large spaced path lists without quadratic overlap scans', () => {
      const line = Array.from({ length: 20_000 }, () => '/tmp/Foo Bar/file').join(', ')

      const links = extractTerminalFileLinkCandidates(line)

      expect(links.filter((link) => link.pathText === '/tmp/Foo Bar/file')).toHaveLength(20_000)
    }, 5_000)

    it('keeps extension-heavy assistant prose on a bounded scan path', () => {
      const filenames = Array.from({ length: 20_000 }, (_, index) => `report-${index}.txt`)
      const { links, guesses } = extractTerminalFileLinkReadings(`/tmp/root/${filenames.join(' ')}`)

      expect(links[0].pathText).toBe('/tmp/root/report-0.txt')
      expect(links.at(-1)?.pathText).toBe('report-19999.txt')
      expect(guesses.length).toBeLessThanOrEqual(10)
    })
  })

  it('supports Windows cwd resolution for terminal file links', () => {
    expect(
      resolveTerminalFileLink(
        {
          pathText: '.\\src\\file.ts',
          line: 12,
          column: 3,
          startIndex: 0,
          endIndex: 13,
          displayText: '.\\src\\file.ts:12:3'
        },
        'C:\\repo'
      )
    ).toEqual({
      absolutePath: 'C:/repo/src/file.ts',
      line: 12,
      column: 3
    })
  })

  it('resolves tilde-prefixed POSIX paths against the cwd user home', () => {
    expect(
      resolveTerminalFileLink(
        {
          pathText: '~/Documents/Path/file_name',
          line: null,
          column: null,
          startIndex: 0,
          endIndex: 26,
          displayText: '~/Documents/Path/file_name'
        },
        '/Users/alice/project'
      )
    ).toEqual({
      absolutePath: '/Users/alice/Documents/Path/file_name',
      line: null,
      column: null
    })
  })

  it('resolves tilde-prefixed Windows paths against the cwd user home', () => {
    expect(
      resolveTerminalFileLink(
        {
          pathText: '~/Documents/Path/file_name',
          line: null,
          column: null,
          startIndex: 0,
          endIndex: 26,
          displayText: '~/Documents/Path/file_name'
        },
        'C:\\Users\\Alice\\project'
      )
    ).toEqual({
      absolutePath: 'C:/Users/Alice/Documents/Path/file_name',
      line: null,
      column: null
    })
  })

  it('resolves tilde-prefixed paths against explicit terminal home when cwd is outside home', () => {
    expect(
      resolveTerminalFileLink(
        {
          pathText: '~/Documents/Path/file_name',
          line: null,
          column: null,
          startIndex: 0,
          endIndex: 26,
          displayText: '~/Documents/Path/file_name'
        },
        '/workspace/project',
        '/home/alice'
      )
    ).toEqual({
      absolutePath: '/home/alice/Documents/Path/file_name',
      line: null,
      column: null
    })
  })

  it('resolves exact repo-relative OSC hyperlink text', () => {
    expect(resolveTerminalFileLinkText('docs/README.md', '/repo')).toEqual({
      absolutePath: '/repo/docs/README.md',
      line: null,
      column: null
    })
  })

  it('keeps line and column suffixes from exact OSC hyperlink text', () => {
    expect(resolveTerminalFileLinkText('docs/README.md:12:3', '/repo')).toEqual({
      absolutePath: '/repo/docs/README.md',
      line: 12,
      column: 3
    })
  })

  it('keeps prose outside the detected file-link range', () => {
    expect(extractTerminalFileLinks('open docs/README.md')).toEqual([
      expect.objectContaining({ pathText: 'docs/README.md', startIndex: 5 })
    ])
  })

  describe('plain-text file:// URIs', () => {
    it('extracts a printed file:// URI as a file link resolving to its path', () => {
      const line = 'Report: file:///Users/dev/orca/report.html'
      const link = extractTerminalFileLinks(line).find(
        (candidate) => candidate.displayText === 'file:///Users/dev/orca/report.html'
      )
      expect(link).toMatchObject({ pathText: '/Users/dev/orca/report.html' })
      expect(resolveTerminalFileLink(link!, '/Users/dev/orca')).toEqual({
        absolutePath: '/Users/dev/orca/report.html',
        line: null,
        column: null
      })
    })

    it('does not also emit a bare-path link for the URI body', () => {
      const links = extractTerminalFileLinks('file:///Users/dev/orca/report.html')
      expect(links.map((link) => link.displayText)).toEqual(['file:///Users/dev/orca/report.html'])
    })

    it('exposes file:// URIs to the hover candidate pass as well', () => {
      const candidates = extractTerminalFileLinkCandidates('file:///tmp/out.txt:9')
      expect(candidates.some((link) => link.pathText === '/tmp/out.txt' && link.line === 9)).toBe(
        true
      )
    })
  })
})
