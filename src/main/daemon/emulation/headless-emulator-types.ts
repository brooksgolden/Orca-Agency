import type { ITerminalOptions } from '@xterm/headless'

/** windowsPty: ConPTY repaints its own grid after a resize, so growing rows must not pull scrollback. */
export type HeadlessEmulatorOptions = Pick<ITerminalOptions, 'windowsPty'> & {
  cols: number
  rows: number
  scrollback?: number
  /** Only opted-in live writes may reply; daemon Session must never supply this sink. */
  onQueryReply?: (reply: string) => void
  pathFlavor?: 'posix' | 'win32'
  remotePosixFileUriAuthority?: boolean
  wslDistro?: string
  uncHost?: string | null
}

export type HeadlessEmulatorWriteOptions = {
  /** Opt in only for live chunks; seed, hydration and snapshot writes must never reply. */
  forwardQueryReplies?: boolean
  /** Pre-computed partial escape tail for this chunk; reused only when `before` matches current state. */
  preScannedEscapeTail?: { before: string; after: string }
  /** Pre-extracted OSC title from live ingestion; reused only when the chunk has no OSC 7 and ends cleanly. */
  preScannedOscTitle?: { title: string | null; cleanTail: boolean }
}
