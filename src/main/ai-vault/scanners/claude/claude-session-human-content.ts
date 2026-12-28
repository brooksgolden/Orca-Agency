import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { isKnownHarnessInjectedUserTurnText } from '../../../../shared/agent-session/journal/harness-injected-user-turns'
import { asRecord } from '../../parsing/session-record-fields'
import { extractString } from '../../../../shared/text/trimmed-string'

export type ParserSessionOptions = {
  signal?: AbortSignal
  executionHostId?: ExecutionHostId
  executionHostPlatform?: NodeJS.Platform | null
}

export const CLAUDE_BACKGROUND_RESUME_RESULT =
  /^<local-command-stdout>Opening [^\r\n]+, running in the background \(([0-9a-f]{8})\)<\/local-command-stdout>$/

export function isClaudeHumanUserContent(content: unknown): boolean {
  const plain = extractString(content)
  if (plain) {
    return !isKnownHarnessInjectedUserTurnText(plain)
  }
  if (!Array.isArray(content)) {
    return false
  }
  let hasPrompt = false
  let firstText: string | null = null
  for (const item of content) {
    const block = asRecord(item)
    const text =
      typeof item === 'string'
        ? extractString(item)
        : block?.type === 'text'
          ? extractString(block.text)
          : null
    if (text) {
      firstText ??= text
      hasPrompt = true
    } else if (block?.type === 'image' || block?.type === 'document') {
      hasPrompt = true
    }
  }
  return hasPrompt && (!firstText || !isKnownHarnessInjectedUserTurnText(firstText))
}

// Parse state kept resumable so the scan cache can append newly written
// transcript lines without re-reading the whole (potentially huge) file.
