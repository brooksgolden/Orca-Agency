/** Returns a copy of the collapsed Agents-group keys with `groupKey` toggled. */
export function toggleSidebarAgentGroupKey(
  prev: ReadonlySet<string>,
  groupKey: string
): ReadonlySet<string> {
  const next = new Set(prev)
  if (next.has(groupKey)) {
    next.delete(groupKey)
  } else {
    next.add(groupKey)
  }
  return next
}
