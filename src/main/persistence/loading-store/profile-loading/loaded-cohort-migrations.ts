import { randomUUID } from 'node:crypto'
import {
  isTelemetryInstallId,
  parseOnboardingAgentSurfaceCohort,
  type OnboardingAgentSurfaceCohort
} from '../../../../shared/telemetry/telemetry-settings-types'
import type { PersistedState } from '../../../../shared/orca-profiles/persisted-state-types'
import { LoadedCohortSeedMigrations } from './loaded-cohort-seed-migrations'

export class LoadedCohortMigrationOperations extends LoadedCohortSeedMigrations {
  migrateTelemetry(
    state: PersistedState,
    fileExistedOnLoad: boolean,
    assignOnboardingAgentSurfaceCohort?: () => OnboardingAgentSurfaceCohort
  ): PersistedState {
    return this.seedMilestoneInstallCohort(
      this.migrateTelemetryIdentity(state, fileExistedOnLoad, assignOnboardingAgentSurfaceCohort),
      fileExistedOnLoad
    )
  }

  /** Freeze once so upgraded profiles' first post-release interaction is never counted as activation. */
  private seedMilestoneInstallCohort(
    state: PersistedState,
    fileExistedOnLoad: boolean
  ): PersistedState {
    const telemetry = state.settings?.telemetry
    if (!telemetry || telemetry.protectedMilestones?.installCohort !== undefined) {
      return state
    }
    this.runtime.loadNeedsSave = true
    return {
      ...state,
      settings: {
        ...state.settings,
        telemetry: {
          ...telemetry,
          protectedMilestones: {
            ...telemetry.protectedMilestones,
            installCohort: fileExistedOnLoad ? 'existing' : 'fresh'
          }
        }
      }
    }
  }

  private migrateTelemetryIdentity(
    state: PersistedState,
    fileExistedOnLoad: boolean,
    assignOnboardingAgentSurfaceCohort?: () => OnboardingAgentSurfaceCohort
  ): PersistedState {
    const existing = state.settings?.telemetry
    const installId = existing?.installId
    const validId = isTelemetryInstallId(installId)
    const inherited = parseOnboardingAgentSurfaceCohort(existing?.onboardingAgentSurfaceCohort)
    // Partial telemetry blocks still require migration unless all invariants hold.
    if (
      typeof existing?.existedBeforeTelemetryRelease === 'boolean' &&
      validId &&
      existing.onboardingAgentSurfaceCohort === inherited &&
      (existing.optedIn === true || existing.optedIn === false || existing.optedIn === null)
    ) {
      return state
    }
    const resolvedExistedBefore =
      typeof existing?.existedBeforeTelemetryRelease === 'boolean'
        ? existing.existedBeforeTelemetryRelease
        : fileExistedOnLoad
    this.runtime.loadNeedsSave = true
    return {
      ...state,
      settings: {
        ...state.settings,
        telemetry: {
          ...existing,
          existedBeforeTelemetryRelease: resolvedExistedBefore,
          // Preserve explicit true, false and null; only absence uses the cohort default.
          optedIn:
            existing?.optedIn === true || existing?.optedIn === false || existing?.optedIn === null
              ? existing.optedIn
              : resolvedExistedBefore
                ? null
                : true,
          installId: validId ? installId : randomUUID(),
          onboardingAgentSurfaceCohort: validId
            ? inherited
            : fileExistedOnLoad
              ? undefined
              : assignOnboardingAgentSurfaceCohort?.()
        }
      }
    }
  }
}
