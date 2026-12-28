import { setActiveSink } from '../../observability/tracer'

export function installAiVaultServiceTraceSink(): void {
  setActiveSink({
    push: (record) => {
      if (process.connected) {
        // Traces can finish during teardown, so a closed channel must not interrupt the cache flush.
        process.send?.({ type: 'trace', record }, () => {})
      }
    },
    flush() {},
    close() {}
  })
}
