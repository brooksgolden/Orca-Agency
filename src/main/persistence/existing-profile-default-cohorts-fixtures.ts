import { expect, vi } from 'vitest'
import { existsSync } from 'node:fs'
import * as versionedExport from './profile-state/legacy-json/profile-state-versioned-export'
import { updateAgentHookSettingsFromProfileState } from './profile-state/offline-access/profile-state-offline-settings'
import { profileStateDatabaseFile } from '../../shared/orca-profiles/profile-state-storage-paths'
import { dataFile, readPersistedState, testState } from './persistence-test-harness'

export const legacyProfile = (settings: Record<string, unknown>) => ({
  schemaVersion: 1,
  repos: [],
  worktreeMeta: {},
  settings,
  ui: {},
  githubCache: { pr: {}, issue: {} },
  workspaceSession: {}
})

export const telemetryOnlyProfile = {
  settings: {
    telemetry: { optedIn: true, existedBeforeTelemetryRelease: false, installId: 'install-1' }
  }
}
export const excludedNewProfileAudience = {
  version: 1,
  membership: 'excluded',
  basis: 'new-profile'
}
export const noCardNotices = {
  worktreeCardsIntroNoticeSeen: true,
  worktreeCardsUpdateNoticeSeen: true
}
export const noFreshProfileNotices = {
  ...noCardNotices,
  statusBarCompactChangeNoticeDismissed: true,
  usagePercentageDisplayChangeNoticeDismissed: true
}
export const offlineLocation = () => ({
  dataFile: dataFile(),
  databaseFile: profileStateDatabaseFile(testState.dir),
  profileId: 'persistence-test'
})

export const offlineFreshProfiles = [
  ['an absent profile', undefined],
  ['telemetry-only JSON', telemetryOnlyProfile]
] as const

export function interruptOfflineHooksAfterPublishing(): void {
  const exportFailure = new Error('interrupted before writing the recovery export')
  const writeExport = vi
    .spyOn(versionedExport, 'writeVersionedProfileStateExport')
    .mockImplementationOnce(() => {
      throw exportFailure
    })
  try {
    const location = offlineLocation()
    expect(() => updateAgentHookSettingsFromProfileState(location, false)).toThrow(exportFailure)
    expect(existsSync(location.databaseFile)).toBe(true)
    const published = readPersistedState()
    expect(published.chatUiLaunchTipAudience).toEqual(excludedNewProfileAudience)
    expect(published.settings.agentStatusHooksEnabled).not.toBe(false)
  } finally {
    writeExport.mockRestore()
  }
}
