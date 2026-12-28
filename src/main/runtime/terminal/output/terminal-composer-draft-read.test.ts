import { expect, it } from 'vitest'
import { OrcaRuntimeService } from '../../orca-runtime'

it('separates composer draft text from rendered terminal output', async () => {
  const runtime = new OrcaRuntimeService()
  runtime.setPtyController({
    write: () => true,
    kill: () => true,
    getForegroundProcess: async () => null,
    hasRendererSerializer: () => false
  })
  const handle = runtime.preAllocateHandleForPty('pty-1')
  runtime.registerPty('pty-1', 'repo::/worktree')
  runtime.onPtyData(
    'pty-1',
    '\x1b[?1049hBuild passed\r\n────────\r\n❯ \x1b[2mproceed with the release\r\n  and close the pull request\x1b[22m\x1b[1A\x1b[3G',
    100
  )

  try {
    const read = await runtime.readTerminal(handle, { screen: true })
    expect(read).toMatchObject({
      source: 'screen',
      tail: ['Build passed', '────────', '❯'],
      draft: 'proceed with the release\nand close the pull request',
      composerState: 'draft'
    })
  } finally {
    await runtime.onPtyExit('pty-1', 0)
  }
})
