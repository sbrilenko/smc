import fs from 'fs'
import path from 'path'

const LOG_DIR = process.env.SIGNAL_LOG_DIR || './logs'
const LOG_ENABLED = process.env.SIGNAL_LOG_ENABLED !== 'false'

interface SignalLogEntry {
  timestamp: string
  symbol: string
  structure: 'swing' | 'internal'
  signal: 'BOS' | 'CHoCH'
  level: 'high' | 'low'
  price: number
  formedTime: string
  currentSpot?: number
  origin: 'analysis' | 'tick'
  extra?: Record<string, any>
}

function ensureLogDir() {
  if (!fs.existsSync(LOG_DIR)) {
    fs.mkdirSync(LOG_DIR, { recursive: true })
  }
}

function getLogFilePath(): string {
  const date = new Date().toISOString().slice(0, 10) // YYYY-MM-DD
  return path.join(LOG_DIR, `signals-${date}.jsonl`)
}

export function logSignal(entry: SignalLogEntry) {
  if (!LOG_ENABLED) return

  try {
    ensureLogDir()
    const logLine = JSON.stringify(entry) + '\n'
    fs.appendFileSync(getLogFilePath(), logLine)
  } catch (error: any) {
    console.error(`[signal-logger] Failed to write log: ${error.message}`)
  }
}

export function logSignalEvent(
  symbol: string,
  event: {
    structure: 'swing' | 'internal'
    signal: 'BOS' | 'CHoCH'
    level: 'high' | 'low'
    price: number
    formedTime: number
    origin: 'analysis' | 'tick'
  },
  currentSpot?: number,
  extra?: Record<string, any>
) {
  logSignal({
    timestamp: new Date().toISOString(),
    symbol,
    structure: event.structure,
    signal: event.signal,
    level: event.level,
    price: event.price,
    formedTime: new Date(event.formedTime).toISOString(),
    currentSpot,
    origin: event.origin,
    extra
  })

  // Also log to console for visibility
  const prefix = event.structure === 'swing' ? 'SWING' : 'INT'
  const arrow = event.level === 'high' ? '↑' : '↓'
  console.log(
    `[signal-log] ${symbol} ${prefix} ${event.signal} ${arrow} @ ${event.price.toFixed(2)} | ` +
    `spot=${currentSpot?.toFixed(2) || 'N/A'} | formed=${new Date(event.formedTime).toISOString()} | origin=${event.origin}`
  )
}

export function logAnalysisState(
  symbol: string,
  state: {
    swingHigh: number
    swingLow: number
    swingTrend: string
    internalHigh: number
    internalLow: number
    internalTrend: string
  },
  currentSpot: number
) {
  if (!LOG_ENABLED) return

  try {
    ensureLogDir()
    const entry = {
      timestamp: new Date().toISOString(),
      type: 'state',
      symbol,
      currentSpot,
      ...state
    }
    fs.appendFileSync(getLogFilePath(), JSON.stringify(entry) + '\n')
  } catch (error: any) {
    // Silently ignore state logging errors
  }
}
