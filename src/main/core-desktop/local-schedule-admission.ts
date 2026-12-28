import { powerMonitor } from 'electron'
import { freemem, totalmem } from 'node:os'

const GIB = 1024 ** 3

export function localScheduleFreeMemoryFloor(
  totalBytes: number,
  platform: NodeJS.Platform
): number {
  if (platform !== 'win32' && platform !== 'linux') {
    // macOS raw free pages undercount reclaimable memory.
    return 0
  }
  const cap = platform === 'win32' ? 6 * GIB : 4 * GIB
  return Math.min(cap, Math.max(2 * GIB, Math.floor(totalBytes / 4)))
}

export function localScheduleAdmission(runtime: { hasMobileTerminalSubscribers(): boolean }) {
  const idle = () =>
    powerMonitor.getSystemIdleTime() >= 600 && !runtime.hasMobileTerminalSubscribers()
  return {
    localScheduleReady: () =>
      idle() && freemem() >= localScheduleFreeMemoryFloor(totalmem(), process.platform),
    localSchedulePrecheckMayContinue: idle
  }
}
