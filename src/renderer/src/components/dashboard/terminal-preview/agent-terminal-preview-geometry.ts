// Preview snapshots bound history; pane scrollback would only cost memory.
export const PREVIEW_SCROLLBACK_BUFFER_ROWS = 1000
export const FALLBACK_COLS = 80
export const FALLBACK_ROWS = 24

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}
