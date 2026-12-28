import { afterEach, describe, expect, it, vi } from 'vitest'
import type * as DaemonCleanupProbes from './daemon-cleanup-probes'

const mocks = vi.hoisted(() => {
  const state: {
    identityPid: number
    connectError: Error | null
    request: ReturnType<typeof vi.fn>
    killStaleDaemon: ReturnType<typeof vi.fn>
  } = {
    identityPid: 4288,
    connectError: null,
    request: vi.fn(async () => ({ sessions: [] })),
    killStaleDaemon: vi.fn(async () => ({ killed: true, liveOwnerSurvived: false }))
  }
  return state
})

vi.mock('../endpoint/publication/daemon-endpoint-probe', () => ({
  probeSocketConnect: vi.fn(async () => 'connected'),
  endpointIsProvenDead: () => false
}))
vi.mock('./daemon-cleanup-probes', async (importOriginal) => ({
  ...(await importOriginal<typeof DaemonCleanupProbes>()),
  readPidRecord: vi.fn(async () => null)
}))
vi.mock('./daemon-stale-kill', () => ({ killStaleDaemon: mocks.killStaleDaemon }))
vi.mock('../transport/client/daemon-client', () => ({
  DaemonClient: class {
    async ensureConnected(): Promise<void> {
      if (mocks.connectError) {
        throw mocks.connectError
      }
    }
    getDaemonIdentity() {
      return { pid: mocks.identityPid, startedAtMs: 1, launchNonce: 'n' }
    }
    isConnected(): boolean {
      return true
    }
    request = mocks.request
    disconnect(): void {}
  }
}))

import { cleanupDaemonForProtocol } from './daemon-protocol-cleanup'
import * as daemonPaths from './daemon-spawner'

afterEach(() => {
  mocks.identityPid = 4288
  mocks.connectError = null
  vi.clearAllMocks()
})

describe('cleanupDaemonForProtocol with an expected owner', () => {
  it.each([null, '012345abcdef'])(
    'routes cleanup to the explicit generation %s after verifying its owner',
    async (generation) => {
      const socket = vi.spyOn(daemonPaths, 'getDaemonSocketPath')
      const token = vi.spyOn(daemonPaths, 'getDaemonTokenPath')
      const pid = vi.spyOn(daemonPaths, 'getDaemonPidPath')
      await cleanupDaemonForProtocol('/runtime', 1, 4288, { generation })
      expect(socket).toHaveBeenCalledWith('/runtime', 1, generation)
      expect(token).toHaveBeenCalledWith('/runtime', 1, generation)
      expect(pid).toHaveBeenCalledWith('/runtime', 1, generation)
      expect(mocks.request).toHaveBeenCalledWith('shutdown', { killSessions: true })
      expect(mocks.killStaleDaemon).not.toHaveBeenCalled()
    }
  )

  it('requires an owner before targeting a generation', async () => {
    await expect(
      cleanupDaemonForProtocol('/runtime', 1, undefined, { generation: '012345abcdef' })
    ).rejects.toThrow('requires an expected owner')
    expect(mocks.request).not.toHaveBeenCalled()
    expect(mocks.killStaleDaemon).not.toHaveBeenCalled()
  })

  it('rejects a malformed generation before endpoint access', async () => {
    await expect(
      cleanupDaemonForProtocol('/runtime', 1, 4288, { generation: '../other' })
    ).rejects.toThrow('Invalid daemon endpoint generation')
    expect(mocks.request).not.toHaveBeenCalled()
    expect(mocks.killStaleDaemon).not.toHaveBeenCalled()
  })

  it.each([undefined, null, '012345abcdef'])(
    'never shuts down a different endpoint owner for generation %s',
    async (generation) => {
      mocks.identityPid = 9000
      await expect(cleanupDaemonForProtocol('/runtime', 1, 4288, { generation })).rejects.toThrow(
        'owned by a different daemon'
      )
      expect(mocks.request).not.toHaveBeenCalledWith('shutdown', expect.anything())
      expect(mocks.killStaleDaemon).not.toHaveBeenCalled()
    }
  )

  it('never falls back to a pid kill when the owner cannot be verified', async () => {
    mocks.connectError = new Error('connect failed')
    await expect(cleanupDaemonForProtocol('/runtime', 1, 4288)).rejects.toThrow(
      'could not be verified'
    )
    expect(mocks.killStaleDaemon).not.toHaveBeenCalled()
  })

  it('keeps the untargeted pid-kill fallback for unreachable daemons', async () => {
    mocks.connectError = new Error('connect failed')
    await expect(cleanupDaemonForProtocol('/runtime', 1)).resolves.toMatchObject({ cleaned: true })
    expect(mocks.killStaleDaemon).toHaveBeenCalledOnce()
  })
})
