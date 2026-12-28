import {
  detectTerminalComposerDraft,
  hasTerminalComposerPlaceholder
} from '../../../shared/terminal/input/terminal-composer-draft'
import type { HeadlessEmulator } from './headless-emulator'
import type { HeadlessTerminalRow } from './headless-terminal-rows'
import type { RuntimeTerminalRowMetadata } from '../../../shared/terminal/runtime/runtime-terminal-contracts'
import type { TerminalGridReadOptions } from '../../../shared/terminal/viewport/terminal-line-applied-columns'
import type { RuntimeTerminalProjection } from '../../../shared/terminal/runtime/runtime-terminal-contracts'

type TerminalProjectionEmulator = Pick<
  HeadlessEmulator,
  'getBufferTailRows' | 'getVisibleRows' | 'getVisibleBufferRange' | 'getCursorLineContext'
>

export function projectTerminalRows(
  rows: HeadlessTerminalRow[],
  limit = rows.length
): {
  lines: string[]
  tailRows: RuntimeTerminalRowMetadata[]
} {
  const projected: HeadlessTerminalRow[] = []
  let previous = -2
  rows.forEach((row, index) => {
    if (!row.text.trim()) {
      return
    }
    projected.push({
      text: row.text.trimEnd(),
      metadata: {
        ...row.metadata,
        trailingSpaces: row.metadata.trailingSpaces + row.text.length - row.text.trimEnd().length,
        wrapped: index === previous + 1 && row.metadata.wrapped
      }
    })
    previous = index
  })
  const kept = projected.slice(-limit)
  return {
    lines: kept.map((row) => row.text),
    tailRows: kept.map((row, index) => ({
      ...row.metadata,
      wrapped: index > 0 && row.metadata.wrapped
    }))
  }
}

export function projectTerminalTailLines(
  emulator: TerminalProjectionEmulator,
  limit: number
): RuntimeTerminalProjection & { tailRows: RuntimeTerminalRowMetadata[] } {
  const tail = emulator.getBufferTailRows(limit)
  const visible = emulator.getVisibleRows()
  const visibleRange = emulator.getVisibleBufferRange()
  const cursorContext = emulator.getCursorLineContext()
  const draft = detectTerminalComposerDraft(cursorContext)
  const composerState = draft
    ? 'draft'
    : hasTerminalComposerPlaceholder(cursorContext)
      ? 'empty'
      : 'unknown'
  if (draft && visibleRange.endExclusive === visibleRange.totalLength) {
    visible[draft.promptRow] = {
      text: draft.promptGlyph,
      metadata: { wrapped: false, trailingSpaces: 0 }
    }
    for (let row = draft.promptRow + 1; row <= draft.endRow; row += 1) {
      visible[row] = { text: '', metadata: { wrapped: false, trailingSpaces: 0 } }
    }
    const scrollbackTail = tail.slice(0, Math.max(0, tail.length - visible.length))
    tail.splice(0, tail.length, ...scrollbackTail, ...visible)
  }
  return {
    ...projectTerminalRows(tail, limit),
    ...(draft ? { draft: draft.text } : {}),
    composerState
  }
}

export function projectTerminalVisibleLines(
  emulator: TerminalProjectionEmulator,
  options?: TerminalGridReadOptions
): {
  lines: string[]
  tailRows: RuntimeTerminalRowMetadata[]
  draft?: string
  composerState: NonNullable<RuntimeTerminalProjection['composerState']>
} {
  const visible = emulator.getVisibleRows(options)
  const cursorContext = emulator.getCursorLineContext(undefined, options)
  const draft = detectTerminalComposerDraft(cursorContext)
  const composerState = draft
    ? 'draft'
    : hasTerminalComposerPlaceholder(cursorContext)
      ? 'empty'
      : 'unknown'
  if (draft) {
    visible[draft.promptRow] = {
      text: draft.promptGlyph,
      metadata: { wrapped: false, trailingSpaces: 0 }
    }
    for (let row = draft.promptRow + 1; row <= draft.endRow; row += 1) {
      visible[row] = { text: '', metadata: { wrapped: false, trailingSpaces: 0 } }
    }
  }
  return {
    ...projectTerminalRows(visible),
    ...(draft ? { draft: draft.text } : {}),
    composerState
  }
}

const PROJECTED_PROMPT_GLYPHS: ReadonlySet<string> = new Set(['❯', '›', '»'])

/** Restore blanked drafts before rules inspect what the TUI painted. */
export function restoreProjectedComposerDraft(
  lines: readonly string[],
  draft: string | undefined
): string[] {
  const promptRow = draft ? lines.findLastIndex((line) => PROJECTED_PROMPT_GLYPHS.has(line)) : -1
  if (draft === undefined || promptRow === -1) {
    return [...lines]
  }
  const [first = '', ...rest] = draft.split('\n')
  return [
    ...lines.slice(0, promptRow),
    `${lines[promptRow]} ${first}`,
    ...rest,
    ...lines.slice(promptRow + 1)
  ]
}
