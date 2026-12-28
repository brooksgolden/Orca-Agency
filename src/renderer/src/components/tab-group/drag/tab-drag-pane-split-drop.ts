import type { TabGroup } from '../../../../../shared/workspace-layout/tab-groups/tab-types'
import { canDropTabIntoPaneBody, type TabDragItemData } from './tab-drag-data'

export function canDropTabForPaneColumnSplit(args: {
  activeDrag: TabDragItemData | null
  groupsByWorktree: Record<string, TabGroup[]>
  targetGroupId: string
  worktreeId: string
}): boolean {
  if (!args.activeDrag || args.activeDrag.groupId !== args.targetGroupId) {
    return false
  }
  return canDropTabIntoPaneBody({
    activeDrag: args.activeDrag,
    groupsByWorktree: args.groupsByWorktree,
    overGroupId: args.targetGroupId,
    worktreeId: args.worktreeId
  })
}
