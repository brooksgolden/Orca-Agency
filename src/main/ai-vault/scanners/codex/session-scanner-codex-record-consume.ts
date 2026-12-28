import {
  cloneSessionAccumulator,
  createAccumulator,
  sessionIdFromFileName,
  updateTimeline
} from '../../parsing/session-scanner-accumulator'
import {
  consumeCodexCompletedMessage,
  consumeCodexLegacyEventMessage,
  consumeCodexResponseMessage
} from './session-scanner-codex-message-records'
import type {
  CodexUsageSnapshot,
  FileWithMtime,
  SessionAccumulator
} from '../../session-scanner-types'
import type { TranscriptMessageSink } from '../../transcripts/session-transcript-consumers'
import {
  addCodexUsage,
  normalizeCodexUsage,
  subtractCodexUsage
} from '../../parsing/session-scanner-token-values'
import { asRecord, extractGitBranch, extractModel } from '../../parsing/session-record-fields'
import { extractString } from '../../../../shared/text/trimmed-string'
import { parseJsonObject } from '../../parsing/session-json-object'
import { extractCodexSessionMetadataTitle } from './session-scanner-codex-session-meta'
import {
  readCodexNonUserOrigin,
  type CodexNonUserOrigin
} from './session-scanner-codex-non-user-origin'

export type CodexSessionParseState = {
  accumulator: SessionAccumulator
  previousTotals: CodexUsageSnapshot | null
  // Non-user origin excludes worker and internal transcripts stored alongside user sessions.
  nonUserOrigin: CodexNonUserOrigin | null
  sawSessionMeta: boolean
  historyMode: string | null
  // Metadata titles outrank raw prompts; the name index wins at finalization.
  titleSource: 'meta' | 'user' | null
}
export function createCodexParseState(
  file: FileWithMtime,
  messages?: TranscriptMessageSink
): CodexSessionParseState {
  return {
    accumulator: createAccumulator({
      agent: 'codex',
      file,
      sessionId: sessionIdFromFileName(file.path),
      messages
    }),
    previousTotals: null,
    nonUserOrigin: null,
    sawSessionMeta: false,
    historyMode: null,
    titleSource: null
  }
}
export function cloneCodexParseState(state: CodexSessionParseState): CodexSessionParseState {
  return {
    // previousTotals snapshots are replaced, never mutated, so sharing is safe.
    ...state,
    accumulator: cloneSessionAccumulator(state.accumulator)
  }
}
export function consumeCodexRecordLine(state: CodexSessionParseState, line: string): void {
  if (state.nonUserOrigin) {
    return
  }
  const record = parseJsonObject(line)
  if (!record) {
    return
  }
  const { accumulator } = state
  const payload = asRecord(record.payload)
  // Reopening an idle Codex thread writes settings, not a new conversation turn.
  if (record.type !== 'event_msg' || payload?.type !== 'thread_settings_applied') {
    updateTimeline(accumulator, extractString(record.timestamp))
  }

  // Codex keeps the first session_meta canonical; a fork copies its parent's in after it, and
  // such a later one is ignored below like any other record type this parser does not read.
  if (record.type === 'session_meta' && payload && !state.sawSessionMeta) {
    state.nonUserOrigin = readCodexNonUserOrigin(payload)
    if (state.nonUserOrigin) {
      return
    }
    state.sawSessionMeta = true
    state.historyMode = extractString(payload.history_mode)
    const sessionId = extractString(payload.id)
    if (sessionId) {
      accumulator.sessionId = sessionId
    }
    const metadataTitle = extractCodexSessionMetadataTitle(payload)
    if (metadataTitle) {
      accumulator.title = metadataTitle
      state.titleSource = 'meta'
    }
    accumulator.cwd = extractString(payload.cwd) ?? accumulator.cwd
    accumulator.branch = extractGitBranch(payload.git) ?? accumulator.branch
    return
  }

  if (record.type === 'turn_context' && payload) {
    accumulator.cwd = extractString(payload.cwd) ?? accumulator.cwd
    const model = extractModel(payload)
    if (model) {
      accumulator.model = model
    }
    return
  }

  if (!payload) {
    return
  }

  if (record.type === 'response_item') {
    if (state.historyMode === 'paginated') {
      return
    }
    if (consumeCodexResponseMessage(accumulator, payload, record.timestamp)) {
      state.titleSource = 'user'
    }
    return
  }

  if (record.type !== 'event_msg') {
    return
  }

  if (state.historyMode === 'paginated' && payload.type === 'item_completed') {
    if (consumeCodexCompletedMessage(accumulator, payload, record.timestamp)) {
      state.titleSource = 'user'
    }
    return
  }

  if (payload.type === 'user_message' || payload.type === 'agent_message') {
    if (consumeCodexLegacyEventMessage(accumulator, payload, record.timestamp)) {
      state.titleSource = 'user'
    }
    return
  }

  if (payload.type !== 'token_count') {
    return
  }

  const info = asRecord(payload.info)
  if (!info) {
    return
  }
  const totalUsage = normalizeCodexUsage(info.total_token_usage)
  const lastUsage = normalizeCodexUsage(info.last_token_usage)
  let delta: CodexUsageSnapshot | null = null
  if (totalUsage) {
    delta = subtractCodexUsage(totalUsage, state.previousTotals)
    state.previousTotals = totalUsage
  } else if (lastUsage) {
    delta = lastUsage
    state.previousTotals = state.previousTotals
      ? addCodexUsage(state.previousTotals, lastUsage)
      : lastUsage
  }
  if (delta) {
    accumulator.totalTokens += delta.totalTokens
  }
  const model = extractModel(payload)
  if (model) {
    accumulator.model = model
  }
}
