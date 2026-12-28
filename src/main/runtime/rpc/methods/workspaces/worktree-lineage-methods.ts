import { readCallerStoreInstallationId } from '../../../hosts/platform-probe/host-descriptor'
import { getCanonicalUserDataPath } from '../../../../persistence/loading-store/user-data-path'
import { notShared, defineMethod } from '../../core'
import { WorktreeResolveCallerParent } from '../../../../../shared/rpc-contract/workspaces/worktree-params'

export const WORKTREE_LINEAGE_METHODS = [
  defineMethod({
    name: 'worktree.lineageList',
    ...notShared('workspace'),
    params: null,
    handler: async (_params, { runtime }) => ({
      lineage: await runtime.listWorktreeLineage(),
      workspaceLineage: await runtime.listWorkspaceLineage(),
      // Older desktops ignore it, so these children stay standalone there.
      crossStoreLineage: runtime.listCrossStoreLineage(),
      // Paired clients name this store by it when linking a child on another machine.
      installationId: await runtime.readStoreInstallationId()
    })
  }),
  defineMethod({
    name: 'worktree.resolveCallerParent',
    ...notShared('workspace'),
    params: WorktreeResolveCallerParent,
    handler: async (params, { runtime }) =>
      await runtime.resolveCallerParentForAnotherStore(
        params,
        await readCallerStoreInstallationId(runtime.getRuntimeId(), getCanonicalUserDataPath())
      )
  })
]
