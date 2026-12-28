import { PaneReparentFrameTracker } from '@/lib/pane-manager/pane-layout/pane-reparent-frame-tracker'

type PreviewBoxFitTerminal = { rows: number; buffer: { active: { cursorY: number } } }

/** `width` clips tall buffers so the cursor row stays readable; `both` because a claim clamped at the 8-row floor overflows a grid card. */
export type PreviewBoxFitAxis = 'width' | 'both'

/** Observe both the preview box and its parent so either layout change refits and reclaims the grid. */
export function observePreviewBoxResize(
  container: HTMLElement,
  scheduleFit: () => void,
  scheduleGridClaim: () => void
): ResizeObserver | null {
  const observer =
    typeof ResizeObserver === 'undefined'
      ? null
      : new ResizeObserver(() => {
          scheduleFit()
          scheduleGridClaim()
        })
  if (container.parentElement) {
    observer?.observe(container.parentElement)
  }
  observer?.observe(container)
  return observer
}

// Frames to keep re-measuring while the layout stays unusable, so a preview
// whose first fit ran detached still converges without any external trigger.
const UNMEASURABLE_RETRY_FRAMES = 40

/** Replays at real PTY dimensions to avoid ANSI rewrap corruption. Transform-scales an oversized frame down (never up; that blurs) anchored at the end holding the CURSOR row, since a fresh shell prompts at the top. */
export function createPreviewBoxFit(args: {
  container: HTMLElement
  getTerminal: () => PreviewBoxFitTerminal | null
  fitAxis?: PreviewBoxFitAxis
}): { fit: () => void; schedule: () => void; dispose: () => void } {
  const fitAxis = args.fitAxis ?? 'width'
  let disposed = false
  const frames = new PaneReparentFrameTracker(() => disposed)
  let scheduled = false
  let retriesLeft = UNMEASURABLE_RETRY_FRAMES

  const fit = (): void => {
    if (disposed) {
      return
    }
    const terminal = args.getTerminal()
    const screen = args.container.querySelector<HTMLElement>('.xterm-screen')
    const box = args.container.parentElement
    if (!screen || !box || !terminal) {
      return
    }
    // Why bail without writing: a detached or not-yet-laid-out node measures 0,
    // and the old divide-by-max(1, 0) silently produced scale 1 — wiping a
    // correct transform and anchoring off a zero cell height. Keeping the last
    // good fit is what survives a dnd reorder, which moves DOM nodes and fires
    // the ResizeObserver at size 0.
    if (
      screen.offsetWidth <= 0 ||
      screen.offsetHeight <= 0 ||
      box.clientWidth <= 0 ||
      box.clientHeight <= 0 ||
      terminal.rows <= 0
    ) {
      if (retriesLeft > 0) {
        retriesLeft--
        schedule()
      }
      return
    }
    retriesLeft = UNMEASURABLE_RETRY_FRAMES

    const scaleX = box.clientWidth / screen.offsetWidth
    const scaleY = box.clientHeight / screen.offsetHeight
    const scale = fitAxis === 'both' ? Math.min(1, scaleX, scaleY) : Math.min(1, scaleX)
    args.container.style.transform = scale < 1 ? `scale(${scale})` : ''
    const cellHeight = screen.offsetHeight / terminal.rows
    const cursorBottom = (terminal.buffer.active.cursorY + 1) * cellHeight * scale
    const anchorTop = cursorBottom <= box.clientHeight
    box.style.alignItems = anchorTop ? 'flex-start' : 'flex-end'
    args.container.style.transformOrigin = anchorTop ? 'top left' : 'bottom left'
  }

  // Re-fit after every parsed write (cursor may move ends); rAF coalesces.
  const schedule = (): void => {
    if (disposed || scheduled) {
      return
    }
    scheduled = true
    frames.request(() => {
      scheduled = false
      fit()
    })
  }

  return {
    fit,
    schedule,
    dispose: (): void => {
      if (disposed) {
        return
      }
      disposed = true
      frames.cancelPending()
    }
  }
}
