import {
  claudeAccountUsagePreparation,
  claudeHostLaunchEnv,
  claudeHostLaunchPreparation
} from './claude-account-usage-preparation'
import { claudeSystemDefaultRunsAnotherAccount } from './claude-profile-routed-home'
import { claudeProfileSelectionHomes } from './claude-profile-selection-homes'
import * as profileLifecycle from './claude-profile-launch-preparation'
import { getClaudeAgentViewService } from '../../../claude/agent-view/agent-view-service'
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'

import { dirname } from 'node:path'
import { isAgentStatusHooksEnabledForAgent } from '../../../../shared/agent-hook-listener/configuration/agent-status-hooks-setting'
import {
  CLAUDE_PROFILE_POINTER_ENV,
  CLAUDE_PROFILE_SETUP_FAILED_MESSAGE,
  CLAUDE_USER_CONFIG_DIR_ENV
} from '../../../../shared/agent-accounts/claude/claude-profile-routing'

import { probeRecentClaudeCliVersion } from '../../../claude/cli-capabilities/claude-hook-event-versions'
import { writeFileAtomically } from '../../../filesystem/atomic-file-publication'
import { resolveClaudeCommand } from '../../../codex-cli/command'
import {
  describeClaudeProfile,
  type ClaudeProfileDescriptor,
  readUserClaudeConfigDir,
  readUserClaudeConfigDirAsSet
} from '../claude-profile-paths'
import type { ClaudeProfileSetupReport } from '../setup/claude-profile-setup'
import { runClaudeProfileSetupInWorker } from '../setup/claude-profile-setup-worker'
import type { ClaudeEnvPatch } from '../../runtime-auth/environment'
import type { ClaudeRuntimeAuthPreparation } from '../../runtime-auth/runtime-auth-types'
import type { ClaudeAccountSelectionTarget } from '../../selection/runtime-selection'
import { wslClaudeProfilePointer } from '../wsl/claude-profile-wsl-paths'
import { listClaudeProfileHomes } from '../claude-profile-homes'

import { ClaudeProfileRouterBase } from './claude-profile-router-base'

export type { ClaudeProfileRouterSettings } from './claude-profile-router-types'

/** Mirror the settings selection to a pointer file for Claude in existing terminals. */
export class ClaudeProfileRouter extends ClaudeProfileRouterBase {
  protected writePointer(): boolean {
    if (this.args.getSettings().claudeManagedAccounts.length === 0) {
      rmSync(this.pointerPath, { force: true })
      return false
    }
    const home = this.routedProfile()?.home ?? ''
    // Avoid rewriting the pointer on every launch.
    if (!existsSync(this.pointerPath) || readFileSync(this.pointerPath, 'utf8') !== home) {
      mkdirSync(dirname(this.pointerPath), { recursive: true, mode: 0o700 })
      writeFileAtomically(this.pointerPath, home, { mode: 0o600 })
    }
    return true
  }

  protected setUpInBackground(profile: ClaudeProfileDescriptor): void {
    this.setUp(profile).catch((error: unknown) => {
      console.warn('[claude-profile] Account setup failed:', error)
    })
  }

  /** Initial setup must succeed; later refreshes may time out without blocking launch. */
  async prepareLaunch(): Promise<ClaudeRuntimeAuthPreparation> {
    const selected = this.selectedProfile()
    // Only fallback routing needs the shell env; account setup waits for it separately.
    if (!selected || !this.accountLogin(selected.accountId)) {
      await this.envReady
    }
    // Login changes since publication can change the route.
    this.writePointer()
    const profile = this.routedProfile()
    if (!profile) {
      return this.preparation()
    }
    await profileLifecycle.prepareClaudeProfileForLaunch(
      profile,
      (value) => this.setUp(value),
      this.args.refreshWaitMs
    )
    return this.preparation()
  }

  async prepareSystemDefaultHome(): Promise<string> {
    await this.envReady
    return this.systemDefaultHome()
  }

  /** Prepare an observed receiving route without mutating selection or adopting a System-default alias. */
  async prepareReceivingAccount(accountId: string): Promise<string> {
    const profile = this.describe(accountId)
    await profileLifecycle.prepareClaudeProfileForLaunch(
      profile,
      (value) => this.setUp(value),
      this.args.refreshWaitMs
    )
    return profile.home
  }

  accountHome(accountId: string): string {
    return this.describe(accountId).home
  }

  async prepareAccount(accountId: string): Promise<string> {
    const profile = this.describe(accountId)
    const report = await this.setUp(profile).catch(() => null)
    if (report?.outcome !== 'prepared') {
      throw new Error(CLAUDE_PROFILE_SETUP_FAILED_MESSAGE)
    }
    return profile.home
  }

  /** Wait for setup before deleting so it cannot recreate the folder or race junction unlinking. */
  removeAccount(accountId: string): Promise<void> {
    return this.removalLock.remove(this.args.dataRoot, accountId, this.setups, this.homesCache)
  }

  /** A legacy snapshot records copy-based account switching. */
  copiedLoginIntoSystemDefault(): boolean {
    return (
      !this.homesCache.copiedLoginMarkerKnownAbsent &&
      existsSync(this.homesCache.copiedLoginMarkerPath())
    )
  }

  /** Non-blocking marker check for usage polling; caches definitive absence on this host. */
  copiedLoginIntoSystemDefaultAsync(): Promise<boolean> {
    return this.homesCache.copiedLoginIntoSystemDefaultAsync()
  }

  userConfigDir(): string | undefined {
    return readUserClaudeConfigDir(this.env)
  }

  protected describe(accountId: string): ClaudeProfileDescriptor {
    return describeClaudeProfile(this.args.dataRoot, accountId, {
      executionHostId: 'local',
      runtime: 'host'
    })
  }

  /** Reuse in-flight setup per account. */
  protected setUp(profile: ClaudeProfileDescriptor): Promise<ClaudeProfileSetupReport> {
    const running = this.setups.get(profile.accountId)
    if (running) {
      return running
    }
    const run = this.runSetup(profile).finally(() => this.setups.delete(profile.accountId))
    this.setups.set(profile.accountId, run)
    return run
  }

  protected async runSetup(profile: ClaudeProfileDescriptor): Promise<ClaudeProfileSetupReport> {
    await this.removalLock.wait(profile.accountId)?.catch(() => {})
    await this.envReady
    const hooks = isAgentStatusHooksEnabledForAgent(this.args.getSettings(), 'claude')
    const claudeVersion = hooks ? await probeRecentClaudeCliVersion(resolveClaudeCommand()) : null
    try {
      const report = await (this.args.runSetup ?? runClaudeProfileSetupInWorker)({
        dataRoot: this.args.dataRoot,
        profile,
        userHome: this.userHome,
        userConfigDir: this.userConfigDir(),
        hooks,
        claudeVersion: claudeVersion ?? undefined
      })
      if (report.outcome === 'prepared') {
        await getClaudeAgentViewService(this.args.dataRoot).prepareProfile(profile.home)
      }
      if (report.outcome === 'refused' || report.warnings.length > 0) {
        console.warn('[claude-profile] Account setup was incomplete:', report)
      }
      return report
    } finally {
      this.homesCache.invalidateAccountHomes()
    }
  }

  launchEnv(): ClaudeEnvPatch {
    return claudeHostLaunchEnv(this.pointerPath, this.routedHome())
  }

  /** A broken account selection must not prevent opening a terminal. */
  terminalEnv(target?: ClaudeAccountSelectionTarget): ClaudeEnvPatch {
    // Pass the pointer without waiting on the guest.
    if (target?.runtime === 'wsl') {
      return { [CLAUDE_PROFILE_POINTER_ENV]: `~/${wslClaudeProfilePointer(this.args.dataRoot)}` }
    }
    // Save the user's value so the shell function can restore it on System default.
    const userConfigDir = readUserClaudeConfigDirAsSet(this.env)
    const base: ClaudeEnvPatch = {
      [CLAUDE_PROFILE_POINTER_ENV]: this.pointerPath,
      ...(userConfigDir ? { [CLAUDE_USER_CONFIG_DIR_ENV]: userConfigDir } : {})
    }
    // Defer routing until the shell env resolves; the shell function will read the updated pointer.
    if (!this.envResolved) {
      return base
    }
    try {
      this.writePointer()
      // Refresh without delaying terminal creation.
      const profile = this.routedProfile()
      if (profile) {
        this.setUpInBackground(profile)
      }
      return { ...base, ...this.launchEnv() }
    } catch {
      return base
    }
  }

  preparation(): ClaudeRuntimeAuthPreparation {
    return claudeHostLaunchPreparation(this, this.routedProfile())
  }

  /** Compare pre-routing terminals against the selection; null means no account is selected. */
  systemDefaultRunsAnotherAccount(): boolean | null {
    return claudeSystemDefaultRunsAnotherAccount(this)
  }

  routesToAccount(): boolean {
    return this.routedProfile() !== null
  }

  /** Read usage from the same login the account would launch with. */
  accountUsagePreparation(accountId: string): ClaudeRuntimeAuthPreparation {
    return claudeAccountUsagePreparation(this, accountId)
  }

  async accountSelectionHomes(launchEnv: NodeJS.ProcessEnv = process.env): Promise<string[]> {
    return claudeProfileSelectionHomes(this, this.args.getSettings(), this.envReady, launchEnv)
  }

  /** Every account folder on this host, selected or not. */
  accountHomes(): string[] {
    return listClaudeProfileHomes(this.args.dataRoot)
  }

  /** Async listing of every account folder on this host, cached by claude-profiles dir stat. */
  accountHomesAsync(options?: { strictErrors?: boolean }): Promise<string[]> {
    return this.homesCache.accountHomesAsync(options)
  }
}
