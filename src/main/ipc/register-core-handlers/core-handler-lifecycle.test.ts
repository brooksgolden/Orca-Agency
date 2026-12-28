import { expect, it, vi } from 'vitest'
import { closeNotificationDismissalsBeforeRelaunch } from './core-handler-lifecycle'

it('bounds a stalled notification dismissal close during relaunch', async () => {
  const closeNotificationDismissals = vi.fn(() => new Promise<void>(() => {}))
  const runtime = { closeNotificationDismissals }
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.useFakeTimers()
  try {
    const finished = closeNotificationDismissalsBeforeRelaunch(runtime)
    await vi.advanceTimersByTimeAsync(2_001)
    await finished
    expect(closeNotificationDismissals).toHaveBeenCalledOnce()
    expect(warning).toHaveBeenCalledWith(
      expect.stringContaining('before dismissal recovery state finished saving')
    )
  } finally {
    vi.useRealTimers()
    warning.mockRestore()
  }
})
