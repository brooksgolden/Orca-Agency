import { afterEach, expect, it, vi } from 'vitest'
import { HeadlessEmulator } from '../daemon/emulation/headless-emulator'
import { OrcaRuntimeService } from './orca-runtime'

const PTY_ID = 'pty-hydration-owner'
const SIZE = { cols: 80, rows: 24 }
const RETIRED_SNAPSHOT = { data: 'RETIRED-SEED', lastTitle: 'Codex working', ...SIZE }
const EMPTY_RETAINED_STATE = { model: false, hydration: undefined }

class HydrationRuntime extends OrcaRuntimeService {
  model() {
    const model = this.headlessTerminals.get(PTY_ID)
    if (!model) {
      throw new Error('Expected headless model')
    }
    return model
  }
  retainedState() {
    return {
      model: this.headlessTerminals.has(PTY_ID),
      hydration: this.headlessHydrationState.get(PTY_ID)
    }
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: Error) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}
function makeDeferred() {
  const gate = deferred<void>()
  return { ...gate, resolve: () => gate.resolve(undefined) }
}
const runtimes: HydrationRuntime[] = []
function createHydrationRuntime() {
  const runtime = new HydrationRuntime()
  runtime.registerPty(PTY_ID, 'repo::/worktree')
  runtimes.push(runtime)
  return runtime
}
function retire(runtime: HydrationRuntime) {
  return runtime.onPtyExit(PTY_ID, 0, undefined, { providerExitObserved: true })
}
afterEach(async () => {
  for (const runtime of runtimes.splice(0)) {
    await retire(runtime)
  }
  vi.restoreAllMocks()
})

type Snapshot = typeof RETIRED_SNAPSHOT | null

function prepare() {
  const runtime = createHydrationRuntime()
  const snapshot = deferred<Snapshot>()
  const serialize = vi.fn(() => snapshot.promise)
  const write = vi.fn(() => true)
  runtime.setPtyController({
    write,
    kill: () => true,
    getForegroundProcess: async () => null,
    getSize: () => SIZE,
    hasRendererSerializer: () => true,
    serializeBuffer: serialize
  })
  return { runtime, snapshot, serialize, write }
}

it.each(['success', 'null', 'reject'] as const)(
  'settles current renderer hydration after %s and preserves queued live bytes',
  async (outcome) => {
    const { runtime, snapshot } = prepare()
    runtime.onPtyData(PTY_ID, 'CURRENT-LIVE', 1)
    const current = runtime.model()
    if (outcome === 'reject') {
      snapshot.reject(new Error('Renderer unavailable'))
    } else {
      snapshot.resolve(outcome === 'success' ? RETIRED_SNAPSHOT : null)
    }
    await current.writeChain
    expect(runtime.retainedState().hydration).toBe(
      outcome === 'success' ? 'done' : 'awaiting-serializer'
    )
    expect(current.emulator.getVisibleLines().join('\n')).toContain('CURRENT-LIVE')
    expect(current.emulator.getVisibleLines().join('\n').includes('RETIRED-SEED')).toBe(
      outcome === 'success'
    )
  }
)

it('keeps live query forwarding with the committed emulator while replayed queries stay silent', async () => {
  const { runtime, snapshot, write } = prepare()
  runtime.onPtyData(PTY_ID, 'LIVE', 1)
  snapshot.resolve({ ...RETIRED_SNAPSHOT, data: 'SEED\x1b[6n' })
  await runtime.model().writeChain
  expect(write).not.toHaveBeenCalled()
  await runtime.model().emulator.write('\x1b[6n', { forwardQueryReplies: true })
  expect(write).toHaveBeenCalledExactlyOnceWith(PTY_ID, '\x1b[1;9R', 'query-reply')
})

it('skips late title and completion bookkeeping after disposal during the seed write', async () => {
  const { runtime, snapshot, serialize } = prepare()
  runtime.onPtyData(PTY_ID, 'queued-live', 1)
  const old = runtime.model()
  const started = makeDeferred()
  const release = makeDeferred()
  const write = vi.spyOn(HeadlessEmulator.prototype, 'write').mockImplementationOnce(async () => {
    started.resolve()
    await release.promise
  })
  await vi.waitFor(() => expect(serialize).toHaveBeenCalledOnce())
  snapshot.resolve(RETIRED_SNAPSHOT)
  await started.promise
  const candidate = write.mock.contexts[0]
  if (!(candidate instanceof HeadlessEmulator)) {
    throw new Error('Expected a staged headless emulator')
  }
  expect(candidate).not.toBe(old.emulator)
  const dispose = vi.spyOn(candidate, 'dispose')
  const retired = retire(runtime)
  release.resolve()
  await retired
  await old.writeChain
  expect(dispose).toHaveBeenCalledOnce()
  expect(runtime.retainedState()).toEqual(EMPTY_RETAINED_STATE)
})
