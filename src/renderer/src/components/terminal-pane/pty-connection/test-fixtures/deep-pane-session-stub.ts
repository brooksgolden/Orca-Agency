/**
 * A session-bag stand-in whose unnamed members resolve to further stand-ins, so a
 * production path can read nested members (e.g. `deps.paneTransportsRef.current`)
 * without one fixture per field. Named values and assignments are kept, so an
 * install function that writes a session field reads its own value back.
 * Why: paneSessionStub returns a bare vi.fn for unnamed members, which breaks on
 * nested reads such as `transport.getRecoveryState().phase` or `terminal.cols`.
 */
/** A stand-in whose every member, and every call, resolves to another stand-in. */
export type DeepPaneStub = {
  (...args: unknown[]): DeepPaneStub
  [key: string]: DeepPaneStub
}

export function deepPaneSessionStub(values: Record<PropertyKey, unknown>): DeepPaneStub {
  const children = new Map<PropertyKey, DeepPaneStub>()
  return new Proxy(() => undefined, {
    get: (_target, key) => {
      if (Object.hasOwn(values, key)) {
        return values[key]
      }
      if (key === 'then' || typeof key === 'symbol' || key === 'toJSON') {
        return undefined
      }
      let child = children.get(key)
      if (!child) {
        child = deepPaneSessionStub({})
        children.set(key, child)
      }
      return child
    },
    set: (_target, key, value) => {
      values[key] = value
      return true
    },
    apply: () => undefined
  }) as unknown as DeepPaneStub
}
