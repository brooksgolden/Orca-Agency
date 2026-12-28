import type { Store } from '../../../persistence/loading-store/store'
import { resolveGitStatusUpstreamRef } from '../../../git/source-control/upstream/status-upstream-ref'
import { gitExecFileAsync } from '../../../git/command-runner/git-exec-file'
import { abortSignalWithTimeout } from '../../../lib/abort-signal-with-timeout'
import { resolveRegisteredWorktreePath } from '../removal/registered-worktree-roots-cache'
import {
  getLocalGitOptionsForRepo,
  getLocalRepoForRegisteredWorktree
} from '../local-worktree-runtime-options'
import { setWorktreeGitStatusRefWatch } from '../creation/worktree-base-directory-watcher'
import type { GitStatusRefBindingRequest } from './worktree-git-status-ref-watch'
import { requireReachableGitRoute } from '../../../providers/execution-host-provider-dispatch'
import { getConnectionExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { assertWslUncPathRunning } from '../../../wsl/filesystem/wsl-unc-access-gate'
import { isFolderRepo } from '../../../../shared/repository/repo-kind'
import { isRegisteredSshFolderStatus } from '../../registered-ssh-folder-status'

export type GitStatusUpstreamRefWatchRequest = GitStatusRefBindingRequest

const UPSTREAM_REF_RESOLUTION_TIMEOUT_MS = 15_000

export function applyGitStatusUpstreamRefWatchRequest(
  store: Store,
  args: GitStatusRefBindingRequest
): Promise<void> {
  return setWorktreeGitStatusRefWatch(args, async (bindingSignal) => {
    if (!args.branch || !args.upstreamName) {
      return undefined
    }
    const signal = abortSignalWithTimeout(bindingSignal, UPSTREAM_REF_RESOLUTION_TIMEOUT_MS)
    // Agency: a registered SSH folder project never polls Git (folder workspaces without Git).
    if (
      args.connectionId &&
      isRegisteredSshFolderStatus(store, args.worktreePath, args.connectionId)
    ) {
      return undefined
    }
    // Stable: SSH git is served by the remote host; this process throws for ssh/runtime routes.
    requireReachableGitRoute(getConnectionExecutionHostId(args.connectionId))
    // Sent after each accepted status: its Git would boot a stopped WSL distro (E9).
    await assertWslUncPathRunning(args.worktreePath)

    const worktreePath = await resolveRegisteredWorktreePath(args.worktreePath, store)
    const repo = getLocalRepoForRegisteredWorktree(store, args.worktreePath, worktreePath)
    // Folder projects can contain Git metadata without opting into source-control polling.
    if (repo && isFolderRepo(repo)) {
      return undefined
    }
    const gitOptions = getLocalGitOptionsForRepo(store, repo)
    await assertWslUncPathRunning(worktreePath, gitOptions.wslDistro)
    return resolveGitStatusUpstreamRef(
      (gitArgs, cwd, requestSignal) =>
        gitExecFileAsync(gitArgs, {
          cwd,
          signal: requestSignal,
          timeout: UPSTREAM_REF_RESOLUTION_TIMEOUT_MS,
          ...(gitOptions.wslDistro ? { wslDistro: gitOptions.wslDistro } : {})
        }),
      worktreePath,
      args.branch,
      args.upstreamName,
      signal
    )
  })
}
