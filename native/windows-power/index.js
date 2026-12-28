'use strict'

// Load lazily because non-Windows installs have no addon, including during test collection.
let addon = null
function getAddon() {
  addon ??= require('./build/Release/orca_windows_power.node')
  return addon
}

module.exports = {
  POWER_REQUEST_SYSTEM: 1,
  POWER_REQUEST_DISPLAY: 2,
  POWER_REQUEST_EXECUTION: 4,
  acquirePowerRequest: (reason, types) => getAddon().acquirePowerRequest(reason, types),
  releasePowerRequest: (request) => getAddon().releasePowerRequest(request),
  isModernStandbyCapable: () => getAddon().isModernStandbyCapable(),
  setProcessFullSpeed: (pid, creationTimeMs, enabled) =>
    getAddon().setProcessFullSpeed(pid, creationTimeMs, enabled),
  isProcessFullSpeed: (pid) => getAddon().isProcessFullSpeed(pid),
  // Reads the binding this package resolved, so a build probe tests the binary the app loads.
  hasNativeExport: (name) => typeof getAddon()[name] === 'function'
}
