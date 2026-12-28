import { tuiAgentToAgentKind } from '../../../../../../shared/agent-status/identity/agent-kind'
import type { agentTabLaunchStore } from '@/lib/agent-session/launch/new-tab/launch-agent-execution-context'
import type { LaunchAgentInNewTabArgs } from '@/lib/agent-session/launch/new-tab/launch-agent-in-new-tab-args'
import type { planNewTabAgentStartup } from './launch-agent-in-new-tab-startup'

type NewTabCreateOptions = Parameters<ReturnType<typeof agentTabLaunchStore>['createTab']>[3]

/** Builds the options that publish a new agent tab and its startup recipe in one state update. */
export function buildNewTabCreateOptions(input: {
  args: LaunchAgentInNewTabArgs
  executionHostId: LaunchAgentInNewTabArgs['workspaceExecutionHostId']
  startupPlan: NonNullable<ReturnType<typeof planNewTabAgentStartup>['startupPlan']>
  trimmedPrompt: string
  hasPrompt: boolean
  promptDelivery: LaunchAgentInNewTabArgs['promptDelivery']
}): NewTabCreateOptions {
  const {
    agent,
    agentArgs,
    initialCwd,
    launchSource,
    quickCommandLabel,
    pendingActivationSpawn,
    activate,
    trustWorktreeId
  } = input.args
  const { executionHostId, startupPlan, trimmedPrompt, hasPrompt, promptDelivery } = input
  return {
    launchAgent: agent,
    ...(executionHostId ? { executionHostId } : {}),
    quickCommandLabel,
    ...(initialCwd?.trim() ? { startupCwd: initialCwd } : {}),
    ...(pendingActivationSpawn ? { pendingActivationSpawn: true } : {}),
    ...(activate === false ? { activate: false } : {}),
    pendingStartup: {
      ...(trustWorktreeId ? { trustWorktreeId } : {}),
      command: startupPlan.launchCommand,
      ...(startupPlan.env ? { env: startupPlan.env } : {}),
      launchConfig: input.args.providerAccount
        ? { ...startupPlan.launchConfig, providerAccount: input.args.providerAccount }
        : startupPlan.launchConfig,
      launchAgent: agent,
      ...(startupPlan.sessionOptions ? { launchSessionOptions: startupPlan.sessionOptions } : {}),
      ...(agentArgs !== undefined ? { agentArgsOverride: agentArgs } : {}),
      ...(startupPlan.startupCommandDelivery
        ? { startupCommandDelivery: startupPlan.startupCommandDelivery }
        : {}),
      ...(agent === 'command-code' && hasPrompt && promptDelivery === 'auto-submit'
        ? { initialAgentStatus: { agent, prompt: trimmedPrompt } }
        : {}),
      telemetry: {
        agent_kind: tuiAgentToAgentKind(agent),
        launch_source: launchSource ?? 'tab_bar_quick_launch',
        request_kind: 'new'
      }
    }
  }
}
