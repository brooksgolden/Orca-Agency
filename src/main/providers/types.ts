// Aggregate provider contract surface. The three per-domain contracts live in
// their own files; this barrel keeps every historical `providers/types` import
// path working.

// ─── PTY Provider ───────────────────────────────────────────────────

export type {
  IPtyProvider,
  PtyProviderBufferSnapshot,
  PtySpawnOptions
} from './pty/provider-contract'
export type { PtyBackgroundStreamEvent, PtyDataEvent, PtyTransientFact } from './pty/events'
export type { PtyProcessInfo } from './pty/process-info'
export type { PtySpawnResult } from './pty/spawn-result'

// ─── Filesystem Provider ────────────────────────────────────────────

export type {
  FileRangeReadResult,
  FileReadLimits,
  FileReadResult,
  FileStat,
  FileUploadSession,
  IFilesystemProvider,
  TerminalArtifactAccessOptions
} from './filesystem/provider-contract'

// ─── Git Provider ───────────────────────────────────────────────────

export type { GitProviderStatusOptions } from './git/status-options'
export type { IGitProvider } from './git/provider-contract'
