// Id sets the parking pass last dispatched, mirrored in a ref so the next pass can diff them.
export type TerminalParkingDispatchedIdSets = {
  parked: ReadonlySet<string>
  forceParked: ReadonlySet<string>
  evictionExempt: ReadonlySet<string>
}
