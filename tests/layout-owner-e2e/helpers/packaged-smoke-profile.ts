import { mkdirSync, mkdtempSync } from 'node:fs'
import path from 'node:path'
import type { TestInfo } from '@stablyai/playwright-test'

/** Keep Windows SQLite backup and migration paths within native path limits. */
export function packagedSmokeProfile(testInfo: TestInfo): string {
  const root = process.env.ORCA_SMOKE_PROFILE_ROOT
  if (!root) {
    return testInfo.outputPath('profile')
  }
  mkdirSync(root, { recursive: true })
  return mkdtempSync(path.join(root, 'p-'))
}
