import { describe, expect, it } from 'vitest'
import { chatSession, chatState } from './chat-sidebar-test-fixtures'
import { chatSessionKey } from './chat-sidebar-types'
import {
  chatSessionMap,
  chatSessionSnapshot,
  chatSnapshotSessions,
  retainChatSnapshotActivity
} from './chat-sidebar-session-snapshot'
import { chatSidebarPreferencePatch } from './chat-sidebar-identity'
import { buildChatSidebarRows } from './chat-sidebar-rows'

describe('sidebar recorder activity convergence', () => {
  it('converges across repeated stale scans and no-scan recorder passes', () => {
    const scanned = chatSession('research', {
      title: 'New scan title',
      updatedAt: new Date(2_000).toISOString(),
      modifiedAt: new Date(2_000).toISOString(),
      filePath: '/h/sessions/2026/11/06/research.jsonl'
    })
    const key = chatSessionKey('local', 'codex', scanned.sessionId)
    const snapshot = chatSessionSnapshot({
      ...scanned,
      title: 'Old stored title',
      updatedAt: new Date(20_000).toISOString(),
      modifiedAt: new Date(20_000).toISOString(),
      lastHumanTurnAt: new Date(19_000).toISOString()
    })
    const state = chatState()
    state.settings!.chatSidebar = {
      sessions: { [key]: { worktreeId: 'unused', snapshot } }
    }
    for (let pass = 0; pass < 8; pass++) {
      const remembered = chatSnapshotSessions(state.settings!.chatSidebar.sessions, new Set())
      const merged = chatSessionMap([scanned], new Set(remembered)).get(key)!
      expect(merged).toMatchObject({
        title: 'New scan title',
        updatedAt: snapshot.updatedAt,
        lastHumanTurnAt: snapshot.lastHumanTurnAt
      })
      // The recording pass may already have built its rows before the newer write arrived.
      const staleRows = buildChatSidebarRows(chatState(), [scanned], 30_000)
      const patch = chatSidebarPreferencePatch(staleRows, state.settings!.chatSidebar, 30_000)
      state.settings!.chatSidebar = { ...state.settings!.chatSidebar, ...patch }
      expect(state.settings!.chatSidebar.sessions![key].snapshot!.updatedAt).toBe(
        snapshot.updatedAt
      )
    }
  })

  it('does not transfer clocks between hosts or different transcript files', () => {
    const snapshot = chatSessionSnapshot(chatSession('same'))
    const later = { ...snapshot, updatedAt: new Date(20_000).toISOString() }
    expect(retainChatSnapshotActivity(snapshot, { ...later, filePath: '/different' })).toBe(
      snapshot
    )
    expect(retainChatSnapshotActivity(snapshot, { ...later, executionHostId: 'ssh:other' })).toBe(
      snapshot
    )
    expect(retainChatSnapshotActivity(snapshot, { ...later, sessionId: 'other' })).toBe(snapshot)
  })
})
