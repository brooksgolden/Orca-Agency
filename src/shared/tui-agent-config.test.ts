import { describe, expect, it } from 'vitest'
import { getTuiAgentLaunchCommand, TUI_AGENT_CONFIG } from './agent-launch/catalog/tui-agent-config'
import type { TuiAgent } from './agent-launch/catalog/tui-agent'

describe('TUI_AGENT_CONFIG', () => {
  it('resolves launchCmd and expectedProcess for every agent', () => {
    for (const [agent, config] of Object.entries(TUI_AGENT_CONFIG)) {
      expect(config.launchCmd, agent).toBeTruthy()
      expect(config.expectedProcess, agent).toBeTruthy()
    }
  })

  it('defaults launchCmd and expectedProcess to detectCmd', () => {
    expect(TUI_AGENT_CONFIG.codex).toMatchObject({
      detectCmd: 'codex',
      launchCmd: 'codex',
      expectedProcess: 'codex'
    })
  })

  it('launches Codex inline on local Windows while leaving remote hosts unchanged', () => {
    expect(getTuiAgentLaunchCommand(TUI_AGENT_CONFIG.codex, 'win32')).toBe('codex --no-alt-screen')
    expect(getTuiAgentLaunchCommand(TUI_AGENT_CONFIG.codex, 'win32', { isRemote: true })).toBe(
      'codex'
    )
    expect(getTuiAgentLaunchCommand(TUI_AGENT_CONFIG.codex, 'linux')).toBe('codex')
  })

  it('keeps explicit overrides where the launch line or process differs from the binary', () => {
    const overrides: Partial<Record<TuiAgent, Partial<(typeof TUI_AGENT_CONFIG)[TuiAgent]>>> = {
      'claude-agent-teams': { launchCmd: 'orca claude-teams', expectedProcess: 'claude' },
      kiro: { launchCmd: 'kiro-cli chat --tui', expectedProcess: 'kiro-cli' },
      'command-code': { launchCmd: 'command-code --trust' },
      hermes: { launchCmd: 'hermes --tui' },
      rovo: { detectCmd: 'acli', launchCmd: 'acli rovodev run', expectedProcess: 'acli' },
      muse: { launchCmd: 'muse --trust-workspace' }
    }
    for (const [agent, expected] of Object.entries(overrides)) {
      expect(TUI_AGENT_CONFIG[agent as TuiAgent]).toMatchObject(expected)
    }
  })
})
