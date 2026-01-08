import process from 'process'

export type ShutdownReason =
  | NodeJS.Signals
  | 'unhandledRejection'
  | 'uncaughtException'

export function startHeartbeat(
  label: string,
  infoProvider?: () => string,
  intervalMs = 30000
): NodeJS.Timeout {
  const logBeat = () => {
    const timestamp = new Date().toISOString()
    const info = infoProvider ? ` | ${infoProvider()}` : ''
    console.log(`[${timestamp}] [${label}] heartbeat${info}`)
  }

  logBeat()
  const handle = setInterval(logBeat, intervalMs)
  if (typeof handle.unref === 'function') {
    handle.unref()
  }
  return handle
}

export function registerProcessHandlers(
  label: string,
  cleanup?: (reason: ShutdownReason) => Promise<void> | void
) {
  let shuttingDown = false

  const runCleanup = async (reason: ShutdownReason, exitCode: number) => {
    if (shuttingDown) return
    shuttingDown = true
    console.log(`[${label}] Shutting down due to ${reason}...`)
    if (cleanup) {
      try {
        await cleanup(reason)
      } catch (error: any) {
        console.error(`[${label}] Cleanup error: ${error?.message || error}`)
      }
    }
    process.exit(exitCode)
  }

  process.on('SIGINT', () => runCleanup('SIGINT', 0))
  process.on('SIGTERM', () => runCleanup('SIGTERM', 0))
  process.on('unhandledRejection', error => {
    console.error(`[${label}] Unhandled rejection:`, error)
    runCleanup('unhandledRejection', 1)
  })
  process.on('uncaughtException', error => {
    console.error(`[${label}] Uncaught exception:`, error)
    runCleanup('uncaughtException', 1)
  })
}
