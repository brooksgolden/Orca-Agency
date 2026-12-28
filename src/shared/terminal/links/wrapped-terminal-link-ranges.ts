import {
  canStartHardWrappedPath,
  getHardWrappedPathPrefix,
  getHardWrappedPathSuffix,
  isClosedPathWrapper,
  getHardWrappedPathTableContinuation,
  getHardWrappedPathTableStarts,
  isHardWrappedPathContinuation,
  isHardWrappedPathFragment,
  isIncompleteHardWrappedPathStart,
  withHardWrappedLineHashFragment,
  type HardWrappedPathFragmentRow
} from './hard-wrapped-terminal-path-fragments'
import { translateLineWithColumns } from '../../terminal-link-buffer-columns'
import type {
  TerminalLinkBuffer,
  TerminalLinkBufferLine,
  TerminalLinkBufferRange
} from './terminal-link-buffer'

type WrappedLogicalRow = HardWrappedPathFragmentRow & {
  y: number
  startIndex: number
}

export type WrappedLogicalLine = {
  text: string
  rows: WrappedLogicalRow[]
  fingerprint: string
  isTableCell?: true
}

const MAX_SOFT_WRAPPED_LINK_ROWS = 200
const MAX_SOFT_WRAPPED_LINK_CHARS = 20_000

function trimHardWrappedPathRow(line: TerminalLinkBufferLine): HardWrappedPathFragmentRow | null {
  const translated = translateLineWithColumns(line)
  const startIndex = translated.text.search(/\S/)
  if (startIndex === -1) {
    return null
  }

  let endIndex = translated.text.length
  while (endIndex > startIndex && /\s/.test(translated.text[endIndex - 1])) {
    endIndex--
  }

  return {
    text: translated.text.slice(startIndex, endIndex),
    sourceText: translated.text,
    columns: translated.columns.slice(startIndex, endIndex + 1),
    isWrapped: line.isWrapped,
    lineLength: line.length
  }
}

function toWrappedLogicalRow(
  row: HardWrappedPathFragmentRow,
  y: number,
  startIndex: number
): WrappedLogicalRow {
  return { ...row, y, startIndex }
}

function getWrappedRowsFingerprint(rows: WrappedLogicalRow[]): string {
  return rows
    .map(
      (row) => `${row.y}:${row.isWrapped ? 1 : 0}:${row.lineLength}:${row.sourceText}\0${row.text}`
    )
    .join('\n')
}

function toWrappedLogicalLine(rows: WrappedLogicalRow[], text: string): WrappedLogicalLine {
  return { text, rows: [...rows], fingerprint: getWrappedRowsFingerprint(rows) }
}

export function buildWrappedLogicalLine(
  buffer: TerminalLinkBuffer,
  bufferLineNumber: number
): WrappedLogicalLine | null {
  const y = bufferLineNumber - 1
  if (!buffer.getLine(y)) {
    return null
  }

  let startY = y
  let rowCount = 1
  while (startY > 0 && buffer.getLine(startY)?.isWrapped) {
    if (rowCount >= MAX_SOFT_WRAPPED_LINK_ROWS) {
      return null
    }
    startY--
    rowCount++
  }

  let endY = y
  while (buffer.getLine(endY + 1)?.isWrapped) {
    if (rowCount >= MAX_SOFT_WRAPPED_LINK_ROWS) {
      return null
    }
    endY++
    rowCount++
  }

  let text = ''
  const rows: WrappedLogicalRow[] = []
  for (let rowY = startY; rowY <= endY; rowY++) {
    const line = buffer.getLine(rowY)
    if (!line) {
      return null
    }
    const translated = translateLineWithColumns(line)
    // Why: terminal hover runs on the renderer interaction path; enormous
    // no-newline blobs are not useful file links and can freeze the window.
    if (text.length + translated.text.length > MAX_SOFT_WRAPPED_LINK_CHARS) {
      return null
    }
    rows.push({
      y: rowY,
      text: translated.text,
      sourceText: translated.text,
      columns: translated.columns,
      startIndex: text.length,
      isWrapped: line.isWrapped,
      lineLength: line.length
    })
    text += translated.text
  }

  return toWrappedLogicalLine(rows, text)
}

function appendHardWrappedPathTableCandidates(
  candidates: WrappedLogicalLine[],
  start: HardWrappedPathFragmentRow,
  startY: number,
  currentY: number,
  maxRows: number,
  readRow: (y: number) => HardWrappedPathFragmentRow | null
): void {
  for (const { cell, nextColumn } of getHardWrappedPathTableStarts(start)) {
    if (isClosedPathWrapper(cell.text)) {
      continue
    }
    let text = cell.text
    const rows = [toWrappedLogicalRow(cell, startY, 0)]
    for (let y = startY + 1; y < startY + maxRows; y++) {
      const row = readRow(y)
      const continuation =
        row && getHardWrappedPathTableContinuation(row, cell.columns[0], nextColumn)
      if (!continuation || text.length + continuation.text.length > MAX_SOFT_WRAPPED_LINK_CHARS) {
        break
      }
      rows.push(toWrappedLogicalRow(continuation, y, text.length))
      text += continuation.text
      if (y >= currentY) {
        candidates.push({ ...toWrappedLogicalLine(rows, text), isTableCell: true })
      }
      if (isClosedPathWrapper(text)) {
        break
      }
    }
  }
}

export function buildHardWrappedPathLogicalLineCandidates(
  buffer: TerminalLinkBuffer,
  bufferLineNumber: number,
  maxRows = 20
): WrappedLogicalLine[] {
  // Why: agent TUIs may hard-wrap long paths into separate terminal rows, so
  // xterm's isWrapped metadata is absent even though the visible path continues.
  const currentY = bufferLineNumber - 1
  if (!buffer.getLine(currentY)) {
    return []
  }

  const minY = Math.max(0, currentY - maxRows + 1)
  const candidates: WrappedLogicalLine[] = []
  const translatedRows = new Map<number, HardWrappedPathFragmentRow | null>()
  const readRow = (y: number): HardWrappedPathFragmentRow | null => {
    const cached = translatedRows.get(y)
    if (cached !== undefined) {
      return cached
    }
    const line = buffer.getLine(y)
    const row = line ? trimHardWrappedPathRow(line) : null
    translatedRows.set(y, row)
    return row
  }
  for (let startY = currentY; startY >= minY; startY--) {
    const start = readRow(startY)
    if (!start) {
      continue
    }
    appendHardWrappedPathTableCandidates(candidates, start, startY, currentY, maxRows, readRow)
    if (isClosedPathWrapper(start.text)) {
      continue
    }
    const canStartWholeRow = canStartHardWrappedPath(start.text)
    const startSuffix = getHardWrappedPathSuffix(start)
    const canStartBoundary = Boolean(
      startSuffix &&
      (canStartHardWrappedPath(startSuffix.text) ||
        isIncompleteHardWrappedPathStart(startSuffix.text))
    )
    // Why: hover calls this for every terminal row; reject non-path starts
    // before translating their possible continuation rows.
    if (!canStartWholeRow && !canStartBoundary) {
      continue
    }

    const sourceRows: { row: HardWrappedPathFragmentRow; y: number }[] = [{ row: start, y: startY }]
    for (let rowY = startY + 1; rowY < startY + maxRows; rowY++) {
      const row = readRow(rowY)
      if (!row) {
        break
      }
      sourceRows.push({ row, y: rowY })
      if (!isHardWrappedPathContinuation(row.text)) {
        break
      }
    }

    let lastWholeCandidateText: string | null = null
    if (canStartWholeRow) {
      let text = ''
      const rows: WrappedLogicalRow[] = []
      for (const sourceRow of sourceRows) {
        if (sourceRow.y > startY && !isHardWrappedPathFragment(sourceRow.row.text)) {
          break
        }
        rows.push(toWrappedLogicalRow(sourceRow.row, sourceRow.y, text.length))
        text += sourceRow.row.text
        if (sourceRow.y >= currentY) {
          candidates.push(toWrappedLogicalLine(rows, text))
          lastWholeCandidateText = text
        }
        if (isClosedPathWrapper(text)) {
          break
        }
      }
    }

    if (!startSuffix || !canStartBoundary) {
      continue
    }
    let boundaryText = startSuffix.text
    const boundaryRows = [toWrappedLogicalRow(startSuffix, startY, 0)]
    let reachedMixedContinuation = false
    for (let rowIndex = 1; rowIndex < sourceRows.length; rowIndex++) {
      const sourceRow = sourceRows[rowIndex]
      if (isHardWrappedPathContinuation(sourceRow.row.text)) {
        boundaryRows.push(toWrappedLogicalRow(sourceRow.row, sourceRow.y, boundaryText.length))
        boundaryText += sourceRow.row.text
        if (isClosedPathWrapper(boundaryText)) {
          break
        }
        continue
      }

      reachedMixedContinuation = true
      const finalPrefix = getHardWrappedPathPrefix(sourceRow.row)
      if (finalPrefix && finalPrefix.text.length < sourceRow.row.text.length) {
        const canClosePath = canStartHardWrappedPath(boundaryText + finalPrefix.text)
        // Why: `#` ends a wrapped path's rows (`on.tsx#anchor`), but a closing `#L10` is still the path's line.
        const nextLine = buffer.getLine(sourceRow.y + 1)
        const closingRow = withHardWrappedLineHashFragment(sourceRow.row, finalPrefix, nextLine)
        boundaryRows.push(toWrappedLogicalRow(closingRow, sourceRow.y, boundaryText.length))
        boundaryText += closingRow.text
        if (sourceRow.y >= currentY && canClosePath) {
          // Why: only the first mixed continuation can close a hard-wrapped path;
          // emitting more boundary combinations can merge sibling links.
          candidates.push(toWrappedLogicalLine(boundaryRows, boundaryText))
        }
      }
      break
    }

    // oxlint-disable-next-line unicorn/prefer-at -- the phone's terminal WebView (Chrome 74) has no Array#at
    const lastBoundaryRow = boundaryRows[boundaryRows.length - 1]
    if (
      !reachedMixedContinuation &&
      isIncompleteHardWrappedPathStart(startSuffix.text) &&
      boundaryRows.length >= 2 &&
      lastBoundaryRow.y >= currentY &&
      canStartHardWrappedPath(boundaryText) &&
      lastWholeCandidateText !== boundaryText
    ) {
      candidates.push(toWrappedLogicalLine(boundaryRows, boundaryText))
    }
  }

  return candidates.sort((left, right) => right.rows.length - left.rows.length)
}

function mapLogicalIndexToBufferPosition(
  logicalLine: WrappedLogicalLine,
  index: number,
  bias: 'start' | 'end'
): { x: number; y: number } | null {
  for (let rowIndex = 0; rowIndex < logicalLine.rows.length; rowIndex++) {
    const row = logicalLine.rows[rowIndex]
    const rowStart = row.startIndex
    const rowEnd = rowStart + row.text.length
    const isTarget =
      bias === 'start'
        ? index < rowEnd || (index === rowEnd && rowIndex === logicalLine.rows.length - 1)
        : index <= rowEnd && (index > rowStart || rowIndex === 0)

    if (!isTarget) {
      continue
    }

    const localIndex = Math.max(0, Math.min(index - rowStart, row.columns.length - 1))
    const column = row.columns[localIndex] ?? localIndex
    return { x: column, y: row.y + 1 }
  }

  return null
}

export function rangeForParsedFileLink(
  logicalLine: WrappedLogicalLine,
  startIndex: number,
  endIndex: number
): TerminalLinkBufferRange | null {
  const start = mapLogicalIndexToBufferPosition(logicalLine, startIndex, 'start')
  const end = mapLogicalIndexToBufferPosition(logicalLine, endIndex, 'end')
  if (!start || !end) {
    return null
  }

  return {
    // Why: xterm's link hit-test uses 1-based inclusive coordinates, while
    // parsed file links use zero-based half-open string indexes.
    start: { x: start.x + 1, y: start.y },
    end: { x: end.x, y: end.y }
  }
}
