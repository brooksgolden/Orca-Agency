import { describe, expect, it } from 'vitest'
import type { TerminalLayoutSnapshot } from '../../../../../shared/workspace-layout/terminal-tab-types'
import { restoreRetainedInlineScrollback } from './terminal-scrollback-ref-hydration'

const emptyLayout: TerminalLayoutSnapshot = {
  root: { type: 'leaf', leafId: 'leaf' },
  activeLeafId: 'leaf',
  expandedLeafId: null
}
const retained: TerminalLayoutSnapshot = {
  ...emptyLayout,
  buffersByLeafId: { leaf: 'saved output' }
}

describe('retained scrollback across remounts', () => {
  it('preserves the sole inline copy when a pane remounts before recapture', () => {
    expect(restoreRetainedInlineScrollback(emptyLayout, retained, undefined, undefined)).toEqual(
      retained
    )
  })

  it('does not restore cleared output or replace newer retained bytes', () => {
    expect(
      restoreRetainedInlineScrollback(emptyLayout, retained, undefined, new Set(['leaf']))
    ).toBe(emptyLayout)
    expect(
      restoreRetainedInlineScrollback(emptyLayout, retained, { leaf: 'new output' }, undefined)
    ).toBe(emptyLayout)
  })
})
