import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'

const { load, fetchNudge, fetchNewerReleaseTagsWithReadiness } = vi.hoisted(() => ({
  load: vi.fn(() => {
    throw new Error('ARM64 must never load the upstream updater')
  }),
  fetchNudge: vi.fn(),
  fetchNewerReleaseTagsWithReadiness: vi.fn()
}))
vi.mock('electron', () => ({
  app: Object.assign(new EventEmitter(), { isPackaged: true, getVersion: () => '1.4.1074' }),
  powerMonitor: new EventEmitter(),
  autoUpdater: new EventEmitter(),
  session: { fromPartition: vi.fn() }
}))
vi.mock('./updater/electron-updater-loader', () => ({ loadElectronAutoUpdater: load }))
vi.mock('./updater/windows-arm64-update-policy', () => ({
  hasCompatibleDesktopUpdateFeed: () => false
}))
vi.mock('./updater/nudges/nudge-campaign', async (original) => ({
  ...(await original<object>()),
  fetchNudge
}))
vi.mock('./updater/releases/updater-prerelease-feed', async (original) => ({
  ...(await original<object>()),
  fetchNewerReleaseTagsWithReadiness
}))
vi.mock('./updater/updater-lifecycle-diagnostics', () => ({ recordUpdaterLifecycle: vi.fn() }))

import { UpdaterSetup } from './updater/lifecycle/updater-setup'

describe('reviewed manual desktop updates', () => {
  it('keeps checks, downloads and installs quiet without accessing an incompatible feed', () => {
    const updater = new UpdaterSetup()
    updater.setupAutoUpdater(null)
    updater.checkForUpdates()
    updater.checkForUpdatesFromMenu()
    updater.downloadUpdate()
    expect(updater.quitAndInstall('manual')).toEqual({
      accepted: false,
      reason: 'unsupported-install'
    })
    expect(updater.getUpdateStatus()).toEqual({ state: 'idle' })
    expect(load).not.toHaveBeenCalled()
    expect(fetchNudge).not.toHaveBeenCalled()
    expect(fetchNewerReleaseTagsWithReadiness).not.toHaveBeenCalled()
  })
})
