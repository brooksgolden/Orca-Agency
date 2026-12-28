import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  getRegisteredPtyPid,
  registerPty,
  subscribePtyRegistrations,
  unregisterPty,
  type PtyRegistration
} from './pty-registry'

const ids: string[] = []
const entry = (ptyId: string, pid: number | null = 4242): PtyRegistration => {
  ids.push(ptyId)
  return { ptyId, worktreeId: null, sessionId: null, paneKey: null, pid }
}

afterEach(() => {
  for (const id of ids.splice(0)) {
    unregisterPty(id)
  }
  vi.restoreAllMocks()
})

describe('subscribePtyRegistrations', () => {
  it('calls each listener after every registration until it unsubscribes', () => {
    const seen: string[] = []
    const unsubscribe = subscribePtyRegistrations((registration) => seen.push(registration.ptyId))
    registerPty(entry('subscribe-a'))
    expect(seen).toEqual(['subscribe-a'])
    unsubscribe()
    registerPty(entry('subscribe-b'))
    expect(seen).toEqual(['subscribe-a'])
  })

  it('keeps registering when a listener throws', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const later = vi.fn()
    const unsubscribeThrowing = subscribePtyRegistrations(() => {
      throw new Error('listener failed')
    })
    const unsubscribeLater = subscribePtyRegistrations(later)
    registerPty(entry('subscribe-throws'))
    expect(getRegisteredPtyPid('subscribe-throws')).toBe(4242)
    expect(later).toHaveBeenCalledTimes(1)
    unsubscribeThrowing()
    unsubscribeLater()
  })
})
