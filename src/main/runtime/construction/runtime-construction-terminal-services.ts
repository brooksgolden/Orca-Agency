import type { OrcaRuntimeWithResolveTerminalPane } from '../terminal/recovery/resolve-terminal-pane'
import type { RuntimeTerminalWriteOptions } from '../terminal/input/runtime-terminal-writer'
import type { RuntimeAgentPromptWriteOptions } from '../terminal/input/agent-prompt-write-options'
import type { RuntimeTerminalSend } from '../../../shared/terminal/runtime/runtime-terminal-send-contract'
import type { TuiAgent } from '../../../shared/agent-launch/catalog/tui-agent'
import type {
  ExactAgentName,
  LaunchedAgentForeground
} from '../terminal/wait/launched-agent-foreground'
import type {
  AgentPromptActivity,
  AgentPromptWaitTextCache
} from '../terminal/input/agent-prompt-submission-verification'

import { RuntimeAgentStatusReadContract } from './runtime-agent-status-read-contract'

export abstract class RuntimeConstructionTerminalServices extends RuntimeAgentStatusReadContract {
  abstract getPtyOutputSequence(ptyId: string): number
  protected abstract getPtyLifecycleGeneration(ptyId: string): number
  protected abstract retirePtyAgentLaunchAuthority(ptyId: string): void
  abstract readTerminal(
    ...args: Parameters<OrcaRuntimeWithResolveTerminalPane['readTerminal']>
  ): ReturnType<OrcaRuntimeWithResolveTerminalPane['readTerminal']>
  abstract sendTerminal(
    handle: string,
    action: { text?: string; enter?: boolean; interrupt?: boolean },
    options: RuntimeTerminalWriteOptions
  ): Promise<RuntimeTerminalSend>
  abstract sendTerminalAgentPrompt(
    handle: string,
    prompt: string,
    options: RuntimeAgentPromptWriteOptions
  ): Promise<RuntimeTerminalSend>
  abstract readLaunchedAgentForeground(
    ptyId: string,
    agent: TuiAgent | null,
    exact?: ExactAgentName
  ): Promise<LaunchedAgentForeground>
  protected abstract getAgentPromptActivity(
    handle: string,
    ptyId: string,
    waitTextCache?: AgentPromptWaitTextCache
  ): AgentPromptActivity
}
