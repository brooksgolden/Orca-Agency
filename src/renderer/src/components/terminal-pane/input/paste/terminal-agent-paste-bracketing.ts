import type { AcceptedAgentStatuses } from '@/store/slices/agent-status/status-ownership/accepted-agent-statuses'
import type { AgentStatusEntry } from '../../../../../../shared/agent-status/contracts/agent-status-types'
import {
  isTuiAgent,
  TUI_AGENT_CONFIG
} from '../../../../../../shared/agent-launch/catalog/tui-agent-config'
import { makePaneKey } from '../../../../../../shared/workspace-layout/stable-pane-id'
import type { PaneForegroundAgentEntry } from '../../../../store/slices/agent-status/pane-authority/pane-foreground-agent'
import type { TerminalPasteTextOptions } from './terminal-paste-model'

/**
 * Why: xterm brackets a paste only after seeing DECSET 2004, which can be lost by
 * remote replay or ConPTY. Unprotected CR submits an agent's parked draft.
 *
 * Why keyed on the pane's agent and not on the mode bit itself: "we never observed
 * DECSET 2004" is not usable evidence. Measured in real ptys — zsh 5.9, fish 4.8.1 and
 * bash >= 5.1 emit `?2004h` at the prompt and `?2004l` just before exec, but macOS
 * /bin/bash 3.2, /bin/sh, bash 4.4, and any shell with bracketed paste turned off in
 * .inputrc/zle emit *nothing at all*. A deliberate opt-out is byte-identical to a bare
 * `cat`. So silence cannot be read as "nobody has an opinion".
 *
 * Agent identity disambiguates silence because a TUI agent enables bracketed paste.
 * A verified Windows input-record agent cannot receive paste frames; for that explicit
 * capability, use the same modified-Enter newline contract as Shift+Enter.
 *
 * Why the Windows input-record path needs process evidence: ESC CR is a newline in
 * Codex but can submit a command in cmd.exe. A hook row may outlive Codex, so it is
 * sufficient for bracket protection but not for modified-Enter encoding.
 */
export function resolveProtectedMultilinePasteOptionsForPane({
  isWindowsClient,
  hostPlatform,
  agentStatusByPaneKey,
  paneForegroundAgentByPaneKey,
  tabId,
  leafId
}: {
  isWindowsClient: boolean
  hostPlatform: NodeJS.Platform
  agentStatusByPaneKey: AcceptedAgentStatuses
  paneForegroundAgentByPaneKey: Record<string, PaneForegroundAgentEntry>
  tabId: string
  leafId: string
}): TerminalPasteTextOptions | undefined {
  let paneKey: string
  try {
    paneKey = makePaneKey(tabId, leafId)
  } catch {
    // Malformed legacy pane keys must fall back; throwing here escapes the paste handler’s later catch.
    return isWindowsClient ? { forceBracketedPasteForMultiline: true } : undefined
  }
  return resolveProtectedMultilinePasteOptionsForAgentEvidence({
    isWindowsClient,
    hostPlatform,
    foreground: paneForegroundAgentByPaneKey[paneKey],
    entry: agentStatusByPaneKey.get(paneKey)
  })
}

export function resolveProtectedMultilinePasteOptionsForAgentEvidence({
  isWindowsClient,
  hostPlatform,
  foreground,
  entry
}: {
  isWindowsClient: boolean
  hostPlatform: NodeJS.Platform
  foreground: PaneForegroundAgentEntry | undefined
  entry: AgentStatusEntry | undefined
}): TerminalPasteTextOptions | undefined {
  // Why: a row rehydrated from disk across a restart describes the previous process,
  // not the shell now attached to this pane.
  const agent = isTuiAgent(foreground?.agent)
    ? foreground.agent
    : entry?.restoredUnconfirmed !== true && isTuiAgent(entry?.agentType)
      ? entry.agentType
      : null
  // Why bracket protection is NOT vetoed on shellForeground: that flag is republished only at OSC 133
  // boundaries, so a shell without 133 integration leaves it latched true while an
  // agent owns the foreground. Vetoing on it silently reinstates the submit bug —
  // measured live. An idle agent also sits at `done` past the 30-minute freshness
  // TTL, so neither state nor TTL can gate this either. A false negative sends the
  // user's parked draft. Modified-Enter encoding has a stricter rule below.
  const windowsInputRecordPasteNewline = agent
    ? TUI_AGENT_CONFIG[agent].windowsInputRecordPasteNewline
    : undefined
  if (
    hostPlatform === 'win32' &&
    windowsInputRecordPasteNewline &&
    foreground?.agent === agent &&
    foreground.agentEvidence === 'process-read' &&
    foreground.routingTrusted === true &&
    foreground.routingRevoked !== true
  ) {
    return {
      windowsInputRecordNewline: windowsInputRecordPasteNewline
    }
  }
  return isWindowsClient || agent ? { forceBracketedPasteForMultiline: true } : undefined
}
