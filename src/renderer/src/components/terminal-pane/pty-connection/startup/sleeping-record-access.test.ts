// Sleeping-record lookup for a pane whose record still carries a numbered legacy pane key: an
// unambiguous conversation resumes from its oldest alias and older aliases are consumed, while
// differing conversations in the same tab never guess one.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SleepingAgentSessionRecord } from '../../../../../../shared/agent-session/lifecycle/agent-session-resume'
import type { ConnectPanePtySession } from '../connect-pane-pty-session'
import { installSleepingRecordAccess } from './sleeping-record-access'

const store = vi.hoisted(() => ({
  state: {
    sleepingAgentSessionsByPaneKey: {} as Record<string, unknown>,
    clearSleepingAgentSession: vi.fn()
  }
}))

vi.mock('@/store/index', () => ({
  useAppStore: { getState: () => store.state }
}))

const TAB_ID = 'tab-1'
const WORKTREE_ID = 'repo1::C:/tmp/wt-1'
const STABLE_KEY = `${TAB_ID}:22222222-2222-4222-8222-222222222222`

function legacyRecord(
  paneKey: string,
  sessionId: string,
  capturedAt: number
): SleepingAgentSessionRecord {
  return {
    paneKey,
    tabId: TAB_ID,
    worktreeId: WORKTREE_ID,
    agent: 'codex',
    providerSession: { key: 'session_id', id: sessionId },
    prompt: 'finish the task',
    state: 'working',
    capturedAt,
    updatedAt: capturedAt
  }
}

function makeSession(): ConnectPanePtySession {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the sleeping-record lookup reads only the pane key, tab, worktree and pane id set here.
  const session = {
    cacheKey: STABLE_KEY,
    pane: { id: 1 },
    deps: { tabId: TAB_ID, worktreeId: WORKTREE_ID }
  } as unknown as ConnectPanePtySession
  installSleepingRecordAccess(session)
  return session
}

describe('sleeping record lookup for a numbered legacy pane key', () => {
  beforeEach(() => {
    store.state.sleepingAgentSessionsByPaneKey = {}
    store.state.clearSleepingAgentSession = vi.fn((paneKey: string) => {
      delete store.state.sleepingAgentSessionsByPaneKey[paneKey]
    })
  })

  it('resumes an unambiguous legacy record from its oldest alias and clears every alias', () => {
    const older = legacyRecord('tab-1:2', 'codex-session-1', 1)
    const newer = legacyRecord('tab-1:3', 'codex-session-1', 2)
    store.state.sleepingAgentSessionsByPaneKey = { 'tab-1:2': older, 'tab-1:3': newer }
    const session = makeSession()

    const entry = session.getSleepingRecordForPane(store.state as never)
    expect(entry).toEqual({ paneKey: 'tab-1:2', record: older })

    session.clearSleepingRecordProviderDuplicates(store.state as never, entry!)
    expect(store.state.clearSleepingAgentSession).toHaveBeenCalledWith('tab-1:2')
    expect(store.state.sleepingAgentSessionsByPaneKey['tab-1:2']).toBeUndefined()
  })

  // Why: upstream keeps an alias captured after the consumed record; it is a later sleep of the
  // conversation, not a stale duplicate (see sleeping-record-access.performance.test.ts). A second
  // resume of the same conversation is still refused by the provider writer lock.
  it('keeps a newer alias of a consumed conversation', () => {
    const older = legacyRecord('tab-1:2', 'codex-session-1', 1)
    const newer = legacyRecord('tab-1:3', 'codex-session-1', 2)
    store.state.sleepingAgentSessionsByPaneKey = { 'tab-1:2': older, 'tab-1:3': newer }
    const session = makeSession()

    const entry = session.getSleepingRecordForPane(store.state as never)
    session.clearSleepingRecordProviderDuplicates(store.state as never, entry!)
    expect(store.state.clearSleepingAgentSession).not.toHaveBeenCalledWith('tab-1:3')
    expect(store.state.sleepingAgentSessionsByPaneKey['tab-1:3']).toBe(newer)
  })

  it('does not choose a legacy record when same-tab provider sessions differ', () => {
    store.state.sleepingAgentSessionsByPaneKey = {
      'tab-1:2': legacyRecord('tab-1:2', 'codex-session-1', 1),
      'tab-1:3': legacyRecord('tab-1:3', 'codex-session-2', 2)
    }
    const session = makeSession()

    expect(session.getSleepingRecordForPane(store.state as never)).toBeNull()
    expect(store.state.clearSleepingAgentSession).not.toHaveBeenCalled()
  })
})
