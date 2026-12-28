import { parseWslUncPath } from '../../../../shared/file-access/wsl-paths'
import { getDefaultWslDistro } from '../../../wsl/discovery/distro-catalog'
import { LazyWslCodexAccountHistoryLaunches } from '../../../codex/history/shared-store/lazy-wsl-codex-account-history'
import { isCodexHistorySharedAcrossAccounts } from './codex-history-sharing'
import type { CodexAccountSelectionTarget } from '../../../../shared/agent-accounts/codex/codex-selection-lane'
import { CodexRuntimeHomeSync } from '../runtime-home-service-sync'

export abstract class CodexRuntimeHomeWslHistory extends CodexRuntimeHomeSync {
  private readonly wslAccountHistory = new LazyWslCodexAccountHistoryLaunches()

  // Inside the distro its ~/.codex is the store; host and guest stores stay separate.
  /** The launched WSL account home's pass is awaited, ahead of the distro's other homes. */
  protected prepareWslAccountHistory(
    target: CodexAccountSelectionTarget,
    runtimeHomePath: string | null
  ): Promise<void> {
    if (process.platform !== 'win32' || !runtimeHomePath) {
      return Promise.resolve()
    }
    const distro =
      target.wslDistro?.trim() || parseWslUncPath(runtimeHomePath)?.distro || getDefaultWslDistro()
    const storeHome = distro
      ? this.getWslSystemCodexHomePath({ runtime: 'wsl', wslDistro: distro })
      : null
    if (!distro || !storeHome) {
      return Promise.resolve()
    }
    const linuxPathOf = (home: string): string => parseWslUncPath(home)?.linuxPath ?? home
    const launched = linuxPathOf(runtimeHomePath)
    const run = (accountHome: string, forLaunch: boolean): Promise<void> =>
      this.wslAccountHistory.run(
        {
          distro,
          accountHome,
          storeHome: linuxPathOf(storeHome),
          shared: isCodexHistorySharedAcrossAccounts(this.store.getSettings())
        },
        { forLaunch }
      )
    const accountHomes = this.store
      .getSettings()
      .codexManagedAccounts.flatMap(
        (account) => this.getWslLaunchCodexHomePath(account, distro) ?? []
      )
      .map(linuxPathOf)
    // The launched home first: the launch waits for it, never for its siblings' migrations.
    const launch = accountHomes.includes(launched) ? run(launched, true) : Promise.resolve()
    for (const home of accountHomes.filter((candidate) => candidate !== launched)) {
      void run(home, false)
    }
    return launch
  }
}
