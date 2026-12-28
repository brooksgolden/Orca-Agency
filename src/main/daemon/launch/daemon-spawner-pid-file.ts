import { randomUUID } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import type { DaemonPidFile } from './daemon-spawner'

export function serializeDaemonPidFile(pidFile: DaemonPidFile): string {
  return JSON.stringify(pidFile)
}

export function publishDaemonPidFile(pidPath: string, pidFile: DaemonPidFile): void {
  writeFileSync(pidPath, serializeDaemonPidFile(pidFile), { mode: 0o600, flag: 'wx' })
}

/** Avoid released age-only sweeper patterns: a claim may hold the sole copy of a live owner's record. */
export function getDaemonArtifactHoldClaimPath(filePath: string): string {
  return `${filePath}.hold-${process.pid}-${randomUUID()}`
}
