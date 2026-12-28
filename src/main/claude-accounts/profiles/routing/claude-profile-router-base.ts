import * as profileLifecycle from './claude-profile-launch-preparation'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { claudeProfileMissing } from './claude-profile-launch-errors'
import type { ClaudeManagedAccount } from '../../../../shared/agent-accounts/managed-account-types'
import { type ClaudeProfileDescriptor, resolveClaudeDefaultHome } from '../claude-profile-paths'
import type { ClaudeProfileSetupReport } from '../setup/claude-profile-setup'
import type { runClaudeProfileSetupInWorker } from '../setup/claude-profile-setup-worker'
import {
  findClaudeAccount,
  getSelectedClaudeAccountIdForTarget
} from '../../selection/runtime-selection'
import { ClaudeProfileHomesCache, isDirectory } from '../claude-profile-homes'
import {
  claudeStateFile,
  claudeStateFileAsync,
  readClaudeFolderLogin,
  readClaudeFolderLoginAsync,
  isSameClaudeLogin,
  type ClaudeFolderLogin
} from '../../sign-in/claude-account-folder'
import { resolveLoginShellEnvironment } from '../../../startup/shell-environment/login-shell-environment'
import type { ClaudeProfileRouterSettings } from './claude-profile-router-types'

export abstract class ClaudeProfileRouterBase {
  readonly pointerPath: string
  protected readonly setups = new Map<string, Promise<ClaudeProfileSetupReport>>()
  protected readonly removalLock = profileLifecycle.createAccountRemovalLock()
  protected readonly homesCache: ClaudeProfileHomesCache
  protected env: NodeJS.ProcessEnv
  protected readonly envReady: Promise<unknown>
  protected envResolved: boolean
  constructor(
    protected readonly args: {
      getSettings: () => ClaudeProfileRouterSettings
      dataRoot: string
      userHome?: string
      env?: NodeJS.ProcessEnv
      runSetup?: typeof runClaudeProfileSetupInWorker
      refreshWaitMs?: number
    }
  ) {
    this.homesCache = new ClaudeProfileHomesCache(args.dataRoot)
    this.pointerPath = join(args.dataRoot, 'claude-profiles', 'selected-host')
    this.env = args.env ?? process.env
    // Dock launches lack CLAUDE_CONFIG_DIR exported by shell startup files.
    this.envResolved = Boolean(args.env)
    this.envReady = args.env
      ? Promise.resolve()
      : resolveLoginShellEnvironment().then((env) => {
          this.env = env
          this.envResolved = true
          // Recompute routing using the resolved System default.
          try {
            this.writePointer()
          } catch (error) {
            console.warn('[claude-profile] Could not update the Claude account pointer:', error)
          }
        })
  }

  get userHome(): string {
    return this.args.userHome ?? homedir()
  }

  selectedProfile(): ClaudeProfileDescriptor | null {
    const id = getSelectedClaudeAccountIdForTarget(this.args.getSettings(), { runtime: 'host' })
    return id ? this.describe(id) : null
  }

  protected routedProfile(): ClaudeProfileDescriptor | null {
    const profile = this.selectedProfile()
    return profile && !this.coveredBySystemDefault(profile.accountId) ? profile : null
  }

  accountLogin(accountId: string): ClaudeFolderLogin | null {
    return readClaudeFolderLogin(claudeStateFile(this.accountHome(accountId), this.userHome))
  }

  systemDefaultLogin(maxAgeMs = 0): ClaudeFolderLogin | null {
    return readClaudeFolderLogin(claudeStateFile(this.userConfigDir(), this.userHome), maxAgeMs)
  }

  async systemDefaultLoginAsync(): Promise<ClaudeFolderLogin | null> {
    const stateFile = await claudeStateFileAsync(this.userConfigDir(), this.userHome)
    return readClaudeFolderLoginAsync(stateFile)
  }

  /** Reuse a matching System default login until a legacy account signs in separately. */
  coveredBySystemDefault(accountId: string): boolean {
    if (this.accountLogin(accountId)) {
      return false
    }
    const saved = this.savedAccount(accountId)
    const systemDefault = this.systemDefaultLogin()
    return Boolean(saved && systemDefault && isSameClaudeLogin(saved, systemDefault))
  }

  savedAccount(accountId: string): ClaudeManagedAccount | undefined {
    return findClaudeAccount(this.args.getSettings(), accountId)
  }

  systemDefaultHome(): string {
    return resolveClaudeDefaultHome(this.userHome, this.userConfigDir())
  }

  /** Never fall back from a missing folder: that would run the wrong account. `identity` names
   *  the selected route before its folder exists; launches and reads still check availability. */
  routedHome(availability: 'checked' | 'identity' = 'checked'): string | null {
    const home = this.routedProfile()?.home ?? null
    if (availability === 'checked' && home !== null && !isDirectory(home)) {
      throw claudeProfileMissing()
    }
    return home
  }

  /** Publish the pointer before starting background setup. */
  publish(): void {
    if (!this.writePointer()) {
      return
    }
    // Create missing or covered folders without a login so they can sign in separately.
    const profile = this.selectedProfile()
    if (profile) {
      this.setUpInBackground(profile)
    }
  }

  protected abstract writePointer(): boolean
  protected abstract setUpInBackground(profile: ClaudeProfileDescriptor): void
  protected abstract describe(accountId: string): ClaudeProfileDescriptor
  abstract accountHome(accountId: string): string
  abstract userConfigDir(): string | undefined
}
