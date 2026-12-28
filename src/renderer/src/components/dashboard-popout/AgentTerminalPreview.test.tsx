/* eslint-disable max-lines -- Why: This rendered terminal preview suite shares a mounted xterm fixture across sizing, output, and teardown cases. */
// @vitest-environment happy-dom

import '@testing-library/jest-dom/vitest'
import type { ITerminalOptions } from '@xterm/xterm'
import { act, cleanup, render, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TerminalPreviewApi } from '../../../../preload/api/window-ui/dashboard-api'
import type { TerminalPreviewConnectResult } from '../../../../shared/terminal/replay/terminal-preview'

type PreviewTestTerminal = {
  write: ReturnType<typeof vi.fn>
  writeCallbacks: (() => void)[]
  onDataListener: ((data: string) => void) | null
  dispose: ReturnType<typeof vi.fn>
  resize: ReturnType<typeof vi.fn>
  reset: ReturnType<typeof vi.fn>
  paste: ReturnType<typeof vi.fn>
  input: ReturnType<typeof vi.fn>
  scrollToTop: ReturnType<typeof vi.fn>
  scrollToBottom: ReturnType<typeof vi.fn>
  selectAll: ReturnType<typeof vi.fn>
  modes: { bracketedPasteMode: boolean; mouseTrackingMode: string }
  buffer: { active: { cursorY: number; viewportY: number; baseY: number } }
  selectionText: string
  customKeyHandler: ((event: KeyboardEvent) => boolean) | null
}

const terminalHarness = vi.hoisted(() => ({
  instances: new Array<PreviewTestTerminal>(),
  userInputListener: null as (() => void) | null,
  userInputDispose: vi.fn()
}))

const platformState = vi.hoisted(() => ({ value: 'linux' }))
const storeState = vi.hoisted(() => ({
  settings: null,
  keybindings: {} as Record<string, string[]>
}))

const imeHarness = vi.hoisted(() => ({
  forwarders: [] as {
    claimKeyEvent: ReturnType<typeof vi.fn>
    dispose: ReturnType<typeof vi.fn>
    sendInput: (data: string) => void
    getKittyKeyboardFlags: () => number
  }[],
  trackers: [] as { dispose: ReturnType<typeof vi.fn> }[],
  claimResult: false
}))

vi.mock('@xterm/xterm', () => ({
  Terminal: class {
    cols = 80
    rows = 24
    buffer = { active: { cursorY: 0, viewportY: 0, baseY: 0 } }
    writeCallbacks: (() => void)[] = []
    onDataListener: ((data: string) => void) | null = null
    customKeyHandler: ((event: KeyboardEvent) => boolean) | null = null
    selectionText = ''
    write = vi.fn((_data: string, callback?: () => void) => {
      if (callback) {
        this.writeCallbacks.push(callback)
      }
    })
    open = vi.fn()
    focus = vi.fn()
    dispose = vi.fn()
    resize = vi.fn()
    reset = vi.fn()
    modes = { bracketedPasteMode: false, mouseTrackingMode: 'none' }
    paste = vi.fn((data: string) => {
      terminalHarness.userInputListener?.()
      this.onDataListener?.(data)
    })
    input = vi.fn((data: string) => {
      terminalHarness.userInputListener?.()
      this.onDataListener?.(data)
    })
    element = document.createElement('div')
    unicode = { activeVersion: '6', versions: ['6', '11'], register: vi.fn() }
    loadAddon = vi.fn()
    options: ITerminalOptions = {}
    attachCustomWheelEventHandler = vi.fn()
    scrollToTop = vi.fn()
    scrollToBottom = vi.fn()
    selectAll = vi.fn()
    getSelection = vi.fn(() => this.selectionText)
    hasSelection = vi.fn(() => this.selectionText !== '')
    attachCustomKeyEventHandler = vi.fn((handler: (event: KeyboardEvent) => boolean) => {
      this.customKeyHandler = handler
    })
    onData = vi.fn((listener: (data: string) => void) => {
      this.onDataListener = listener
      return { dispose: vi.fn() }
    })

    constructor() {
      terminalHarness.instances.push(this)
    }
  }
}))
vi.mock(import('@/lib/pane-manager/pane-terminal-options'), async (importOriginal) => ({
  ...(await importOriginal()),
  buildDefaultTerminalOptions: () => ({})
}))
vi.mock('../terminal-pane/input/terminal-user-input-signal', () => ({
  subscribeToTerminalUserInput: (_terminal: unknown, listener: () => void) => {
    terminalHarness.userInputListener = listener
    return { dispose: terminalHarness.userInputDispose }
  }
}))
vi.mock('../../hooks/theme/use-system-prefers-dark', () => ({
  useSystemPrefersDark: () => false
}))
vi.mock('../../lib/keyboard/shortcut-platform', () => ({
  getShortcutPlatform: () => platformState.value
}))
vi.mock('../terminal-pane/input/ime/terminal-ime-native-text-forwarder', () => ({
  installTerminalImeNativeTextForwarder: (args: {
    sendInput: (data: string) => void
    getKittyKeyboardFlags?: () => number
  }) => {
    const forwarder = {
      claimKeyEvent: vi.fn(() => imeHarness.claimResult),
      dispose: vi.fn(),
      sendInput: args.sendInput,
      // Read the same live keyboard-mode mirror the real commit forwarder receives.
      getKittyKeyboardFlags: args.getKittyKeyboardFlags ?? ((): number => 0)
    }
    imeHarness.forwarders.push(forwarder)
    return forwarder
  }
}))
vi.mock('../terminal-pane/input/ime/terminal-ime-composition-tracker', () => ({
  installTerminalImeCompositionTracker: () => {
    const tracker = { isActive: () => false, dispose: vi.fn() }
    imeHarness.trackers.push(tracker)
    return tracker
  }
}))
vi.mock('@/store', () => {
  const useAppStore = (selector: (s: typeof storeState) => unknown): unknown => selector(storeState)
  useAppStore.getState = (): typeof storeState => storeState
  useAppStore.subscribe = () => () => undefined
  return { useAppStore }
})

type RemotePreviewSubscription = {
  terminal: string
  callbacks: {
    onSnapshot: (data: string, meta?: { cols?: number; rows?: number; seq?: number }) => void
    onData: (data: string, meta?: { seq?: number }) => void
  }
}
const multiplexerHarness = vi.hoisted(() => {
  const environments: string[] = []
  const subscriptions: RemotePreviewSubscription[] = []
  return { environments, subscriptions, sendInput: vi.fn(() => true), close: vi.fn() }
})
vi.mock(
  '@/runtime/hosted-terminals/streams/registry/remote-runtime-terminal-multiplexer-registry',
  () => ({
    getRemoteRuntimeTerminalMultiplexer: (environmentId: string) => {
      multiplexerHarness.environments.push(environmentId)
      return {
        subscribeTerminal: async (args: RemotePreviewSubscription) => {
          multiplexerHarness.subscriptions.push(args)
          return {
            sendInput: multiplexerHarness.sendInput,
            claimViewport: vi.fn(() => true),
            close: multiplexerHarness.close
          }
        }
      }
    }
  })
)

import { AgentTerminalPreview } from '../dashboard/terminal-preview/AgentTerminalPreview'
import { remoteRuntimeTerminalPreviewApi } from '../dashboard/terminal-preview/transport/remote-runtime-terminal-preview-api'

describe('AgentTerminalPreview', () => {
  const input = vi.fn(async (_ptyId: string, _data: string) => true)
  const fit = vi.fn(async (_ptyId: string, cols: number, rows: number, _surfaceId?: string) => ({
    cols,
    rows
  }))
  const ack = vi.fn(async () => {})
  const unsubscribe = vi.fn(async () => {})
  const connect = vi.fn<TerminalPreviewApi['connect']>()
  const readClipboardText = vi.fn(async () => 'clip-text')
  const writeClipboardText = vi.fn(async () => {})
  const writeTerminalClipboardText = vi.fn(async () => {})
  const dataListeners: ((payload: unknown) => void)[] = []
  // Fans out like the real IPC channel: every mounted preview hears every payload.
  const emitData = (payload: unknown): void => {
    const event = payload as { ptyId: string; surfaceId?: string }
    const surfaceId =
      event.surfaceId ?? connect.mock.calls.findLast(([id]) => id === event.ptyId)?.[1]?.surfaceId
    dataListeners.forEach((listener) => listener({ ...event, surfaceId }))
  }

  beforeEach(() => {
    terminalHarness.instances.length = 0
    terminalHarness.userInputListener = null
    platformState.value = 'linux'
    storeState.keybindings = {}
    imeHarness.forwarders.length = 0
    imeHarness.trackers.length = 0
    imeHarness.claimResult = false
    dataListeners.length = 0
    connect.mockResolvedValue({
      snapshot: { data: '', cols: 80, rows: 24, seq: 1 },
      replay: []
    })
    readClipboardText.mockResolvedValue('clip-text')
    Object.assign(window, {
      api: {
        terminalPreview: {
          connect,
          input,
          fit,
          ack,
          unsubscribe,
          onData: (listener: (payload: unknown) => void) => {
            dataListeners.push(listener)
            return () => dataListeners.splice(dataListeners.indexOf(listener), 1)
          }
        },
        ui: {
          readClipboardText,
          writeClipboardText,
          writeTerminalClipboardText,
          performNativeSelectionAction: vi.fn()
        }
      }
    })
  })

  afterEach(async () => {
    cleanup()
    vi.useRealTimers()
    await remoteRuntimeTerminalPreviewApi.detach(['remote:env-1@@term-7'])
    multiplexerHarness.environments.length = 0
    multiplexerHarness.subscriptions.length = 0
    vi.clearAllMocks()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('routes signaled user input while a live write parses and drops parser replies', async () => {
    render(<AgentTerminalPreview ptyId="pty-1" />)
    await waitFor(() => expect(terminalHarness.instances).toHaveLength(1))
    const terminal = terminalHarness.instances[0]!
    await waitFor(() => expect(terminal.onDataListener).not.toBeNull())

    act(() => {
      emitData({ type: 'data', ptyId: 'pty-1', data: '\x1b[6n', bytes: 4 })
    })
    expect(terminal.write).toHaveBeenCalledWith('\x1b[6n', expect.any(Function))

    act(() => {
      terminalHarness.userInputListener?.()
      terminal.onDataListener?.('k')
      terminal.onDataListener?.('\x1b[1;1R')
    })
    expect(input).toHaveBeenCalledTimes(1)
    expect(input).toHaveBeenCalledWith('pty-1', 'k')

    // The connection's kitty restore write can queue before the live chunk.
    act(() => terminal.writeCallbacks.splice(0).forEach((callback) => callback()))
    expect(ack).toHaveBeenCalledWith('pty-1', 4, expect.any(String))
  })

  it('installs the macOS IME native-text forwarder and lets its claims bypass chord handling', async () => {
    platformState.value = 'darwin'
    render(<AgentTerminalPreview ptyId="pty-1" />)
    await waitFor(() => expect(terminalHarness.instances).toHaveLength(1))
    const terminal = terminalHarness.instances[0]!
    await waitFor(() => expect(terminal.customKeyHandler).not.toBeNull())
    expect(imeHarness.forwarders).toHaveLength(1)
    expect(imeHarness.trackers).toHaveLength(1)

    imeHarness.forwarders[0]!.sendInput('。')
    expect(terminal.input).toHaveBeenCalledOnce()
    expect(input).toHaveBeenCalledOnce()
    expect(input).toHaveBeenCalledWith('pty-1', '。')

    // A claimed native-text key bypasses xterm AND the clipboard chords.
    imeHarness.claimResult = true
    terminal.selectionText = 'selected text'
    const handled = terminal.customKeyHandler!(
      new KeyboardEvent('keydown', { key: 'C', code: 'KeyC', ctrlKey: true, shiftKey: true })
    )
    expect(handled).toBe(false)
    expect(writeClipboardText).not.toHaveBeenCalled()
    expect(writeTerminalClipboardText).not.toHaveBeenCalled()

    // Unclaimed events still reach the chord handling.
    imeHarness.claimResult = false
    const copied = terminal.customKeyHandler!(
      new KeyboardEvent('keydown', { key: 'c', code: 'KeyC', metaKey: true })
    )
    expect(copied).toBe(false)
    expect(writeTerminalClipboardText).toHaveBeenCalledWith('selected text')
    expect(writeClipboardText).not.toHaveBeenCalled()
  })

  it('does not install the IME native-text forwarder on Windows', async () => {
    platformState.value = 'win32'
    render(<AgentTerminalPreview ptyId="pty-1" />)
    await waitFor(() => expect(terminalHarness.instances).toHaveLength(1))
    await waitFor(() => expect(terminalHarness.instances[0]!.customKeyHandler).not.toBeNull())
    expect(imeHarness.forwarders).toHaveLength(0)
    expect(imeHarness.trackers).toHaveLength(0)
  })

  // fcitx4 delivers a single-character pick as the Space/digit keypress's text (#28213).
  it('installs the IME native-text forwarder on desktop Linux', async () => {
    platformState.value = 'linux'
    render(<AgentTerminalPreview ptyId="pty-1" />)
    await waitFor(() => expect(imeHarness.forwarders).toHaveLength(1))
  })

  // Assert the forwarder receives live snapshot-seeded flags; replay ordering is covered in preview-terminal-snapshot-replay.test.ts.
  it('hands the forwarder the live mirror seeded from the snapshot flags', async () => {
    platformState.value = 'darwin'
    connect.mockResolvedValue({
      snapshot: { data: '', cols: 80, rows: 24, seq: 1, kittyKeyboardFlags: 8 },
      replay: []
    })
    render(<AgentTerminalPreview ptyId="pty-1" />)
    await waitFor(() => expect(imeHarness.forwarders).toHaveLength(1))
    await waitFor(() => expect(imeHarness.forwarders[0]!.getKittyKeyboardFlags()).toBe(8))
    // The popout xterm gets the same flags, so its encoder agrees with the mirror.
    expect(terminalHarness.instances[0]!.write).toHaveBeenCalledWith(
      '\x1b[<99u\x1b[=8u',
      expect.any(Function)
    )

    // Live output keeps advancing the same mirror the forwarder reads.
    act(() => {
      emitData({ type: 'data', ptyId: 'pty-1', data: '\x1b[<u', bytes: 4 })
    })
    expect(imeHarness.forwarders[0]!.getKittyKeyboardFlags()).toBe(0)
  })

  it('disposes the IME bridge on unmount', async () => {
    platformState.value = 'darwin'
    const view = render(<AgentTerminalPreview ptyId="pty-1" />)
    await waitFor(() => expect(imeHarness.forwarders).toHaveLength(1))
    view.unmount()
    expect(imeHarness.forwarders[0]!.dispose).toHaveBeenCalledTimes(1)
    expect(imeHarness.trackers[0]!.dispose).toHaveBeenCalledTimes(1)
  })

  it('disposes the IME bridge once when the PTY disappears', async () => {
    platformState.value = 'darwin'
    connect.mockResolvedValueOnce({
      snapshot: { data: '', cols: 80, rows: 24, seq: 1 },
      replay: []
    })
    connect.mockResolvedValueOnce({ snapshot: null, replay: [], liveness: 'exited' })
    const onPtyGone = vi.fn()
    const view = render(<AgentTerminalPreview ptyId="pty-1" onPtyGone={onPtyGone} />)
    await waitFor(() => expect(imeHarness.forwarders).toHaveLength(1))

    act(() => emitData({ type: 'resync', ptyId: 'pty-1' }))
    await waitFor(() => expect(imeHarness.forwarders[0]!.dispose).toHaveBeenCalledOnce())
    expect(imeHarness.trackers[0]!.dispose).toHaveBeenCalledOnce()
    expect(onPtyGone).toHaveBeenCalledOnce()

    view.unmount()
    expect(imeHarness.forwarders[0]!.dispose).toHaveBeenCalledOnce()
    expect(imeHarness.trackers[0]!.dispose).toHaveBeenCalledOnce()
  })

  it('copies the terminal selection on the copy chord and blocks xterm handling', async () => {
    render(<AgentTerminalPreview ptyId="pty-1" />)
    await waitFor(() => expect(terminalHarness.instances).toHaveLength(1))
    const terminal = terminalHarness.instances[0]!
    await waitFor(() => expect(terminal.customKeyHandler).not.toBeNull())

    terminal.selectionText = 'selected text'
    const keydown = new KeyboardEvent('keydown', {
      key: 'C',
      code: 'KeyC',
      ctrlKey: true,
      shiftKey: true,
      cancelable: true
    })
    const handled = terminal.customKeyHandler!(keydown)
    const keyupHandled = terminal.customKeyHandler!(
      new KeyboardEvent('keyup', { key: 'C', code: 'KeyC', ctrlKey: true, shiftKey: true })
    )
    expect(handled).toBe(false)
    expect(keyupHandled).toBe(false)
    expect(keydown.defaultPrevented).toBe(true)
    expect(writeTerminalClipboardText).toHaveBeenCalledWith('selected text')
    expect(writeClipboardText).not.toHaveBeenCalled()
  })

  it('keeps an empty copy chord from leaking terminal input', async () => {
    render(<AgentTerminalPreview ptyId="pty-1" />)
    await waitFor(() => expect(terminalHarness.instances).toHaveLength(1))
    const terminal = terminalHarness.instances[0]!
    await waitFor(() => expect(terminal.customKeyHandler).not.toBeNull())

    const handled = terminal.customKeyHandler!(
      new KeyboardEvent('keydown', { key: 'C', code: 'KeyC', ctrlKey: true, shiftKey: true })
    )
    expect(handled).toBe(false)
    expect(writeTerminalClipboardText).not.toHaveBeenCalled()
  })

  it('leaves bare Ctrl+C available to the terminal without a selection', async () => {
    render(<AgentTerminalPreview ptyId="pty-1" />)
    await waitFor(() => expect(terminalHarness.instances).toHaveLength(1))
    const terminal = terminalHarness.instances[0]!
    await waitFor(() => expect(terminal.customKeyHandler).not.toBeNull())

    const handled = terminal.customKeyHandler!(
      new KeyboardEvent('keydown', { key: 'c', code: 'KeyC', ctrlKey: true })
    )
    expect(handled).toBe(true)
    expect(writeTerminalClipboardText).not.toHaveBeenCalled()
  })

  it('hands unselected Cmd+C to a kitty app and copies a selection instead', async () => {
    platformState.value = 'darwin'
    render(<AgentTerminalPreview ptyId="pty-1" />)
    await waitFor(() => expect(terminalHarness.instances).toHaveLength(1))
    const terminal = terminalHarness.instances[0]!
    await waitFor(() => expect(terminal.customKeyHandler).not.toBeNull())
    const cmdC = (type: string): KeyboardEvent =>
      new KeyboardEvent(type, { key: 'c', code: 'KeyC', metaKey: true, cancelable: true })

    // A plain shell's unselected Cmd+C sends nothing.
    expect(terminal.customKeyHandler!(cmdC('keydown'))).toBe(false)
    expect(terminal.customKeyHandler!(cmdC('keyup'))).toBe(false)

    act(() => {
      emitData?.({ type: 'data', ptyId: 'pty-1', data: '\x1b[>1u', bytes: 5 })
    })
    expect(terminal.customKeyHandler!(cmdC('keydown'))).toBe(true)
    expect(terminal.customKeyHandler!(cmdC('keyup'))).toBe(true)

    // A highlight of blank cells copies no text but is still Orca's selection, as in the pane.
    Object.assign(terminal, { hasSelection: () => true })
    expect(terminal.customKeyHandler!(cmdC('keydown'))).toBe(false)
    expect(terminal.customKeyHandler!(cmdC('keyup'))).toBe(false)
    expect(writeTerminalClipboardText).not.toHaveBeenCalled()

    terminal.selectionText = 'selected text'
    expect(terminal.customKeyHandler!(cmdC('keydown'))).toBe(false)
    expect(terminal.customKeyHandler!(cmdC('keyup'))).toBe(false)
    expect(writeTerminalClipboardText).toHaveBeenCalledWith('selected text')
  })

  it('selects all terminal text on Cmd+A and blocks xterm handling', async () => {
    platformState.value = 'darwin'
    render(<AgentTerminalPreview ptyId="pty-1" />)
    await waitFor(() => expect(terminalHarness.instances).toHaveLength(1))
    const terminal = terminalHarness.instances[0]!
    await waitFor(() => expect(terminal.customKeyHandler).not.toBeNull())

    const keydown = new KeyboardEvent('keydown', {
      key: 'a',
      code: 'KeyA',
      metaKey: true,
      cancelable: true
    })
    expect(terminal.customKeyHandler!(keydown)).toBe(false)
    expect(keydown.defaultPrevented).toBe(true)

    const repeat = new KeyboardEvent('keydown', {
      key: 'a',
      code: 'KeyA',
      metaKey: true,
      repeat: true,
      cancelable: true
    })
    expect(terminal.customKeyHandler!(repeat)).toBe(false)
    expect(repeat.defaultPrevented).toBe(true)
    expect(terminal.selectAll).toHaveBeenCalledOnce()
  })

  it('sends the word-kill byte on Ctrl+Backspace and blocks xterm handling', async () => {
    render(<AgentTerminalPreview ptyId="pty-1" />)
    await waitFor(() => expect(terminalHarness.instances).toHaveLength(1))
    const terminal = terminalHarness.instances[0]!
    await waitFor(() => expect(terminal.customKeyHandler).not.toBeNull())

    const keydown = new KeyboardEvent('keydown', {
      key: 'Backspace',
      code: 'Backspace',
      ctrlKey: true,
      cancelable: true
    })
    const handled = terminal.customKeyHandler!(keydown)

    expect(handled).toBe(false)
    expect(keydown.defaultPrevented).toBe(true)
    expect(terminal.input).toHaveBeenCalledWith('\x17')
    await waitFor(() => expect(input).toHaveBeenCalledWith('pty-1', '\x17'))
  })

  it('swallows a pane-scoped chord instead of leaking its control byte to the agent', async () => {
    render(<AgentTerminalPreview ptyId="pty-1" />)
    await waitFor(() => expect(terminalHarness.instances).toHaveLength(1))
    const terminal = terminalHarness.instances[0]!
    await waitFor(() => expect(terminal.customKeyHandler).not.toBeNull())

    // Ctrl+Shift+D splits a pane on Linux; xterm would otherwise send Ctrl+D.
    const keydown = new KeyboardEvent('keydown', {
      key: 'D',
      code: 'KeyD',
      ctrlKey: true,
      shiftKey: true,
      cancelable: true
    })
    const handled = terminal.customKeyHandler!(keydown)

    expect(handled).toBe(false)
    expect(keydown.defaultPrevented).toBe(true)
    expect(terminal.input).not.toHaveBeenCalled()
    expect(input).not.toHaveBeenCalled()
  })

  it('dismisses the hosting dialog on the pane-close chord', async () => {
    const onRequestClose = vi.fn()
    render(<AgentTerminalPreview ptyId="pty-1" onRequestClose={onRequestClose} />)
    await waitFor(() => expect(terminalHarness.instances).toHaveLength(1))
    const terminal = terminalHarness.instances[0]!
    await waitFor(() => expect(terminal.customKeyHandler).not.toBeNull())

    const keydown = new KeyboardEvent('keydown', {
      key: 'w',
      code: 'KeyW',
      ctrlKey: true,
      cancelable: true
    })
    expect(terminal.customKeyHandler!(keydown)).toBe(false)
    expect(keydown.defaultPrevented).toBe(true)
    expect(onRequestClose).toHaveBeenCalledOnce()
    expect(input).not.toHaveBeenCalled()
  })

  it('keeps a native input-source chord from inserting text into the preview', async () => {
    storeState.keybindings = { 'terminal.switchInputSource': ['Shift+Space'] }
    const view = render(<AgentTerminalPreview ptyId="pty-1" />)
    await waitFor(() => expect(terminalHarness.instances).toHaveLength(1))
    const terminal = terminalHarness.instances[0]!
    await waitFor(() => expect(terminal.customKeyHandler).not.toBeNull())

    const keydown = new KeyboardEvent('keydown', {
      key: ' ',
      code: 'Space',
      shiftKey: true,
      bubbles: true,
      cancelable: true
    })
    expect(terminal.customKeyHandler!(keydown)).toBe(false)
    expect(keydown.defaultPrevented).toBe(false)

    const keypress = new KeyboardEvent('keypress', {
      key: ' ',
      bubbles: true,
      cancelable: true
    })
    window.dispatchEvent(keypress)
    expect(keypress.defaultPrevented).toBe(true)

    const beforeInput = new InputEvent('beforeinput', {
      data: ' ',
      inputType: 'insertText',
      bubbles: true,
      cancelable: true
    })
    window.dispatchEvent(beforeInput)
    expect(beforeInput.defaultPrevented).toBe(true)

    window.dispatchEvent(new KeyboardEvent('keyup', { key: ' ', code: 'Space', bubbles: true }))
    const unarmedBeforeInput = new InputEvent('beforeinput', {
      data: ' ',
      inputType: 'insertText',
      bubbles: true,
      cancelable: true
    })
    window.dispatchEvent(unarmedBeforeInput)
    expect(unarmedBeforeInput.defaultPrevented).toBe(false)
    expect(terminal.input).not.toHaveBeenCalled()
    expect(input).not.toHaveBeenCalled()

    view.unmount()
  })

  it('defers Option chords to xterm once the TUI negotiates kitty keyboard mode', async () => {
    render(<AgentTerminalPreview ptyId="pty-1" />)
    await waitFor(() => expect(terminalHarness.instances).toHaveLength(1))
    const terminal = terminalHarness.instances[0]!
    await waitFor(() => expect(terminal.customKeyHandler).not.toBeNull())

    const altBackspace = (): KeyboardEvent =>
      new KeyboardEvent('keydown', { key: 'Backspace', code: 'Backspace', altKey: true })
    expect(terminal.customKeyHandler!(altBackspace())).toBe(false)
    expect(terminal.input).toHaveBeenCalledWith('\x1b\x7f')

    // The agent's TUI pushes kitty flags (CSI > 1 u) on the live stream.
    act(() => {
      emitData({ type: 'data', ptyId: 'pty-1', data: '\x1b[>1u', bytes: 5 })
    })
    terminal.input.mockClear()

    expect(terminal.customKeyHandler!(altBackspace())).toBe(true)
    expect(terminal.input).not.toHaveBeenCalled()
  })

  // Snapshot replay can redeliver a kitty push; it must not leave stale flags after the TUI’s single pop.
  it('does not let a redelivered kitty push outlive the TUI pop', async () => {
    connect.mockResolvedValueOnce({
      snapshot: { data: '\x1b[>1u', cols: 80, rows: 24, seq: 1 },
      replay: [{ data: '\x1b[>1u', mode: 'replay' }]
    })
    render(<AgentTerminalPreview ptyId="pty-1" />)
    await waitFor(() => expect(terminalHarness.instances).toHaveLength(1))
    const terminal = terminalHarness.instances[0]!
    await waitFor(() => expect(terminal.customKeyHandler).not.toBeNull())

    const altBackspace = (): KeyboardEvent =>
      new KeyboardEvent('keydown', { key: 'Backspace', code: 'Backspace', altKey: true })
    expect(terminal.customKeyHandler!(altBackspace())).toBe(true)

    // The TUI exits and pops once on the live stream.
    act(() => {
      emitData({ type: 'data', ptyId: 'pty-1', data: '\x1b[<u', bytes: 4 })
    })

    expect(terminal.customKeyHandler!(altBackspace())).toBe(false)
    expect(terminal.input).toHaveBeenCalledWith('\x1b\x7f')
  })

  it('scrolls the viewport on the macOS scrollback chord', async () => {
    platformState.value = 'darwin'
    render(<AgentTerminalPreview ptyId="pty-1" />)
    await waitFor(() => expect(terminalHarness.instances).toHaveLength(1))
    const terminal = terminalHarness.instances[0]!
    await waitFor(() => expect(terminal.customKeyHandler).not.toBeNull())

    const handled = terminal.customKeyHandler!(
      new KeyboardEvent('keydown', { key: 'ArrowUp', code: 'ArrowUp', metaKey: true })
    )

    expect(handled).toBe(false)
    expect(terminal.scrollToTop).toHaveBeenCalled()
    expect(terminal.input).not.toHaveBeenCalled()
  })

  it('leaves an unmodified Backspace to xterm', async () => {
    render(<AgentTerminalPreview ptyId="pty-1" />)
    await waitFor(() => expect(terminalHarness.instances).toHaveLength(1))
    const terminal = terminalHarness.instances[0]!
    await waitFor(() => expect(terminal.customKeyHandler).not.toBeNull())

    const handled = terminal.customKeyHandler!(
      new KeyboardEvent('keydown', { key: 'Backspace', code: 'Backspace', cancelable: true })
    )

    expect(handled).toBe(true)
    expect(terminal.input).not.toHaveBeenCalled()
  })

  it('keeps the existing terminal visible while a resync snapshot is captured', async () => {
    let resolveRefresh!: (value: TerminalPreviewConnectResult) => void
    connect
      .mockResolvedValueOnce({
        snapshot: { data: 'first', cols: 80, rows: 24, seq: 1 },
        replay: []
      })
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveRefresh = resolve
          })
      )
    const view = render(<AgentTerminalPreview ptyId="pty-1" />)
    await waitFor(() => expect(terminalHarness.instances).toHaveLength(1))
    const terminal = terminalHarness.instances[0]!

    act(() => emitData({ type: 'resync', ptyId: 'pty-1' }))
    await waitFor(() => expect(connect).toHaveBeenCalledTimes(2))
    expect(terminalHarness.instances).toHaveLength(1)
    expect(terminal.dispose).not.toHaveBeenCalled()
    expect(terminal.reset).not.toHaveBeenCalled()
    expect(view.queryByText(/No preview available/)).not.toBeInTheDocument()

    await act(async () => {
      resolveRefresh({
        snapshot: { data: 'second', cols: 100, rows: 30, seq: 2 },
        replay: []
      })
    })
    await waitFor(() => expect(terminal.reset).toHaveBeenCalledTimes(1))
    expect(terminal.resize).toHaveBeenCalledWith(100, 30)
    expect(terminalHarness.instances).toHaveLength(1)
    expect(terminal.dispose).not.toHaveBeenCalled()
    expect(view.queryByText(/No preview available/)).not.toBeInTheDocument()
  })

  it('disposes a stale terminal when resync confirms the pty is gone', async () => {
    connect
      .mockResolvedValueOnce({
        snapshot: { data: 'first', cols: 80, rows: 24, seq: 1 },
        replay: []
      })
      .mockResolvedValueOnce({ snapshot: null, replay: [], liveness: 'exited' })
    const view = render(<AgentTerminalPreview ptyId="pty-1" />)
    await waitFor(() => expect(terminalHarness.instances).toHaveLength(1))
    const terminal = terminalHarness.instances[0]!

    act(() => emitData({ type: 'resync', ptyId: 'pty-1' }))

    await waitFor(() => expect(view.getByText(/No preview available/)).toBeInTheDocument())
    expect(terminal.dispose).toHaveBeenCalledTimes(1)
    expect(terminalHarness.userInputDispose).toHaveBeenCalledTimes(1)
    expect(unsubscribe).toHaveBeenCalledWith('pty-1', expect.any(String))
  })

  it('does not claim a remote pane closed when no snapshot can exist for it', async () => {
    connect.mockResolvedValueOnce({ snapshot: null, replay: [] })
    const view = render(<AgentTerminalPreview ptyId="ssh:devbox@@pty-3" />)

    await waitFor(() => expect(view.getByText(/Preview unavailable. Retrying/)).toBeInTheDocument())
    expect(view.queryByText(/pane has closed/)).not.toBeInTheDocument()
  })

  it('connects a replacement pty after the previous pty was gone', async () => {
    vi.useFakeTimers()
    connect.mockImplementation(async (id: string) =>
      id === 'pty-live'
        ? { snapshot: { data: 'replacement', cols: 80, rows: 24, seq: 1 }, replay: [] }
        : { snapshot: null, replay: [], liveness: 'exited' }
    )
    const view = render(<AgentTerminalPreview ptyId="pty-gone" />)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    // Why: the gone-pty notice is the shared unavailable message (terminalPreviewUnavailableMessage).
    expect(view.getByText(/No preview available/)).toBeInTheDocument()

    view.rerender(<AgentTerminalPreview ptyId="pty-live" />)

    await vi.waitFor(() => expect(terminalHarness.instances).toHaveLength(1))
    expect(connect).toHaveBeenLastCalledWith('pty-live', {
      scrollbackRows: 24,
      surfaceId: expect.any(String)
    })
    expect(view.queryByText(/No preview available/)).not.toBeInTheDocument()
  })

  it('veils the terminal across a resync repaint and lifts it once the replay lands', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) =>
      window.setTimeout(() => cb(0), 16)
    )
    let resolveRefresh!: (value: {
      snapshot: { data: string; cols: number; rows: number; seq: number }
      replay: never[]
    }) => void
    connect
      .mockResolvedValueOnce({
        snapshot: { data: 'first', cols: 80, rows: 24, seq: 1 },
        replay: []
      })
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveRefresh = resolve
          })
      )
    const view = render(<AgentTerminalPreview ptyId="pty-1" />)
    await vi.waitFor(() => expect(terminalHarness.instances).toHaveLength(1))
    const terminal = terminalHarness.instances[0]!
    await act(async () => {
      terminal.writeCallbacks.splice(0).forEach((cb) => cb())
      await vi.advanceTimersByTimeAsync(32)
    })
    expect(view.getByTestId('preview-phase-veil').dataset.visible).toBe('false')

    const host = view.container.querySelector<HTMLElement>('.origin-bottom-left')!
    const box = host.parentElement!
    Object.defineProperty(box, 'clientWidth', { configurable: true, value: 900 })
    Object.defineProperty(box, 'clientHeight', { configurable: true, value: 480 })
    // 80×24 grid rendered at 800×384 → 10×16 cells → the box holds 90×30.
    const screen = document.createElement('div')
    screen.className = 'xterm-screen'
    Object.defineProperty(screen, 'offsetWidth', { configurable: true, value: 800 })
    Object.defineProperty(screen, 'offsetHeight', { configurable: true, value: 384 })
    host.appendChild(screen)

    await vi.advanceTimersByTimeAsync(200)
    // Why: the grid claim's fit carries the surface id as its fourth argument.
    expect(fit).toHaveBeenCalledTimes(1)
    expect(fit).toHaveBeenCalledWith('pty-1', 90, 30, expect.any(String))

    // Unchanged target geometry must not reclaim the grid on reconnect and fight the host.
    act(() => emitData({ type: 'resync', ptyId: 'pty-1' }))
    await vi.waitFor(() => expect(connect).toHaveBeenCalledTimes(2))
    await act(async () => {
      resolveRefresh({ snapshot: { data: 'second', cols: 100, rows: 30, seq: 2 }, replay: [] })
    })
    // The veil goes up before the reset, and only after the anti-flicker delay.
    expect(terminal.reset).toHaveBeenCalledTimes(1)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100)
    })
    expect(view.getByTestId('preview-phase-veil').dataset.visible).toBe('true')

    await act(async () => {
      terminal.writeCallbacks.splice(0).forEach((cb) => cb())
      await vi.advanceTimersByTimeAsync(32)
    })
    expect(view.getByTestId('preview-phase-veil').dataset.visible).toBe('false')
  })

  it('leaves wheel routing to xterm and the surrounding surface', async () => {
    const view = render(<AgentTerminalPreview ptyId="pty-1" />)
    await waitFor(() => expect(terminalHarness.instances).toHaveLength(1))
    const host = view.container.querySelector<HTMLElement>('.origin-bottom-left')!

    const wheel = new WheelEvent('wheel', { deltaY: 40, bubbles: true, cancelable: true })
    host.dispatchEvent(wheel)

    expect(wheel.defaultPrevented).toBe(false)
  })

  it('keeps two surfaces on the same pty in one window on separate streams', async () => {
    connect.mockImplementation(async (_ptyId: string, opts?: { surfaceId?: string }) => ({
      snapshot: { data: `for ${opts?.surfaceId}`, cols: 80, rows: 24, seq: 1 },
      replay: []
    }))
    render(
      <>
        <AgentTerminalPreview ptyId="pty-1" />
        <AgentTerminalPreview ptyId="pty-1" />
      </>
    )
    await waitFor(() => expect(terminalHarness.instances).toHaveLength(2))
    const [first, second] = terminalHarness.instances
    if (!first || !second) {
      throw new Error('Expected two terminal preview fixtures')
    }
    const surfaceIds = connect.mock.calls.map((call) => call[1]?.surfaceId)
    expect(surfaceIds).toHaveLength(2)
    expect(surfaceIds[0]).not.toBe(surfaceIds[1])
    // A grid card and the dialog it opens are distinct surfaces on main.
    await waitFor(() =>
      expect(first.write).toHaveBeenCalledWith(`for ${surfaceIds[0]}`, expect.any(Function))
    )
    await waitFor(() =>
      expect(second.write).toHaveBeenCalledWith(`for ${surfaceIds[1]}`, expect.any(Function))
    )
    first.write.mockClear()
    second.write.mockClear()
    // Drop the replay writes' callbacks so the next shift() is the live write's.
    first.writeCallbacks.length = 0

    act(() => {
      emitData({
        type: 'data',
        ptyId: 'pty-1',
        data: 'only-first',
        bytes: 10,
        surfaceId: surfaceIds[0]
      })
    })
    expect(first.write).toHaveBeenCalledWith('only-first', expect.any(Function))
    expect(second.write).not.toHaveBeenCalled()
    act(() => first.writeCallbacks.shift()?.())
    expect(ack).toHaveBeenCalledWith('pty-1', 10, surfaceIds[0])

    act(() => emitData({ type: 'resync', ptyId: 'pty-1', surfaceId: surfaceIds[1] }))
    await waitFor(() => expect(connect).toHaveBeenCalledTimes(3))
    expect(connect).toHaveBeenLastCalledWith('pty-1', {
      scrollbackRows: 24,
      surfaceId: surfaceIds[1]
    })
  })

  it('delays repeated capture after an overflow and cancels the retry on unmount', async () => {
    vi.useFakeTimers()
    connect.mockResolvedValue({
      snapshot: { data: 'screen', cols: 80, rows: 24, seq: 1 },
      replay: [],
      resyncRequired: true
    })
    const view = render(<AgentTerminalPreview ptyId="pty-1" />)
    await vi.waitFor(() => expect(terminalHarness.instances).toHaveLength(1))
    const terminal = terminalHarness.instances[0]!
    expect(connect).toHaveBeenCalledTimes(1)

    act(() => terminal.writeCallbacks.splice(0).forEach((callback) => callback()))
    await vi.advanceTimersByTimeAsync(149)
    expect(connect).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(connect).toHaveBeenCalledTimes(2)

    act(() => terminal.writeCallbacks.splice(0).forEach((callback) => callback()))
    view.unmount()
    await vi.advanceTimersByTimeAsync(150)
    expect(connect).toHaveBeenCalledTimes(2)
  })

  it("previews a paired host's pane from that host, not this app's main process", async () => {
    render(<AgentTerminalPreview ptyId="remote:env-1@@term-7" />)

    await waitFor(() => expect(multiplexerHarness.subscriptions).toHaveLength(1))
    expect(multiplexerHarness.environments).toEqual(['env-1'])
    expect(multiplexerHarness.subscriptions[0]!.terminal).toBe('term-7')
    expect(connect).not.toHaveBeenCalled()

    act(() =>
      multiplexerHarness.subscriptions[0]!.callbacks.onSnapshot('agent screen', {
        cols: 100,
        rows: 30,
        seq: 5
      })
    )
    await waitFor(() => expect(terminalHarness.instances).toHaveLength(1))
    const terminal = terminalHarness.instances[0]!
    expect(terminal.write).toHaveBeenCalledWith('agent screen', expect.any(Function))

    act(() => multiplexerHarness.subscriptions[0]!.callbacks.onData('live', { seq: 9 }))
    expect(terminal.write).toHaveBeenCalledWith('live', expect.any(Function))
    act(() => {
      terminalHarness.userInputListener?.()
      terminal.onDataListener?.('y')
    })
    expect(multiplexerHarness.sendInput).toHaveBeenCalledWith('y')
  })

  it('shows the unavailable message instead of a blank dialog when the bridge is missing', async () => {
    // The web client's fallback proxy resolves every missing bridge call to undefined.
    Object.assign(window.api.terminalPreview, { connect: async () => undefined })
    vi.useFakeTimers()
    const view = render(<AgentTerminalPreview ptyId="pty-1" />)

    try {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(30_000)
      })
      expect(view.getByText(/Preview unavailable. Retrying/)).toBeInTheDocument()
    } finally {
      view.unmount()
      vi.useRealTimers()
    }
  })
})
