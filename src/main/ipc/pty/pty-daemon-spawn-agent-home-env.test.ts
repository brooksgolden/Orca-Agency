import { describe, expect, it, vi } from 'vitest'
import type * as SpawnHostEnvModule from './host-env/spawn-host-env'
import { preparePtyIpcSpawnPreflight } from './ipc/spawn-preflight'
import { assemblePtyIpcSpawnEnv } from './ipc/spawn-env'
import type { PtyIpcSpawnState } from './ipc/spawn-state'
import { resolvePtySpawnHostEnv } from './host-env/spawn-host-env'
import { noCodexResumeLaunch, stripSequencedStartupResumeArgv } from './host-env/codex-resume'

vi.mock('./provider/registry', () => ({ getProvider: () => ({}) }))
vi.mock('./host-env/spawn-startup-target', () => ({
  resolvePtySpawnStartupTarget: async () => ({
    cwd: '/repo',
    terminalRuntimeOptions: {},
    codexSelectionTarget: { runtime: 'host' },
    expectedWslDistro: null
  })
}))
vi.mock('./host-env/spawn-host-env', async (importOriginal) => {
  const original = await importOriginal<typeof SpawnHostEnvModule>()
  return { ...original, resolvePtySpawnHostEnv: vi.fn(original.resolvePtySpawnHostEnv) }
})
vi.mock('../../codex/history/index/codex-state-db-backfill-recovery', () => ({
  ensureCodexStateDbBackfillRecoveryStarted: async () => {}
}))

// Windows hosts reject a POSIX home as a WSL home for a host target, so the fixture must be a native path there.
const home = process.platform === 'win32' ? 'C:\\managed\\chosen\\home' : '/managed/chosen/home'

describe('chosen provider account routing', () => {
  it('prepares the selected Claude account before PTY environment assembly', async () => {
    const account = {
      provider: 'claude',
      accountId: 'chosen-test-account',
      runtime: 'host'
    } as const
    const prepareClaudeAuth = vi.fn(async () => ({
      configDir: home,
      envPatch: { CLAUDE_CONFIG_DIR: home, ORCA_CLAUDE_PINNED_CONFIG_DIR: home },
      provenance: 'test'
    }))
    const ctx = {
      args: {
        launchAgent: 'claude',
        command: 'claude',
        launchConfig: { agentCommand: 'claude', providerAccount: account },
        env: { CLAUDE_CONFIG_DIR: '/other/home' }
      },
      deps: {
        prepareClaudeAuth,
        assertWorkspaceAcceptsNewPty: () => {},
        resolvePtySpawnStartupCwd: () => '/repo'
      },
      spawnTiming: { mark: () => {} }
    } as unknown as PtyIpcSpawnState
    await preparePtyIpcSpawnPreflight(ctx)
    expect(prepareClaudeAuth).toHaveBeenCalledWith({ runtime: 'host' }, account)
    vi.mocked(resolvePtySpawnHostEnv).mockResolvedValueOnce({
      codexResumeLaunch: noCodexResumeLaunch('claude'),
      launchCommand: 'claude',
      baseEnv: { CLAUDE_CONFIG_DIR: home },
      env: { CLAUDE_CONFIG_DIR: home },
      selectedCodexHomePath: null,
      codexResumeHomeSelected: false,
      skipCodexHomeEnv: false,
      stripInheritedOrcaCodexHome: false
    })
    await assemblePtyIpcSpawnEnv(ctx)
    expect(resolvePtySpawnHostEnv).toHaveBeenCalledWith(
      expect.objectContaining({
        env: expect.objectContaining({ CLAUDE_CONFIG_DIR: home })
      })
    )
  })

  it('selects the explicit Codex home instead of preparing another account resume', async () => {
    const account = {
      provider: 'codex',
      accountId: 'chosen-test-account',
      runtime: 'host'
    } as const
    const getSelectedCodexHomePath = vi.fn(async () => home)
    const prepareCodexResumeHome = vi.fn(() => null)
    const result = await resolvePtySpawnHostEnv({
      launchAgent: 'codex',
      accountOverride: account,
      command: 'codex',
      resumeProviderSession: undefined,
      env: { CODEX_HOME: '/other/home' },
      cwd: '/repo',
      shellOverride: undefined,
      expectedWslDistro: null,
      codexSelectionTarget: { runtime: 'host' },
      preAdopted: false,
      isDaemonHostSpawn: false,
      sessionId: undefined,
      callerNamedSession: false,
      mintedSessionId: false,
      resumeOnSelectedAccount: false,
      emptySessionIdSkipsHostEnv: false,
      requestedAgentTeamsPath: undefined,
      provider: {} as never,
      deps: {
        prepareCodexResumeHome,
        noCodexResumeLaunch,
        stripSequencedStartupResumeArgv,
        resolveCodexResumeLaunch: vi.fn(),
        reconcileSharedRuntimeResumeHome: vi.fn(),
        getSelectedCodexHomePath
      }
    })
    expect(getSelectedCodexHomePath).toHaveBeenCalledWith(
      { runtime: 'host' },
      { CODEX_HOME: '/other/home' },
      { launchesCodex: true, accountOverride: account }
    )
    expect(prepareCodexResumeHome).not.toHaveBeenCalled()
    expect(result.selectedCodexHomePath).toBe(home)
  })
})
