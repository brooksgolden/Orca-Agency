import type { launchAutomationChatAgent } from './launch/automation-chat-agent-launch'
import type { launchAutomationTerminalAgent } from './launch/automation-terminal-launch'
import type { automationRunSetupSkip } from './launch/automation-run-setup-skip'

export type ChatLaunchDeps = {
  launchAutomationChatAgent: typeof launchAutomationChatAgent
  automationRunSetupSkip: typeof automationRunSetupSkip
}

export type TerminalLaunchDeps = {
  launchAutomationTerminalAgent: typeof launchAutomationTerminalAgent
  automationRunSetupSkip: typeof automationRunSetupSkip
}
