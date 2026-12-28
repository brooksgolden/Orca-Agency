// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest'
import { FLOATING_TERMINAL_WORKTREE_ID } from '../../../../shared/workspace/identity/floating-workspace-id'
import { findTabGroupStripUnderPointer } from '../tab-group/tab-group-strip-hit'

it('finds blank floating titlebar strip space inside its outer drag button', () => {
  const titlebarButton = document.createElement('button')
  const strip = document.createElement('div')
  const blank = document.createElement('div')
  strip.dataset.tabGroupStripId = 'group'
  strip.dataset.worktreeId = FLOATING_TERMINAL_WORKTREE_ID
  strip.getBoundingClientRect = () => new DOMRect(0, 0, 400, 36)
  titlebarButton.appendChild(strip)
  strip.appendChild(blank)
  document.body.appendChild(titlebarButton)
  const hit = vi.spyOn(document, 'elementFromPoint').mockReturnValue(blank)
  try {
    expect(
      findTabGroupStripUnderPointer(FLOATING_TERMINAL_WORKTREE_ID, { x: 250, y: 16 })
    ).toMatchObject({ groupId: 'group', blocked: false })
  } finally {
    hit.mockRestore()
    titlebarButton.remove()
  }
})
