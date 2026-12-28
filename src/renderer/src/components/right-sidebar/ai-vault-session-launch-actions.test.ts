import { beforeEach, expect, it, vi } from 'vitest'
import type { AiVaultSession } from '../../../../shared/ai-vault/contracts/ai-vault-types'
import { launchAiVaultSessionInTerminal } from './ai-vault-session-terminal-launch'

const mocks = vi.hoisted(() => ({
  getState: vi.fn(),
  resolveTarget: vi.fn(),
  launch: vi.fn(),
  activate: vi.fn(),
  toastError: vi.fn()
}))
vi.mock('@/store', () => ({ useAppStore: { getState: mocks.getState } }))
vi.mock('@/lib/agent-session/resume/history/launch-ai-vault-session', () => ({
  launchAiVaultSessionInNewTab: mocks.launch
}))
vi.mock('./ai-vault/session-actions/ai-vault-session-launch-target', () => ({
  resolveAiVaultSessionLaunchTarget: mocks.resolveTarget,
  aiVaultResumeUnsupportedMessage: vi.fn()
}))
vi.mock('./ai-vault/session-actions/ai-vault-session-resume-in-chat-launch', () => ({
  activateAiVaultResumeWorkspace: mocks.activate
}))
vi.mock('sonner', () => ({ toast: { error: mocks.toastError, success: vi.fn() } }))

beforeEach(() => vi.resetAllMocks())

it('resolves a destination created after the resume callback was prepared', async () => {
  const earlier = { activeWorktreeId: 'original' }
  mocks.getState.mockReturnValue(earlier)
  const redirect = () =>
    launchAiVaultSessionInTerminal({
      session: {
        agent: 'claude',
        filePath: '/p.jsonl',
        executionHostId: 'local'
      } as AiVaultSession,
      activeWorktreeId: 'original',
      targetWorktreeId: 'folder-created',
      prepareStartup: async () => ({ command: 'claude --resume provider-1', cwd: '/repo' })
    })
  const latest = { activeWorktreeId: 'original', folderWorkspaces: [{ id: 'created' }] }
  mocks.getState.mockReturnValue(latest)
  mocks.resolveTarget.mockReturnValue({ status: 'ready', worktreeId: 'folder-created' })
  mocks.launch.mockReturnValue({ tabId: 'tab-resumed' })
  redirect()
  await vi.waitFor(() =>
    expect(mocks.launch).toHaveBeenCalledWith(
      expect.objectContaining({ worktreeId: 'folder-created' })
    )
  )
  expect(mocks.resolveTarget).toHaveBeenCalledWith(
    expect.objectContaining({ targetWorktreeId: 'folder-created', targetState: latest })
  )
  expect(mocks.toastError).not.toHaveBeenCalled()
})
