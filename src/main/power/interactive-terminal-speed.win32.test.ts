import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type * as WindowsPower from '@orca/windows-power'
import { readWindowsProcessCreationTime } from '../windows/windows-process-table'

// Reads the real addon's HighQoS flag on a child this test spawns; skipped off Windows.
const describeOnWindows = process.platform === 'win32' ? describe : describe.skip
const requireFromHere = createRequire(__filename)

describeOnWindows('interactive terminal speed against the real addon', () => {
  let power: typeof WindowsPower
  let child: ReturnType<typeof spawn> | null = null

  beforeAll(() => {
    power = requireFromHere('@orca/windows-power')
    child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
      stdio: 'ignore',
      windowsHide: true
    })
  })

  afterAll(() => {
    child?.kill()
  })

  it('sets and restores HighQoS only for the matching creation time', () => {
    const pid = child?.pid
    expect(pid).toBeGreaterThan(0)
    const created = readWindowsProcessCreationTime(pid ?? 0)
    expect(created).not.toBeNull()
    const creationTimeMs = created ?? 0

    expect(power.setProcessFullSpeed(pid ?? 0, creationTimeMs, true)).toBe(true)
    expect(power.isProcessFullSpeed(pid ?? 0)).toBe(true)

    // A recycled pid carries a different creation time, so the setting must not change.
    expect(power.setProcessFullSpeed(pid ?? 0, creationTimeMs + 1000, false)).toBe(false)
    expect(power.isProcessFullSpeed(pid ?? 0)).toBe(true)

    expect(power.setProcessFullSpeed(pid ?? 0, creationTimeMs, false)).toBe(true)
    expect(power.isProcessFullSpeed(pid ?? 0)).toBe(false)
  })
})
