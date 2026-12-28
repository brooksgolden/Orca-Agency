import type { createOrcadProfileStateStartup } from '../orcad/profile-state/orcad-profile-state-startup'
import { worktreeRemovalLifetime } from '../workspaces/removal/worktree-removal-lifetime'

/** Sweeps leftover worktree directories after startup without blocking activation. */
export function sweepLeftoverWorktreeDirectoriesInBackground(
  profileStore: Awaited<ReturnType<typeof createOrcadProfileStateStartup>>['store']
): void {
  void import('../workspaces/removal/worktree-trash')
    .then(async ({ collectWorktreeTrashSweepRoots, sweepStaleWorktreeTrash }) =>
      sweepStaleWorktreeTrash(
        await collectWorktreeTrashSweepRoots(profileStore.getRepos(), profileStore.getSettings(), {
          signal: worktreeRemovalLifetime.signal
        }),
        { signal: worktreeRemovalLifetime.signal }
      )
    )
    .catch((error) => {
      console.warn('[worktrees] Failed to sweep leftover worktree directories:', error)
    })
}
