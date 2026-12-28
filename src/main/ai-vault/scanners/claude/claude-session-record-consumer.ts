import { CLAUDE_SDK_CLI_ENTRYPOINT } from '../../../../shared/agent-launch/startup/claude-chat-entrypoint'
import { isKnownHarnessInjectedUserTurnText } from '../../../../shared/agent-session/journal/harness-injected-user-turns'
import { normalizePromptField } from '../../../../shared/agent-status/contracts/agent-status-field-normalization'
import {
  timestampIso,
  updateLatestLocation,
  updateTimeline
} from '../../parsing/session-scanner-accumulator'
import { addSessionContent } from '../../parsing/session-scanner-messages'
import { claudeHarnessTurnTitle } from './claude-harness-turn-title'
import { asRecord } from '../../parsing/session-record-fields'
import { claudeResponseUsageDelta } from './claude-response-usage'
import {
  extractMessageText,
  normalizeTitleText
} from '../../parsing/session-scanner-text-normalization'
import { extractString } from '../../../../shared/text/trimmed-string'
import { readJsonObjectMembers } from '../../parsing/session-json-object'
import {
  CLAUDE_SYNTHETIC_METADATA_FIELDS,
  CLAUDE_SYNTHETIC_MODEL,
  CLAUDE_SYNTHETIC_PRESENCE_FIELDS,
  claudeMessageWithoutSyntheticText
} from '../../../../shared/agent-hook-listener/providers/claude/transcripts/claude-synthetic-message'
import {
  CLAUDE_BACKGROUND_RESUME_RESULT,
  isClaudeHumanUserContent
} from './claude-session-human-content'
import { CLAUDE_RECORD_FIELDS } from './claude-session-parse-state-helpers'
export { cloneClaudeSessionParseState } from './claude-session-parse-state-helpers'
import type { ClaudeSessionParseState } from './session-scanner-primary-parsers'

export function consumeClaudeSessionLine(state: ClaudeSessionParseState, line: string): void {
  const members = readJsonObjectMembers(line, CLAUDE_RECORD_FIELDS)
  if (!members) {
    return
  }
  const record: Record<string, unknown> = {}
  try {
    for (const [key, raw] of members) {
      if (key !== 'message' && !CLAUDE_SYNTHETIC_METADATA_FIELDS.has(key)) {
        record[key] = JSON.parse(raw)
      }
    }
    const message = members.get('message')
    // Other record types, such as api-request-blob, carry whole API requests here.
    if (message !== undefined && (record.type === 'user' || record.type === 'assistant')) {
      record.message = JSON.parse(message)
    }
    // Only `<synthetic>` assistant rows need error/command flags; avoid parsing large payloads on ordinary rows.
    if (record.type === 'assistant' && asRecord(record.message)?.model === CLAUDE_SYNTHETIC_MODEL) {
      for (const key of CLAUDE_SYNTHETIC_METADATA_FIELDS) {
        const raw = members.get(key)
        if (raw !== undefined) {
          record[key] = CLAUDE_SYNTHETIC_PRESENCE_FIELDS.has(key)
            ? raw !== 'null'
              ? true
              : null
            : raw.length > 256
              ? true
              : JSON.parse(raw)
        }
      }
    }
  } catch {
    return
  }
  consumeClaudeSessionRecord(state, record)
}

export function consumeClaudeSessionRecord(
  state: ClaudeSessionParseState,
  record: Record<string, unknown>
): void {
  const { accumulator } = state

  if (record.entrypoint === CLAUDE_SDK_CLI_ENTRYPOINT) {
    state.sawSdkCli = true
  } else if (typeof record.entrypoint === 'string' && record.entrypoint.trim()) {
    state.sawOtherEntrypoint = true
  }

  if (typeof record.sessionId === 'string' && record.sessionId.trim()) {
    accumulator.sessionId = record.sessionId.trim()
  }
  updateTimeline(accumulator, extractString(record.timestamp))
  updateLatestLocation(accumulator, record)

  if (record.type === 'system' && record.subtype === 'local_command') {
    const command = asRecord(record.commandRun)
    const content = extractString(record.content)
    if (command?.command === 'resume') {
      const match = command.args === '' && content?.match(CLAUDE_BACKGROUND_RESUME_RESULT)
      state.resumedSessionIdPrefix = match && match[1] ? match[1] : null
    }
  }

  if (record.type === 'custom-title') {
    accumulator.title = normalizeTitleText(extractString(record.customTitle) ?? '')
    return
  }

  if (record.type === 'ai-title') {
    const title = normalizeTitleText(extractString(record.aiTitle) ?? '')
    if (title) {
      state.generatedTitle = title
    }
    return
  }

  if (record.type === 'agent-name' && !state.generatedTitle) {
    state.metaTitle ??= normalizeTitleText(extractString(record.agentName) ?? '')
    return
  }

  if (record.type === 'queue-operation') {
    // Track recoverable queued content separately from turns; uncounted empty enqueues can make removals undercount.
    if (record.operation === 'enqueue' && (extractString(record.content)?.trim().length ?? 0) > 0) {
      accumulator.queuedMessageCount++
    } else if (record.operation === 'remove' || record.operation === 'dequeue') {
      accumulator.queuedMessageCount = Math.max(0, accumulator.queuedMessageCount - 1)
    }
    return
  }

  if (record.type === 'last-prompt') {
    const prompt = normalizePromptField(record.lastPrompt)
    if (prompt) {
      accumulator.lastUserPrompt = prompt
    }
    return
  }

  if (record.type === 'user') {
    accumulator.messageCount++
    const content = asRecord(record.message)?.content
    const title = extractMessageText(record.message)
    // Known injected tags may lack isMeta; custom tags must remain real prompts rather than fallback titles.
    const isHarnessTurn = title != null && isKnownHarnessInjectedUserTurnText(title)
    const isMetaUserTurn = record.isMeta === true || !isClaudeHumanUserContent(content)
    if (!isMetaUserTurn) {
      const at = timestampIso(record.timestamp)
      if (at && (!state.lastHumanTurnAt || at > state.lastHumanTurnAt)) {
        state.lastHumanTurnAt = at
      }
    }
    addSessionContent(accumulator, 'user', content, record.timestamp, {
      seedFirstUserPrompt: !isMetaUserTurn
    })
    // A caveat precedes local commands (/clear, /model) and bash-mode input, which name nothing.
    const followsLocalCommandCaveat = state.afterLocalCommandCaveat
    state.afterLocalCommandCaveat = isHarnessTurn && title.startsWith('<local-command-caveat')
    if (!title) {
      return
    }
    if (!isMetaUserTurn) {
      state.firstUserTitle ??= title
    } else if (!isHarnessTurn) {
      state.metaTitle ??= title
    } else if (!followsLocalCommandCaveat && state.metaTitle === null) {
      // Raw text keeps command args and envelope bodies that the 96-character title cuts off.
      state.metaTitle = claudeHarnessTurnTitle(typeof content === 'string' ? content : title)
    }
    return
  }

  if (record.type === 'assistant') {
    const stripped = claudeMessageWithoutSyntheticText(record)
    if (!stripped) {
      return
    }
    accumulator.messageCount++
    const message = asRecord(stripped.message)
    addSessionContent(accumulator, 'assistant', message?.content, record.timestamp)
    const model = extractString(message?.model)
    if (model && model !== CLAUDE_SYNTHETIC_MODEL) {
      accumulator.model = model
    }
    accumulator.totalTokens += claudeResponseUsageDelta(state.responseUsage, record, message)
  }
}
