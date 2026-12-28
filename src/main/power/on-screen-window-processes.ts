import { app, BrowserWindow } from 'electron'

/** Orca's main, GPU and window processes while a window is on screen; empty when none is. */
export function readOwnInteractiveProcessPids(): number[] {
  const pids: number[] = []
  try {
    for (const window of BrowserWindow.getAllWindows()) {
      if (window.isDestroyed() || window.webContents.isDestroyed()) {
        continue
      }
      if (!window.isVisible() || window.isMinimized()) {
        continue
      }
      const pid = window.webContents.getOSProcessId()
      if (pid > 0) {
        pids.push(pid)
      }
    }
    // Why: with nothing on screen, Windows may slow Orca's own processes to save battery.
    if (pids.length === 0) {
      return []
    }
    for (const metric of app.getAppMetrics()) {
      if (metric.type === 'GPU') {
        pids.push(metric.pid)
      }
    }
  } catch {
    // Electron state can be unavailable during teardown.
  }
  return pids.length > 0 ? [process.pid, ...pids] : []
}

export function subscribeBrowserWindowFocus(listener: () => void): () => void {
  app.on('browser-window-focus', listener)
  return () => {
    app.off('browser-window-focus', listener)
  }
}
