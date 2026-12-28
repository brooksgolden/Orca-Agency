import type { TuiAgent } from '../../../../../../shared/agent-launch/catalog/tui-agent'
import { translate } from '@/i18n/i18n'
import { getAgentLabel } from '@/lib/agent-catalog/agent-catalog'

// Requested agent with no startup plan and no host-started terminal cannot launch.
export function assertStartupPlan(args: {
  quickAgent: TuiAgent | null
  structuredLaunch: boolean
  hostStartsTerminal: boolean
  startupPlan: unknown
}): void {
  if (args.quickAgent && !args.structuredLaunch && !args.hostStartsTerminal && !args.startupPlan) {
    throw new Error(
      translate(
        'agentPicker.workspaceStartupFailed',
        'Could not start {{agent}}. Check Arguments in this setup and try again.',
        { agent: getAgentLabel(args.quickAgent) }
      )
    )
  }
}
