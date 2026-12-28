import { describe, expect, it } from 'vitest'
import type { ChatSidebarRow } from '@/components/sidebar/chat-sidebar-types'
import type { AiVaultSession } from '../../../../../shared/ai-vault/contracts/ai-vault-types'
import type { Worktree } from '../../../../../shared/worktree/types'
import { MAX_RECENT_AGENT_ROWS, selectRecentAgentRows } from './recent-agent-rows'

const WORKTREE = { id: 'wt-1', path: '/repo/wt-1' } as unknown as Worktree
const OTHER_WORKTREE = { id: 'wt-2', path: '/repo/wt-2' } as unknown as Worktree

function makeRow(id: string, overrides: Partial<ChatSidebarRow> = {}): ChatSidebarRow {
  const session = {
    agent: 'codex',
    sessionId: id,
    executionHostId: 'local',
    cwd: '/repo/wt-1',
    filePath: `/sessions/${id}.jsonl`
  } as unknown as AiVaultSession
  return {
    id,
    aliases: [],
    title: `Chat ${id}`,
    manualTitle: null,
    folder: 'wt-1',
    worktree: WORKTREE,
    hostId: 'local',
    tabId: null,
    paneKey: null,
    session,
    timestamp: 100,
    turnStartedAt: 0,
    activityFromState: false,
    promptBackedWorking: false,
    state: 'idle',
    completed: false,
    ownsWorkspaceName: false,
    sessionKey: id,
    agentType: 'codex',
    liveSession: null,
    automated: false,
    ...overrides
  }
}

const options = { worktreeId: 'wt-1', hostId: 'local' as const, hidden: [] as string[] }

describe('selectRecentAgentRows', () => {
  it('keeps only closed chats of this workspace on this host, newest first', () => {
    const rows = [
      makeRow('old', { timestamp: 10 }),
      makeRow('new', { timestamp: 50 }),
      makeRow('elsewhere', { worktree: OTHER_WORKTREE }),
      makeRow('remote', { hostId: 'ssh:box' })
    ]
    expect(selectRecentAgentRows(rows, options).map((row) => row.id)).toEqual(['new', 'old'])
  })

  it('leaves out chats that are open now, automated, or hidden', () => {
    const rows = [
      makeRow('open', { tabId: 'tab-1' }),
      makeRow('automated', { automated: true }),
      makeRow('hidden', { sessionKey: 'hidden-key' }),
      makeRow('visible')
    ]
    const result = selectRecentAgentRows(rows, { ...options, hidden: ['hidden-key'] })
    expect(result.map((row) => row.id)).toEqual(['visible'])
  })

  it('drops chats with no resumable session and caps the list', () => {
    const rows = [
      makeRow('no-session', { session: null }),
      ...Array.from({ length: MAX_RECENT_AGENT_ROWS + 4 }, (_, index) =>
        makeRow(`chat-${index}`, { timestamp: index })
      )
    ]
    const result = selectRecentAgentRows(rows, options)
    expect(result).toHaveLength(MAX_RECENT_AGENT_ROWS)
    expect(result[0].id).toBe(`chat-${MAX_RECENT_AGENT_ROWS + 3}`)
    expect(result.some((row) => row.id === 'no-session')).toBe(false)
  })
})
