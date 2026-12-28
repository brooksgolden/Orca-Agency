import { expect, it, vi } from 'vitest'
import { adoptAgentSessionLaunchVerdict } from '../routing/agent-session-launch-plan'
import { launchStructuredAgentFromNewTab } from './launch-agent-in-new-tab-structured-route'

const beginLaunch = vi.hoisted(() => vi.fn(() => null))
vi.mock('@/lib/agent-session/structured-agent-session-provisional-tab', () => ({
  beginStructuredAgentSessionProvisionalLaunch: beginLaunch
}))

it('keeps a background structured launch from taking selection', () => {
  const plan = adoptAgentSessionLaunchVerdict({
    requestId: 'background-launch',
    route: 'structured-native-chat',
    agent: 'codex',
    worktreeId: 'wt-1',
    prompt: '',
    promptDelivery: 'draft'
  })
  launchStructuredAgentFromNewTab({
    plan,
    worktreeId: 'wt-1',
    activate: false,
    openTerminal: vi.fn()
  })
  expect(beginLaunch).toHaveBeenCalledWith(expect.objectContaining({ activate: false }))
})
