import type { TerminalPreviewConnectResult } from '../../../../../../shared/terminal/replay/terminal-preview'
import type { createPreviewGridClaim } from './preview-grid-claim'

type PreviewSnapshot = NonNullable<TerminalPreviewConnectResult['snapshot']>

// One re-ask; the same answer twice means the PTY really is at that grid.
const STALE_GRID_SNAPSHOT_RETRIES = 1

/**
 * Checks each snapshot against the grid main granted. A fresh PTY's emulator can still be seeding
 * when the resync reconnects, so a fallback source answers with the parked pane's geometry and
 * nothing would ever ask again. A headless snapshot IS the PTY grid, as is a mismatch that survives
 * the re-ask: adopt either one so the scale-to-fit fallback measures reality.
 */
export function createPreviewSnapshotGridCheck(
  container: HTMLElement,
  gridClaim: Pick<
    ReturnType<typeof createPreviewGridClaim>,
    'getApplied' | 'noteAppliedFromSnapshot' | 'reset'
  >
): { needsFreshGrid: (snapshot: PreviewSnapshot) => boolean; reset: () => void } {
  let retries = 0
  return {
    needsFreshGrid: (snapshot) => {
      container.dataset.snapshotGrid = `${snapshot.cols ?? '?'}x${snapshot.rows ?? '?'}`
      container.dataset.snapshotSource = snapshot.source ?? 'unknown'
      const granted = gridClaim.getApplied()
      if (!granted || (snapshot.cols === granted.cols && snapshot.rows === granted.rows)) {
        retries = 0
        return false
      }
      if (snapshot.source !== 'headless' && retries < STALE_GRID_SNAPSHOT_RETRIES) {
        retries += 1
        return true
      }
      retries = 0
      if (snapshot.cols !== undefined && snapshot.rows !== undefined) {
        gridClaim.noteAppliedFromSnapshot(snapshot.cols, snapshot.rows)
      }
      return false
    },
    reset: () => {
      retries = 0
      gridClaim.reset()
    }
  }
}
