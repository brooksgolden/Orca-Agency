import { beforeEach, describe, expect, it, vi } from 'vitest'
import { hasPtySerializer } from '../../snapshots/pty-buffer-serializer'
import { deepPaneSessionStub } from '../test-fixtures/deep-pane-session-stub'
import { bindRegisterPaneSerializer } from './pane-serializer-register'
import type { ConnectPanePtySession } from '../connect-pane-pty-session'

beforeEach(() => {
  // Why: the serializer registry attaches its IPC request listeners on first registration; the preload bridge is not part of this unit.
  vi.stubGlobal('window', {
    api: { pty: deepPaneSessionStub({}) }
  })
})

function createRegisterSession(disposed: boolean) {
  const onDataDispose = vi.fn()
  const titleDispose = vi.fn()
  const session = deepPaneSessionStub({
    disposed,
    pane: deepPaneSessionStub({
      terminal: deepPaneSessionStub({ onTitleChange: () => ({ dispose: titleDispose }) })
    }),
    onDataDisposable: { dispose: onDataDispose }
  })
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the registration path reads only the members the stub supplies.
  bindRegisterPaneSerializer(session as unknown as ConnectPanePtySession)
  return { session, onDataDispose, titleDispose }
}

describe('pane serializer registration on early disposal', () => {
  it('does not register a serializer for a pane disposed before its spawn resolved', () => {
    // Why: a StrictMode mount disposed before its spawn resolves must not shadow the live xterm's serializer owner.
    const { session } = createRegisterSession(true)

    session.registerPaneSerializerFor('pty-early-disposed')

    expect(hasPtySerializer('pty-early-disposed')).toBe(false)
  })

  it('unregisters the serializer and calls the original data subscription dispose when the pane is torn down', () => {
    const { session, onDataDispose, titleDispose } = createRegisterSession(false)

    session.registerPaneSerializerFor('pty-torn-down')
    expect(hasPtySerializer('pty-torn-down')).toBe(true)

    session.onDataDisposable.dispose()

    expect(hasPtySerializer('pty-torn-down')).toBe(false)
    expect(titleDispose).toHaveBeenCalledTimes(1)
    expect(onDataDispose).toHaveBeenCalledTimes(1)
  })
})
