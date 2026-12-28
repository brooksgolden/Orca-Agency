import { waitForAiVaultScan } from '../../scan-lifecycle/ai-vault-scan-cancellation'
import { openTranscriptReadStream } from '../../../native-chat/transcript-filesystem/wsl-transcript-fs-access'
import {
  isZstdTranscriptPath,
  zstdTranscriptStream
} from '../../../native-chat/transcript-streaming/transcript-zstd-decompression'
import { createInterface } from 'node:readline'
import type {
  AiVaultSession,
  AiVaultSessionTitleKind
} from '../../../../shared/ai-vault/contracts/ai-vault-types'
import { readCodexSessionIndexTitle } from './session-scanner-codex-title-index'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import {
  accumulatorSessionIdentity,
  finalizeSession,
  updateTimeline
} from '../../parsing/session-scanner-accumulator'

import type {
  FileWithMtime,
  ResumableParseFinalizeOptions,
  ResumableSessionParseState
} from '../../session-scanner-types'
import type { TranscriptMessageSink } from '../../transcripts/session-transcript-consumers'

import { readCodexTimelineOnlyRecord } from './session-scanner-codex-record-fast-path'

import type { CodexSessionParseState } from './session-scanner-codex-record-consume'
import { createCodexParseState } from './session-scanner-codex-record-consume'
import { cloneCodexParseState } from './session-scanner-codex-record-consume'
import { consumeCodexRecordLine } from './session-scanner-codex-record-consume'
export type { CodexSessionParseState } from './session-scanner-codex-record-consume'
export { createCodexParseState } from './session-scanner-codex-record-consume'
export { cloneCodexParseState } from './session-scanner-codex-record-consume'

export async function parseCodexSessionFile(
  file: FileWithMtime,
  platform: NodeJS.Platform = process.platform,
  codexHome: string | null = null,
  executionHostId?: ExecutionHostId,
  messages?: TranscriptMessageSink
): Promise<AiVaultSession | null> {
  // readline decodes UTF-8 across chunk boundaries, so both streams stay binary.
  const raw = openTranscriptReadStream(file.path, {}, 'scan')
  const input = isZstdTranscriptPath(file.path) ? zstdTranscriptStream(raw) : raw
  const lines = createInterface({ input, crlfDelay: Infinity })
  try {
    return await parseCodexSessionLines({
      file,
      lines,
      platform,
      codexHome,
      executionHostId,
      messages,
      titleReader: (sessionId) => readCodexSessionIndexTitle(file.path, codexHome, sessionId)
    })
  } finally {
    // readline.close() leaves its input open; an abandoned zstd decoder would keep inflating.
    lines.close()
    input.destroy()
  }
}

async function finalizeCodexParseState(
  state: CodexSessionParseState,
  platform: NodeJS.Platform,
  args: {
    codexHome: string | null
    titleReader?: (sessionId: string) => Promise<string | null>
    signal?: AbortSignal
    executionHostId?: ExecutionHostId
    executionHostPlatform?: NodeJS.Platform | null
  }
): Promise<AiVaultSession | null> {
  if (state.nonUserOrigin) {
    return null
  }
  // Finalize a snapshot: the live state keeps accumulating appended lines.
  const snapshot = cloneCodexParseState(state)
  // Recheck the signature-cached index: a title can arrive after the transcript stops growing.
  let titleKind: AiVaultSessionTitleKind =
    snapshot.titleSource === 'meta' && snapshot.accumulator.title ? 'named' : 'fallback'
  if (snapshot.sawSessionMeta) {
    const indexedTitle = await waitForAiVaultScan(
      Promise.resolve(args.titleReader?.(snapshot.accumulator.sessionId)),
      args.signal
    )
    if (indexedTitle) {
      snapshot.accumulator.title = indexedTitle
      titleKind = 'named'
    }
  }
  return finalizeSession(snapshot.accumulator, platform, {
    titleKind,
    codexHome: args.codexHome,
    executionHostId: args.executionHostId,
    executionHostPlatform: args.executionHostPlatform
  })
}

export function createCodexSessionResumeState(
  file: FileWithMtime,
  codexHome: string | null,
  messages?: TranscriptMessageSink
): ResumableSessionParseState {
  return codexResumeStateFromParseState(
    createCodexParseState(file, messages),
    codexHome,
    (sessionId) => readCodexSessionIndexTitle(file.path, codexHome, sessionId)
  )
}

export async function parseCodexSessionContent(args: {
  file: FileWithMtime
  content: string | AsyncIterable<string> | Iterable<string>
  platform?: NodeJS.Platform
  codexHome?: string | null
  executionHostId?: ExecutionHostId
  executionHostPlatform?: NodeJS.Platform | null
  readIndexedTitle?: (sessionId: string) => Promise<string | null>
  messages?: TranscriptMessageSink
  signal?: AbortSignal
}): Promise<AiVaultSession | null> {
  return parseCodexSessionLines({
    ...args,
    lines: typeof args.content === 'string' ? args.content.split(/\r?\n/) : args.content,
    platform: args.platform ?? process.platform,
    codexHome: args.codexHome ?? null,
    titleReader: args.readIndexedTitle
  })
}

export function codexResumeStateFromParseState(
  state: CodexSessionParseState,
  codexHome: string | null,
  titleReader: (sessionId: string) => Promise<string | null>
): ResumableSessionParseState {
  return {
    consumeLine: (line) => consumeCodexRecordLine(state, line),
    consumeLineBytes: (line) => {
      const timelineOnlyRecord = readCodexTimelineOnlyRecord(
        line,
        state.accumulator.messages.active && state.historyMode !== 'paginated'
      )
      if (timelineOnlyRecord) {
        updateTimeline(state.accumulator, timelineOnlyRecord.timestamp)
      } else {
        consumeCodexRecordLine(state, line.toString('utf8'))
      }
    },
    shouldStop: () => state.nonUserOrigin !== null,
    identity: () => accumulatorSessionIdentity(state.accumulator),
    clone: () =>
      codexResumeStateFromParseState(cloneCodexParseState(state), codexHome, titleReader),
    touchFile: (file) => {
      state.accumulator.modifiedAt = file.modifiedAt
    },
    finalize: (platform, options?: ResumableParseFinalizeOptions) =>
      finalizeCodexParseState(state, platform, { codexHome, titleReader, ...options })
  }
}

async function parseCodexSessionLines(args: {
  file: FileWithMtime
  lines: AsyncIterable<string> | Iterable<string>
  platform: NodeJS.Platform
  codexHome: string | null
  executionHostId?: ExecutionHostId
  executionHostPlatform?: NodeJS.Platform | null
  titleReader?: (sessionId: string) => Promise<string | null>
  messages?: TranscriptMessageSink
  signal?: AbortSignal
}): Promise<AiVaultSession | null> {
  const state = createCodexParseState(args.file, args.messages)
  for await (const line of args.lines) {
    if (args.signal?.aborted) {
      return null
    }
    consumeCodexRecordLine(state, line)
    if (state.nonUserOrigin) {
      return null
    }
  }
  return finalizeCodexParseState(state, args.platform, {
    codexHome: args.codexHome,
    titleReader: args.titleReader,
    executionHostId: args.executionHostId,
    executionHostPlatform: args.executionHostPlatform
  })
}
