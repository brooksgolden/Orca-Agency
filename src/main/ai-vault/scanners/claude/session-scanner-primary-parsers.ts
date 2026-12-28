import {
  remoteSessionContentLines,
  type RemoteSessionContent
} from '../../transcripts/remote-session-content-lines'
import { openTranscriptReadStream } from '../../../native-chat/transcript-filesystem/wsl-transcript-fs-access'
import { createInterface } from 'node:readline'
import type { AiVaultSession } from '../../../../shared/ai-vault/contracts/ai-vault-types'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import type {
  FileWithMtime,
  ResumableSessionParseState,
  SessionAccumulator
} from '../../session-scanner-types'
import type { TranscriptMessageSink } from '../../transcripts/session-transcript-consumers'
import {
  accumulatorSessionIdentity,
  createAccumulator,
  finalizeSession,
  sessionIdFromFileName
} from '../../parsing/session-scanner-accumulator'
import { countSubagentTranscripts } from './session-scanner-subagent-transcripts'
import type { ClaudeUsageTokens } from './claude-response-usage'
import type { ParserSessionOptions } from './claude-session-human-content'
import { cloneClaudeSessionParseState } from './claude-session-parse-state-helpers'
export { cloneClaudeSessionParseState } from './claude-session-parse-state-helpers'
import { consumeClaudeSessionLine } from './claude-session-record-consumer'
export {
  consumeClaudeSessionLine,
  consumeClaudeSessionRecord
} from './claude-session-record-consumer'

export type ClaudeSessionParseState = {
  accumulator: SessionAccumulator
  metaTitle: string | null
  generatedTitle: string | null
  firstUserTitle: string | null
  afterLocalCommandCaveat: boolean
  // Usage already counted per recent response; one response spans several lines.
  responseUsage: Map<string, ClaudeUsageTokens>
  resumedSessionIdPrefix: string | null
  lastHumanTurnAt: string | null
  sawSdkCli: boolean
  sawOtherEntrypoint: boolean
}

export function createClaudeSessionParseState(
  file: FileWithMtime,
  messages?: TranscriptMessageSink
): ClaudeSessionParseState {
  return {
    accumulator: createAccumulator({
      agent: 'claude',
      file,
      sessionId: sessionIdFromFileName(file.path),
      messages
    }),
    metaTitle: null,
    generatedTitle: null,
    firstUserTitle: null,
    afterLocalCommandCaveat: false,
    responseUsage: new Map(),
    resumedSessionIdPrefix: null,
    lastHumanTurnAt: null,
    sawSdkCli: false,
    sawOtherEntrypoint: false
  }
}

// Tool results and attachments can parse to ~20x their size; listing never reads them (#42921).

export async function finalizeClaudeSessionParseState(
  state: ClaudeSessionParseState,
  platform: NodeJS.Platform,
  options: ParserSessionOptions = {}
): Promise<AiVaultSession | null> {
  // Detach previews so later appends cannot mutate a published session.
  const snapshot = cloneClaudeSessionParseState(state)
  // Explicit custom titles win, then generated names, real prompts and injected-context fallbacks.
  snapshot.accumulator.fallbackTitle =
    snapshot.generatedTitle ?? snapshot.firstUserTitle ?? snapshot.metaTitle
  // Count only on the transcript-owning host; runtime hosts stamp identity after parsing, while SSH walks supply counts.
  const ownsTranscriptDisk =
    !options.executionHostId || options.executionHostId === LOCAL_EXECUTION_HOST_ID
  if (ownsTranscriptDisk) {
    snapshot.accumulator.subagentTranscriptCount = await countSubagentTranscripts(
      snapshot.accumulator.filePath,
      options.signal
    )
  }
  // A rename (custom-title) or Claude's generated name is the session's own; prompts and metadata are stand-ins.
  const titleKind = snapshot.accumulator.title || snapshot.generatedTitle ? 'named' : 'fallback'
  const session = finalizeSession(snapshot.accumulator, platform, { ...options, titleKind })
  return session
    ? {
        ...session,
        ...(snapshot.resumedSessionIdPrefix
          ? { resumedSessionIdPrefix: snapshot.resumedSessionIdPrefix }
          : {}),
        ...(snapshot.lastHumanTurnAt ? { lastHumanTurnAt: snapshot.lastHumanTurnAt } : {}),
        ...(snapshot.sawSdkCli && !snapshot.sawOtherEntrypoint ? { isHeadless: true as const } : {})
      }
    : null
}

export function createClaudeSessionResumeState(
  file: FileWithMtime,
  messages?: TranscriptMessageSink
): ResumableSessionParseState {
  return claudeResumeStateFromParseState(createClaudeSessionParseState(file, messages))
}

function claudeResumeStateFromParseState(
  state: ClaudeSessionParseState
): ResumableSessionParseState {
  return {
    consumeLine: (line) => consumeClaudeSessionLine(state, line),
    identity: () => accumulatorSessionIdentity(state.accumulator),
    clone: () => claudeResumeStateFromParseState(cloneClaudeSessionParseState(state)),
    touchFile: (file) => {
      state.accumulator.modifiedAt = file.modifiedAt
    },
    finalize: (platform, options) => finalizeClaudeSessionParseState(state, platform, options)
  }
}

export async function parseClaudeSessionFile(
  file: FileWithMtime,
  platform: NodeJS.Platform = process.platform,
  messages?: TranscriptMessageSink
): Promise<AiVaultSession | null> {
  const lines = createInterface({
    input: openTranscriptReadStream(file.path, { encoding: 'utf-8' }, 'scan'),
    crlfDelay: Infinity
  })
  return parseClaudeSessionLines({ file, lines, platform, messages })
}

export async function parseClaudeSessionContent(
  file: FileWithMtime,
  content: RemoteSessionContent,
  platform: NodeJS.Platform = process.platform,
  options: ParserSessionOptions = {},
  signal?: AbortSignal
): Promise<AiVaultSession | null> {
  return parseClaudeSessionLines({
    file,
    lines: remoteSessionContentLines(content, signal),
    platform,
    options
  })
}

async function parseClaudeSessionLines(args: {
  file: FileWithMtime
  lines: AsyncIterable<string> | Iterable<string>
  platform: NodeJS.Platform
  options?: ParserSessionOptions
  messages?: TranscriptMessageSink
}): Promise<AiVaultSession | null> {
  const state = createClaudeSessionParseState(args.file, args.messages)
  for await (const line of args.lines) {
    consumeClaudeSessionLine(state, line)
  }
  return finalizeClaudeSessionParseState(state, args.platform, args.options)
}
