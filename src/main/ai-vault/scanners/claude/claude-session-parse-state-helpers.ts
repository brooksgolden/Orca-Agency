import { CLAUDE_SYNTHETIC_METADATA_FIELDS } from '../../../../shared/agent-hook-listener/providers/claude/transcripts/claude-synthetic-message'
import type { ClaudeSessionParseState } from './session-scanner-primary-parsers'

export function cloneClaudeSessionParseState(
  state: ClaudeSessionParseState
): ClaudeSessionParseState {
  return {
    accumulator: {
      ...state.accumulator,
      previewMessages: [...state.accumulator.previewMessages]
    },
    metaTitle: state.metaTitle,
    generatedTitle: state.generatedTitle,
    firstUserTitle: state.firstUserTitle,
    afterLocalCommandCaveat: state.afterLocalCommandCaveat,
    responseUsage: new Map(state.responseUsage),
    resumedSessionIdPrefix: state.resumedSessionIdPrefix,
    lastHumanTurnAt: state.lastHumanTurnAt,
    sawSdkCli: state.sawSdkCli,
    sawOtherEntrypoint: state.sawOtherEntrypoint
  }
}

// Every top-level field consumeClaudeSessionRecord reads; keep in sync when it reads another.
export const CLAUDE_RECORD_FIELDS: ReadonlySet<string> = new Set([
  'type',
  'sessionId',
  'timestamp',
  'cwd',
  'gitBranch',
  'customTitle',
  'aiTitle',
  'agentName',
  'operation',
  'content',
  'lastPrompt',
  'isMeta',
  'requestId',
  'message',
  ...CLAUDE_SYNTHETIC_METADATA_FIELDS
])
