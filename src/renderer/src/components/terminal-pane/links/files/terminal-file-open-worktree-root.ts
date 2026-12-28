import { useAppStore } from '@/store/index'
import { activateAndRevealWorktree } from '@/lib/workspace/activation/worktree-activation'
import { resolveKnownWorktreeRootPathLink } from './terminal-worktree-path-link'
import type { getTerminalFileContext } from '../../host-files/terminal-file-path-mapping'

/** Activates the worktree a terminal link points at when the link is that worktree's root. Returns true when it handled the click. */
export async function openKnownWorktreeRootLink(
  mappedFilePath: string,
  fileContext: ReturnType<typeof getTerminalFileContext>,
  isCurrentRequest: () => boolean,
  refuseExplicitNonEditorRoute: () => boolean
): Promise<boolean> {
  const worktreeRootLink = resolveKnownWorktreeRootPathLink(
    mappedFilePath,
    useAppStore.getState(),
    fileContext
  )
  if (!worktreeRootLink) {
    return false
  }
  if (refuseExplicitNonEditorRoute()) {
    return true
  }
  // Switch root workspace for SSH/runtime paths without local auth/stat; coalesce provider and fallback clicks.
  await Promise.resolve()
  if (!isCurrentRequest()) {
    return true
  }
  activateAndRevealWorktree(worktreeRootLink.id, {
    executionHostId: worktreeRootLink.executionHostId
  })
  return true
}
