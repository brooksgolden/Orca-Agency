// @vitest-environment happy-dom

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPreviewClipboardPaster } from '../standalone-terminal/input/preview-terminal-paste'
import type { DashboardCardTerminalInput } from '../../../../shared/agent-status/presentation/dashboard-snapshot'

const IMAGE_PATH = '/var/folders/h4/T/orca-paste-1788731844571-id.png'

describe('createPreviewClipboardPaster', () => {
  const readClipboardText = vi.fn<(options?: unknown) => Promise<string>>()
  const saveClipboardImageAsTempFile = vi.fn<(args?: unknown) => Promise<string | null>>()
  const previewInput = vi.fn(async () => {})
  let container: HTMLElement
  let focusTarget: HTMLElement
  let terminal: {
    options: {}
    modes: { bracketedPasteMode: boolean }
    input: ReturnType<typeof vi.fn<(data: string) => void>>
    paste: ReturnType<typeof vi.fn<(text: string) => void>>
  }
  let terminalInput: DashboardCardTerminalInput | null
  let disposed: boolean

  const paste = (source: 'keyboard' | 'app-menu' | 'right-click' = 'keyboard'): Promise<void> =>
    createPreviewClipboardPaster({
      ptyId: 'pty-1',
      container,
      getTerminal: () => terminal,
      getTerminalInput: () => terminalInput,
      isDisposed: () => disposed
    })(document.activeElement, source)

  // Focus falling back to the page body keeps a paste alive; only another typing surface cancels it.
  const focusOtherInput = (): void => {
    const other = document.createElement('textarea')
    document.body.appendChild(other)
    other.focus()
  }

  beforeEach(() => {
    vi.clearAllMocks()
    document.body.innerHTML = ''
    container = document.createElement('div')
    focusTarget = document.createElement('textarea')
    container.appendChild(focusTarget)
    document.body.appendChild(container)
    focusTarget.focus()
    terminal = { options: {}, modes: { bracketedPasteMode: true }, input: vi.fn(), paste: vi.fn() }
    terminalInput = null
    disposed = false
    readClipboardText.mockResolvedValue('')
    saveClipboardImageAsTempFile.mockResolvedValue(null)
    Object.assign(window, {
      api: {
        ui: {
          readClipboardPasteContent: async () => ({
            text: await readClipboardText(),
            filePaths: [],
            linkHtml: '',
            hasImage: null
          }),
          saveClipboardImageAsTempFile
        },
        terminalPreview: { input: previewInput }
      }
    })
  })

  it('pastes an image-only clipboard as a bracketed temp-file path', async () => {
    saveClipboardImageAsTempFile.mockResolvedValue(IMAGE_PATH)
    await paste()
    expect(saveClipboardImageAsTempFile).toHaveBeenCalledWith({
      connectionId: null,
      runtimeEnvironmentId: null
    })
    expect(terminal.input).toHaveBeenCalledWith(`\x1b[200~${IMAGE_PATH}\x1b[201~`)
    expect(terminal.paste).not.toHaveBeenCalled()
  })

  it('writes the image on the pty host named by the terminal input', async () => {
    terminalInput = {
      hostPlatform: 'linux',
      localWindowsConpty: false,
      windowsShiftEnterEncoding: 'alt-enter',
      ctrlEnterCsiU: false,
      kittyKeyboardAdvertised: true,
      connectionId: 'conn-1',
      runtimeEnvironmentId: null
    }
    saveClipboardImageAsTempFile.mockResolvedValue(IMAGE_PATH)
    await paste()
    expect(saveClipboardImageAsTempFile).toHaveBeenCalledWith({
      connectionId: 'conn-1',
      runtimeEnvironmentId: null
    })
    expect(terminal.input).toHaveBeenCalledWith(`\x1b[200~${IMAGE_PATH}\x1b[201~`)
  })

  it('prefers clipboard text over an image', async () => {
    readClipboardText.mockResolvedValue('hello')
    saveClipboardImageAsTempFile.mockResolvedValue(IMAGE_PATH)
    await paste()
    expect(terminal.paste).toHaveBeenCalledWith('hello')
    expect(saveClipboardImageAsTempFile).not.toHaveBeenCalled()
  })

  it('keeps chunked clipboard input on the caller-owned writer', async () => {
    const text = 'x'.repeat(70_000)
    const writes: string[] = []
    const writeInput = vi.fn((data: string) => {
      writes.push(data)
      return true
    })
    readClipboardText.mockResolvedValue(text)

    await createPreviewClipboardPaster({
      ptyId: 'pty-1',
      writeInput,
      container,
      getTerminal: () => terminal,
      getTerminalInput: () => terminalInput,
      isDisposed: () => disposed
    })(document.activeElement, 'keyboard')

    expect(writes.join('')).toBe(`\x1b[200~${text}\x1b[201~`)
    expect(previewInput).not.toHaveBeenCalled()
    expect(terminal.input).not.toHaveBeenCalled()
    expect(terminal.paste).not.toHaveBeenCalled()
  })

  it('still tries the image when the text read rejects, as image-only clipboards can', async () => {
    readClipboardText.mockRejectedValue(new Error('no text'))
    saveClipboardImageAsTempFile.mockResolvedValue(IMAGE_PATH)
    await paste()
    expect(terminal.input).toHaveBeenCalledWith(`\x1b[200~${IMAGE_PATH}\x1b[201~`)
  })

  it('does nothing for an empty clipboard', async () => {
    await paste()
    expect(terminal.input).not.toHaveBeenCalled()
    expect(terminal.paste).not.toHaveBeenCalled()
  })

  it('never writes a temp file for a card that no longer owns focus', async () => {
    saveClipboardImageAsTempFile.mockResolvedValue(IMAGE_PATH)
    const activeElementAtDispatch = document.activeElement
    focusOtherInput()
    await createPreviewClipboardPaster({
      ptyId: 'pty-1',
      container,
      getTerminal: () => terminal,
      getTerminalInput: () => terminalInput,
      isDisposed: () => disposed
    })(activeElementAtDispatch, 'keyboard')
    expect(readClipboardText).not.toHaveBeenCalled()
    expect(saveClipboardImageAsTempFile).not.toHaveBeenCalled()
    expect(terminal.input).not.toHaveBeenCalled()
  })

  it.each(['focus', 'disposed', 'connection', 'runtime'] as const)(
    'never saves an image when %s changes during the text read',
    async (change) => {
      terminalInput = {
        hostPlatform: 'linux',
        localWindowsConpty: false,
        windowsShiftEnterEncoding: 'alt-enter',
        ctrlEnterCsiU: false,
        kittyKeyboardAdvertised: true,
        connectionId: 'conn-1',
        runtimeEnvironmentId: 'env-1'
      }
      readClipboardText.mockImplementation(async () => {
        if (change === 'focus') {
          focusOtherInput()
        }
        if (change === 'disposed') {
          disposed = true
        }
        if (terminalInput && change === 'connection') {
          terminalInput = { ...terminalInput, connectionId: 'conn-2' }
        }
        if (terminalInput && change === 'runtime') {
          terminalInput = { ...terminalInput, runtimeEnvironmentId: 'env-2' }
        }
        return ''
      })
      await paste()
      expect(saveClipboardImageAsTempFile).not.toHaveBeenCalled()
      expect(terminal.input).not.toHaveBeenCalled()
    }
  )

  it('drops the paste when the terminal is disposed during the clipboard read', async () => {
    readClipboardText.mockImplementation(async () => {
      disposed = true
      return 'hello'
    })
    await paste()
    expect(terminal.paste).not.toHaveBeenCalled()
    expect(terminal.input).not.toHaveBeenCalled()
  })
})
