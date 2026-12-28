import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { expect, type Page } from '@stablyai/playwright-test'
import { normalizeRuntimePathForComparison } from '../../../src/shared/file-access/cross-platform-path'

/** Exercise the packaged main-process replacement guard without an AI request. */
export async function assertPackagedDefaultHomeCodexRestart(
  page: Page,
  isolatedHome: string,
  folder: string,
  worktreeId: string
): Promise<void> {
  if (process.platform !== 'win32') {
    return
  }
  const sessionId = '44444444-4444-4444-8444-444444444444'
  const secondSessionId = '55555555-5555-4555-8555-555555555555'
  const codexHome = path.join(isolatedHome, '.codex')
  const transcriptPath = path.join(
    codexHome,
    'sessions',
    '2026',
    '10',
    '07',
    `rollout-2026-10-07T00-00-00-${sessionId}.jsonl`
  )
  mkdirSync(path.dirname(transcriptPath), { recursive: true })
  writeFileSync(
    transcriptPath,
    `${JSON.stringify({ type: 'session_meta', payload: { id: sessionId, cwd: folder } })}\n`
  )
  const secondTranscript = transcriptPath.replaceAll(sessionId, secondSessionId)
  writeFileSync(
    secondTranscript,
    `${JSON.stringify({ type: 'session_meta', payload: { id: secondSessionId, cwd: folder } })}\n`
  )
  const stubDirectory = mkdtempSync(path.join(isolatedHome, 'restart-stub-'))
  const otherHome = path.join(stubDirectory, 'other-account')
  mkdirSync(otherHome)
  const capture = path.join(stubDirectory, 'capture.txt')
  const stub = path.join(stubDirectory, 'codex.cmd')
  // The upstream Windows replacement guard requires proof of an active thread writer.
  // Mimic Codex's byte-range lock inside the owned PTY process tree, with real OS locking.
  const stubScript = path.join(stubDirectory, 'writer.ps1')
  writeFileSync(
    stubScript,
    [
      'param([string]$Action, [string]$Session)',
      '$ErrorActionPreference = "Stop"',
      // Why: Orca probes `codex --help`; a stub that never exits leaks a PowerShell per run.
      "if ($Action -like '-*') { exit 0 }",
      `$lockHome = '${codexHome.replaceAll("'", "''")}'`,
      `$thread = if ($Action -eq 'before-restart') { '${sessionId}' } else { $Session }`,
      '$locks = Join-Path $lockHome "thread-writer-locks"',
      '[IO.Directory]::CreateDirectory($locks) | Out-Null',
      '$lock = [IO.File]::Open((Join-Path $locks "$thread.lock"), "OpenOrCreate", "ReadWrite", "ReadWrite, Delete")',
      '$lock.Lock(0, 1)',
      `try { Add-Content -LiteralPath '${capture.replaceAll("'", "''")}' -Value "$env:ORCA_SMOKE_CASE | $env:USERPROFILE | $env:CODEX_HOME | $Action $Session"; while ($true) { Start-Sleep -Seconds 1 } } finally { $lock.Dispose() }`
    ].join('\r\n')
  )
  writeFileSync(
    stub,
    `@echo off\r\npowershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "${stubScript}" %*\r\n`
  )
  const command = `& '${stub.replaceAll("'", "''")}'`
  const ownedPtyIds: string[] = []
  const captureLines = (): string[] => {
    try {
      return readFileSync(capture, 'utf8').split(/\r?\n/)
    } catch {
      return []
    }
  }
  const homeKey = (home: string): string =>
    normalizeRuntimePathForComparison(realpathSync.native(home))
  const effectiveHome = (line: string): string => {
    const [, userHome, selectedHome] = line.split('|').map((value) => value.trim())
    if (!userHome) {
      throw new Error('The isolated Codex launch did not report USERPROFILE')
    }
    return selectedHome || path.join(userHome, '.codex')
  }
  try {
    const original = await page.evaluate(
      ({ command, folder, worktreeId }) =>
        window.api.pty.spawn({
          cols: 80,
          rows: 24,
          cwd: folder,
          worktreeId,
          command: `${command} 'before-restart'`,
          startupCommandDelivery: 'shell-ready',
          launchAgent: 'codex',
          shellOverride: 'powershell.exe',
          initiallyHidden: true
        }),
      { command, folder, worktreeId }
    )
    ownedPtyIds.push(original.id)
    await expect
      .poll(() => captureLines().join('\n'), { timeout: 30_000 })
      .toContain('before-restart')
    const freshLine = captureLines().find((line) => line.includes('before-restart'))!
    const selectedFreshHome = effectiveHome(freshLine)
    expect(homeKey(selectedFreshHome)).toBe(homeKey(codexHome))
    expect(homeKey(selectedFreshHome)).not.toBe(homeKey(otherHome))
    const replacement = await page.evaluate(
      ({ command, folder, worktreeId, oldPtyId, sessionId, transcriptPath }) =>
        window.api.pty.spawn({
          cols: 80,
          rows: 24,
          cwd: folder,
          worktreeId,
          command: `${command} 'resume' '${sessionId}'`,
          startupCommandDelivery: 'shell-ready',
          launchAgent: 'codex',
          shellOverride: 'powershell.exe',
          replacesPtyId: oldPtyId,
          resumeProviderSession: { key: 'session_id', id: sessionId, transcriptPath },
          env: { ORCA_SMOKE_CASE: 'default-home' },
          initiallyHidden: true
        }),
      { command, folder, worktreeId, oldPtyId: original.id, sessionId, transcriptPath }
    )
    ownedPtyIds.push(replacement.id)
    expect(replacement.agentResumeUnavailable).not.toBe(true)
    expect(replacement.id).not.toBe(original.id)
    await expect
      .poll(() => captureLines().find((line) => line.startsWith('default-home ')) ?? '', {
        timeout: 30_000
      })
      .toContain(`resume ${sessionId}`)
    const defaultLine = captureLines().find((line) => line.startsWith('default-home '))!
    const [, actualUserHome, actualCodexHome] = defaultLine.split('|').map((value) => value.trim())
    expect(homeKey(actualUserHome)).toBe(homeKey(isolatedHome))
    if (actualCodexHome) {
      expect(homeKey(actualCodexHome)).toBe(homeKey(codexHome))
    }

    // The ordinary saved-chat path accepts this exact transcript/env and pins its origin.
    const control = await page.evaluate(
      ({ command, folder, worktreeId, secondSessionId, secondTranscript, otherHome }) =>
        window.api.pty.spawn({
          cols: 80,
          rows: 24,
          cwd: folder,
          worktreeId,
          command: `${command} 'resume' '${secondSessionId}'`,
          startupCommandDelivery: 'shell-ready',
          launchAgent: 'codex',
          shellOverride: 'powershell.exe',
          resumeProviderSession: {
            key: 'session_id',
            id: secondSessionId,
            transcriptPath: secondTranscript
          },
          env: { CODEX_HOME: otherHome, ORCA_CODEX_HOME: '', ORCA_SMOKE_CASE: 'ordinary-resume' },
          initiallyHidden: true
        }),
      { command, folder, worktreeId, secondSessionId, secondTranscript, otherHome }
    )
    ownedPtyIds.push(control.id)
    expect(control.agentResumeUnavailable).not.toBe(true)
    await expect
      .poll(() => captureLines().find((line) => line.startsWith('ordinary-resume ')) ?? '', {
        timeout: 30_000
      })
      .toContain(`resume ${secondSessionId}`)
    const controlLine = captureLines().find((line) => line.startsWith('ordinary-resume '))!
    expect(homeKey(effectiveHome(controlLine))).toBe(homeKey(codexHome))
    await page.evaluate((id) => window.api.pty.kill(id), control.id)

    // A caller-supplied home must not change the selected account during replacement.
    const replacementWithSpoofedHome = await page.evaluate(
      ({ command, folder, worktreeId, oldPtyId, sessionId, transcriptPath, otherHome }) =>
        window.api.pty.spawn({
          cols: 80,
          rows: 24,
          cwd: folder,
          worktreeId,
          command: `${command} 'resume' '${sessionId}'`,
          startupCommandDelivery: 'shell-ready',
          launchAgent: 'codex',
          shellOverride: 'powershell.exe',
          replacesPtyId: oldPtyId,
          resumeProviderSession: {
            key: 'session_id',
            id: sessionId,
            transcriptPath: transcriptPath
          },
          env: { CODEX_HOME: otherHome, ORCA_CODEX_HOME: '', ORCA_SMOKE_CASE: 'changed-home' },
          initiallyHidden: true
        }),
      {
        command,
        folder,
        worktreeId,
        oldPtyId: replacement.id,
        sessionId,
        transcriptPath,
        otherHome
      }
    )
    ownedPtyIds.push(replacementWithSpoofedHome.id)
    expect(replacementWithSpoofedHome.agentResumeUnavailable).not.toBe(true)
    await expect
      .poll(() => captureLines().find((line) => line.startsWith('changed-home ')) ?? '', {
        timeout: 30_000
      })
      .not.toBe('')
    const changedHomeLine = captureLines().find((line) => line.startsWith('changed-home '))!
    expect(changedHomeLine).toContain(`resume ${sessionId}`)
    expect(homeKey(effectiveHome(changedHomeLine))).toBe(homeKey(selectedFreshHome))
  } finally {
    for (const id of ownedPtyIds.toReversed()) {
      await page.evaluate((ownedId) => window.api.pty.kill(ownedId), id).catch(() => {})
    }
    rmSync(stubDirectory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
}
