import type { WorktreeOccurrencePlan } from './worktree-occurrence-plan'
import type { Worktree } from '../../worktree/types'
import { getWorktreeLineageGroupKey } from '../sections/group-keys'

/**
 * Adds every lineage group that has children to the collapsed set, so each child folds into its
 * parent row. Returns the same set when nothing is added, and never changes the set it was given.
 */
export function foldEveryLineageGroup(
  occurrencePlan: WorktreeOccurrencePlan<Worktree>,
  collapsedGroups: Set<string>
): Set<string> {
  let folded: Set<string> | undefined
  for (const occurrences of occurrencePlan.bySection.values()) {
    for (const occurrence of occurrences) {
      if (occurrence.childCount === 0) {
        continue
      }
      const key = getWorktreeLineageGroupKey(occurrence.row)
      if (!collapsedGroups.has(key)) {
        folded ??= new Set(collapsedGroups)
        folded.add(key)
      }
    }
  }
  return folded ?? collapsedGroups
}
