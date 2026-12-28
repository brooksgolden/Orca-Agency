import { planLaunchAgentStartupPrompt } from '@/lib/agent-session/launch/prompt/launch-agent-startup-prompt-plan'
import { resolveAgentStartupPlanInputs } from '../../../../../../shared/agent-launch/startup/agent-startup-plan-inputs'
import { readAgentLaunchPreferencesForWorktree } from '@/runtime/agent-launch-settings/use-host-agent-launch-preferences'
import type { agentTabLaunchStore } from '@/lib/agent-session/launch/new-tab/launch-agent-execution-context'
import type { LaunchAgentInNewTabArgs } from '@/lib/agent-session/launch/new-tab/launch-agent-in-new-tab-args'

export type NewTabStartupInput = {
  store: ReturnType<typeof agentTabLaunchStore>
  worktreeId: LaunchAgentInNewTabArgs['worktreeId']
  agent: LaunchAgentInNewTabArgs['agent']
  agentArgs: LaunchAgentInNewTabArgs['agentArgs']
  sessionOptions: LaunchAgentInNewTabArgs['sessionOptions']
  sessionOptionsYieldToAgentArgs: LaunchAgentInNewTabArgs['sessionOptionsYieldToAgentArgs']
  platform: Parameters<typeof resolveAgentStartupPlanInputs>[0]['platform']
  shell: Parameters<typeof resolveAgentStartupPlanInputs>[0]['shell']
  isRemote: boolean
  prompt: string
  promptDelivery: NonNullable<LaunchAgentInNewTabArgs['promptDelivery']>
  isFollowupPath: boolean
}

/** Plans the startup command and prompt delivery for a new agent tab. */
export function planNewTabAgentStartup(input: NewTabStartupInput) {
  const agentLaunchChoices = readAgentLaunchPreferencesForWorktree(
    input.store,
    input.worktreeId
  ).agentLaunchChoices
  return planLaunchAgentStartupPrompt({
    base: resolveAgentStartupPlanInputs({
      agent: input.agent,
      settings: { ...input.store.settings, agentLaunchChoices },
      agentArgs: input.agentArgs,
      sessionOptions: input.sessionOptions,
      sessionOptionsYieldToAgentArgs: input.sessionOptionsYieldToAgentArgs,
      platform: input.platform,
      shell: input.shell,
      isRemote: input.isRemote
    }),
    prompt: input.prompt,
    promptDelivery: input.promptDelivery,
    isFollowupPath: input.isFollowupPath
  })
}
