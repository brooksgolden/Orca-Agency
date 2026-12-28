import { describe, expect, it } from 'vitest'
import { toRuntimeExecutionHostId } from '../../../shared/execution-host/execution-host'
import { wslMoveCutoverFixture } from '../__fixtures__/wsl-mover/wsl-move-cutover-fixture'
import { createUncToLinuxPathRewriter } from './manifest-scope/wsl-move-path-rewriter'
import { wslMoveRewriteScope } from './desktop-state/wsl-move-rewrite-scope'
import { rewriteWslMoveUiRouting } from './desktop-state/wsl-move-ui-routing-rewrite'

const scope = wslMoveRewriteScope({
  cutover: wslMoveCutoverFixture('move-1', 'destination-committed', {}, { repoIds: ['repo-a'] }),
  rewritePath: createUncToLinuxPathRewriter('Ubuntu'),
  destinationHostId: toRuntimeExecutionHostId('wsl:Ubuntu'),
  recordSeededHostWorkspaceIds: () => {}
})
const emptyUi = { lastActiveWorktreeId: null, collapsedGroups: [] }

describe('WSL move Session Grid routing', () => {
  it('rewrites only the filter for a moved workspace', () => {
    const moved = 'repo-a::\\\\wsl.localhost\\Ubuntu\\home\\dev\\app'
    expect(rewriteWslMoveUiRouting({ ...emptyUi, sessionsGridFilter: moved }, scope)).toEqual({
      sessionsGridFilter: 'repo-a::/home/dev/app'
    })
    const untouched = 'repo-b::\\\\wsl.localhost\\Ubuntu\\home\\dev\\app'
    expect(rewriteWslMoveUiRouting({ ...emptyUi, sessionsGridFilter: untouched }, scope)).toEqual(
      {}
    )
  })

  it('keeps the all-workspaces filter global', () => {
    expect(rewriteWslMoveUiRouting({ ...emptyUi, sessionsGridFilter: 'all' }, scope)).toEqual({})
  })
})
