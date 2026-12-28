import { describe, expect, it } from 'vitest'
import type { SleepingAgentSessionRecord } from '../agent-session-resume'
import { findLegacyNumericSleepingRecord } from './sleeping-record-legacy-pane-key'

function record(paneKey: string, id: string, capturedAt: number): SleepingAgentSessionRecord {
  return {
    paneKey,
    tabId: 'tab',
    worktreeId: 'workspace',
    agent: 'claude',
    providerSession: { key: 'session_id', id },
    prompt: '',
    state: 'done',
    capturedAt,
    updatedAt: capturedAt
  }
}

describe('cold restore of a numbered sleeping pane', () => {
  const inWorkspace = (candidate: SleepingAgentSessionRecord) =>
    candidate.worktreeId === 'workspace'

  it('uses the oldest alias only when every eligible record identifies the same session', () => {
    const older = record('tab:2', 'conversation', 1)
    const newer = record('tab:3', 'conversation', 2)
    expect(
      findLegacyNumericSleepingRecord(
        { 'tab:2': older, 'tab:3': newer },
        { tabId: 'tab', numericPaneId: '1' },
        inWorkspace
      )
    ).toEqual({
      paneKey: 'tab:2',
      record: older,
      aliases: ['tab:2', 'tab:3']
    })
  })

  it('refuses a non-exact restoration when the same tab has different provider sessions', () => {
    const first = record('tab:2', 'first-conversation', 1)
    const second = record('tab:3', 'second-conversation', 2)
    const records = { 'tab:2': first, 'tab:3': second }
    expect(
      findLegacyNumericSleepingRecord(records, { tabId: 'tab', numericPaneId: '1' }, inWorkspace)
    ).toBeNull()
    expect(
      findLegacyNumericSleepingRecord(records, { tabId: 'tab', numericPaneId: '3' }, inWorkspace)
        ?.record
    ).toBe(second)
  })
})
