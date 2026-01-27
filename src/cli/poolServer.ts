#!/usr/bin/env node

import http from 'http'
import { BinanceClient } from '../data/binance.js'
import { BinanceKlineStream } from '../data/binanceStream.js'
import { SmartMoneyAnalyzer } from '../core/analyzer.js'
import { StructureWatcher, BreakEvent } from '../core/structureWatcher.js'
import { Candle } from '../types/index.js'
import { AnalysisResult, EqualLevelData } from '../types/structures.js'
import { KafkaService } from '../integrations/kafkaService.js'
import { kafkaConfig } from '../config/kafka.js'
import { ConfirmedStructureMessage, RecheckTaskMessage } from '../types/kafka.js'
import { TelegramService } from '../integrations/telegramService.js'
import { logSignalEvent, logAnalysisState } from '../utils/signalLogger.js'

interface StructureLevel {
  high: number
  highTime: number
  low: number
  lowTime: number
  trend: 'bullish' | 'bearish'
}

interface CandleStats {
  total: number
  firstCandleTime: string
  lastCandleTime: string
  periodDays: number
  highestHigh: number
  highestHighTime: string
  lowestLow: number
  lowestLowTime: string
  avgVolume: number
  totalVolume: number
  priceRange: number
  priceRangePercent: number
}

interface CandleDisplay {
  time: string
  open: number
  high: number
  low: number
  close: number
  volume: number
  isBullish: boolean
}

interface MonitorData {
  symbol: string
  interval: string
  limit: number
  currentPrice: number
  priceChange: number
  priceChangePercent: number
  timestamp: string
  candleStats: CandleStats | null
  swing: StructureLevel & {
    highSignal: string
    lowSignal: string
    distanceToHigh: number
    distanceToLow: number
  }
  internal: StructureLevel & {
    highSignal: string
    lowSignal: string
    distanceToHigh: number
    distanceToLow: number
  }
  alerts: string[]
  lastUpdate: string
}

interface SymbolContext {
  symbol: string
  candles: Candle[]
  stats: CandleStats | null
  recentCandles: CandleDisplay[]
  watcher: StructureWatcher
  snapshot: ReturnType<StructureWatcher['getSnapshot']>
  alerts: string[]
  seenEqualLevels: Set<string>
  equalLevelsInitialized: boolean
  prevPrice: number
  currentPrice: number
  currentData: MonitorData | null
  dedupeMap: Map<string, number>
  lastAnalysis: number
}

interface ParsedArgs {
  symbols: string[]
  interval: string
  limit: number
  checkInterval: number
  port?: number
  useInternalFilter: boolean
}

function notifyTelegram(message: string) {
  if (!TelegramService.isEnabled()) return
  TelegramService.sendMessage(message).catch(err =>
    console.error(`Telegram notify failed: ${err.message}`)
  )
}

function formatDate(time: number): string {
  if (!time) return 'N/A'
  return new Date(time).toISOString().slice(0, 19).replace('T', ' ')
}

function calculateCandleStats(candles: Candle[]): CandleStats {
  if (candles.length === 0) {
    return {
      total: 0,
      firstCandleTime: 'N/A',
      lastCandleTime: 'N/A',
      periodDays: 0,
      highestHigh: 0,
      highestHighTime: 'N/A',
      lowestLow: 0,
      lowestLowTime: 'N/A',
      avgVolume: 0,
      totalVolume: 0,
      priceRange: 0,
      priceRangePercent: 0
    }
  }

  let highestHigh = -Infinity
  let highestHighTime = 0
  let lowestLow = Infinity
  let lowestLowTime = 0
  let totalVolume = 0

  for (const candle of candles) {
    if (candle.high > highestHigh) {
      highestHigh = candle.high
      highestHighTime = candle.time
    }
    if (candle.low < lowestLow) {
      lowestLow = candle.low
      lowestLowTime = candle.time
    }
    totalVolume += candle.volume
  }

  const firstCandle = candles[0]
  const lastCandle = candles[candles.length - 1]
  const periodMs = lastCandle.time - firstCandle.time
  const periodDays = periodMs / (1000 * 60 * 60 * 24)
  const priceRange = highestHigh - lowestLow
  const priceRangePercent = lowestLow > 0 ? (priceRange / lowestLow) * 100 : 0

  return {
    total: candles.length,
    firstCandleTime: formatDate(firstCandle.time),
    lastCandleTime: formatDate(lastCandle.time),
    periodDays: Math.round(periodDays * 10) / 10,
    highestHigh,
    highestHighTime: formatDate(highestHighTime),
    lowestLow,
    lowestLowTime: formatDate(lowestLowTime),
    avgVolume: totalVolume / candles.length,
    totalVolume,
    priceRange,
    priceRangePercent
  }
}

function prepareRecentCandles(candles: Candle[], count = 20): CandleDisplay[] {
  const slice = candles.slice(-count)
  return slice
    .map(c => ({
      time: formatDate(c.time),
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
      volume: c.volume,
      isBullish: c.close >= c.open
    }))
    .reverse()
}

function parseArgs(): ParsedArgs {
  const args = process.argv.slice(2)
  let symbolsArg = ''
  let interval = '15m'
  let limit = 5000
  let check = 60
  let port: number | undefined = undefined
  let useInternalFilter = false

  for (let i = 0; i < args.length; i++) {
    if ((args[i] === '--symbols' || args[i] === '-S') && args[i + 1]) {
      symbolsArg = args[i + 1]
      i++
    } else if ((args[i] === '-i' || args[i] === '--interval') && args[i + 1]) {
      interval = args[i + 1]
      i++
    } else if ((args[i] === '-l' || args[i] === '--limit') && args[i + 1]) {
      limit = parseInt(args[i + 1], 10)
      i++
    } else if ((args[i] === '-c' || args[i] === '--check') && args[i + 1]) {
      check = parseInt(args[i + 1], 10)
      i++
    } else if ((args[i] === '-p' || args[i] === '--port') && args[i + 1]) {
      port = parseInt(args[i + 1], 10)
      i++
    } else if (args[i] === '--internal-filter') {
      useInternalFilter = true
    }
  }

  const symbols = symbolsArg
    .split(',')
    .map(s => s.trim().toUpperCase())
    .filter(Boolean)

  if (symbols.length === 0) {
    throw new Error('At least one symbol must be provided via --symbols')
  }

  return {
    symbols,
    interval,
    limit,
    checkInterval: Math.max(5, check) * 1000,
    port,
    useInternalFilter
  }
}

async function main() {
  const { symbols, interval, limit, checkInterval, port, useInternalFilter } = parseArgs()

  console.log('────────────────────────────────────────────')
  console.log('  Multi-symbol SMC Monitor')
  console.log('────────────────────────────────────────────')
  console.log(`Symbols (${symbols.length}):`)
  symbols.forEach((s, i) => console.log(`  ${i + 1}. ${s}`))
  console.log('────────────────────────────────────────────')
  console.log(`Interval: ${interval}`)
  console.log(`Candles: ${limit}`)
  console.log(`Check interval (fallback): ${checkInterval / 1000}s`)
  if (port) console.log(`HTTP JSON endpoint: http://localhost:${port}/api/data`)

  const binanceClient = new BinanceClient()
  const kafkaService = KafkaService.getInstance()
  if (kafkaService) {
    console.log(
      `Kafka enabled -> confirmed: ${kafkaConfig.confirmedTopic}, recheck: ${kafkaConfig.recheckTopic}`
    )
  } else {
    console.log('Kafka disabled (set KAFKA_BROKERS to enable)')
  }

  const contexts = new Map<string, SymbolContext>()

  const bootstrapSymbol = async (symbol: string) => {
    console.log(`[${symbol}] Loading initial ${limit} candles...`)
    const candles = await binanceClient.getKlinesMultiple(symbol, interval, limit)
    const watcher = new StructureWatcher()
    const ctx: SymbolContext = {
      symbol,
      candles,
      stats: null,
      recentCandles: [],
      watcher,
      snapshot: watcher.getSnapshot(),
      alerts: [],
      seenEqualLevels: new Set(),
      equalLevelsInitialized: false,
      prevPrice: 0,
      currentPrice: candles[candles.length - 1]?.close ?? 0,
      currentData: null,
      dedupeMap: new Map(),
      lastAnalysis: 0
    }
    contexts.set(symbol, ctx)
    await analyzeSymbol(ctx, useInternalFilter)
  }

  const analyzeSymbol = async (ctx: SymbolContext, filter: boolean) => {
    if (ctx.candles.length === 0) return

    try {
      const analyzer = new SmartMoneyAnalyzer({
        symbol: ctx.symbol,
        interval,
        limit,
        swingsLength: 50,
        internalFilterConfluence: filter
      })
      analyzer.setData(ctx.candles)
      const result = analyzer.analyze()
      ctx.stats = calculateCandleStats(ctx.candles)
      ctx.recentCandles = prepareRecentCandles(ctx.candles)
      emitEqualLevelAlerts(ctx, result.equalLevels)
      const events = ctx.watcher.applyAnalysisResult(result)
      ctx.snapshot = ctx.watcher.getSnapshot()
      ctx.lastAnalysis = Date.now()

      // Log state when events are generated for debugging
      if (events.length > 0) {
        logAnalysisState(ctx.symbol, {
          swingHigh: ctx.snapshot.swing.high,
          swingLow: ctx.snapshot.swing.low,
          swingTrend: ctx.snapshot.swing.trend,
          internalHigh: ctx.snapshot.internal.high,
          internalLow: ctx.snapshot.internal.low,
          internalTrend: ctx.snapshot.internal.trend
        }, ctx.currentPrice)
      }

      emitBreakEvents(ctx, events, kafkaService)
      updateMonitorData(ctx)
    } catch (error: any) {
      console.error(`[${ctx.symbol}] Analysis error: ${error.message}`)
    }
  }

  const updateMonitorData = (ctx: SymbolContext) => {
    const swing = ctx.snapshot.swing
    const internal = ctx.snapshot.internal
    const priceChange = ctx.prevPrice > 0 ? ctx.currentPrice - ctx.prevPrice : 0
    const priceChangePercent = ctx.prevPrice > 0 ? (priceChange / ctx.prevPrice) * 100 : 0

    ctx.currentData = {
      symbol: ctx.symbol,
      interval,
      limit,
      currentPrice: ctx.currentPrice,
      priceChange,
      priceChangePercent,
      timestamp: new Date().toISOString(),
      candleStats: ctx.stats,
      swing: {
        high: swing.high,
        highTime: swing.highTime,
        low: swing.low,
        lowTime: swing.lowTime,
        trend: swing.trend,
        highSignal: swing.trend === 'bearish' ? 'CHoCH' : 'BOS',
        lowSignal: swing.trend === 'bullish' ? 'CHoCH' : 'BOS',
        distanceToHigh: swing.high > 0 ? ((swing.high - ctx.currentPrice) / ctx.currentPrice) * 100 : 0,
        distanceToLow: swing.low > 0 ? ((ctx.currentPrice - swing.low) / ctx.currentPrice) * 100 : 0
      },
      internal: {
        high: internal.high,
        highTime: internal.highTime,
        low: internal.low,
        lowTime: internal.lowTime,
        trend: internal.trend,
        highSignal: internal.trend === 'bearish' ? 'CHoCH' : 'BOS',
        lowSignal: internal.trend === 'bullish' ? 'CHoCH' : 'BOS',
        distanceToHigh:
          internal.high > 0 ? ((internal.high - ctx.currentPrice) / ctx.currentPrice) * 100 : 0,
        distanceToLow:
          internal.low > 0 ? ((ctx.currentPrice - internal.low) / ctx.currentPrice) * 100 : 0
      },
      alerts: ctx.alerts,
      lastUpdate: formatDate(Date.now())
    }
  }

  const shouldDedupeEvent = (ctx: SymbolContext, event: BreakEvent) => {
    const key = `${ctx.symbol}-${interval}-${event.structure}-${event.level}-${event.signal}-${event.price.toFixed(
      4
    )}`
    const now = Date.now()
    for (const [cacheKey, seenAt] of ctx.dedupeMap) {
      if (now - seenAt > 30 * 60 * 1000) {
        ctx.dedupeMap.delete(cacheKey)
      }
    }
    const lastSeen = ctx.dedupeMap.get(key)
    if (lastSeen && now - lastSeen < 30 * 60 * 1000) {
      return true
    }
    ctx.dedupeMap.set(key, now)
    return false
  }

  const publishConfirmedEvent = (
    ctx: SymbolContext,
    event: BreakEvent,
    kafka?: KafkaService | null
  ) => {
    if (!kafka || event.origin !== 'analysis') return

    // CHoCH filter disabled - both BOS and CHoCH signals are now allowed
    // To disable CHoCH trading again, uncomment this block:
    // if (event.signal === 'CHoCH') {
    //   console.log(
    //     `[${ctx.symbol}] [skip-choch] ${event.structure.toUpperCase()} CHoCH @ ${event.price.toFixed(2)} - CHoCH signals disabled, only BOS allowed`
    //   )
    //   return
    // }

    if (shouldDedupeEvent(ctx, event)) {
      console.log(
        `[${ctx.symbol}] [dedupe] Skip duplicate ${event.structure.toUpperCase()} ${event.signal} @ ${event.price.toFixed(
          2
        )}`
      )
      return
    }

    const payload: ConfirmedStructureMessage = {
      id: `${ctx.symbol}-${interval}-${event.structure}-${event.level}-${event.signal}-${event.price}-${event.formedTime}`,
      symbol: ctx.symbol,
      interval,
      structure: event.structure,
      level: event.level,
      signal: event.signal,
      price: event.price,
      formedTime: event.formedTime || 0,
      detectedAt: Date.now()
    }

    kafka
      .produce({
        topic: kafkaConfig.confirmedTopic,
        messages: [{ key: payload.symbol, value: JSON.stringify(payload) }]
      })
      .catch(err => console.error(`[${ctx.symbol}] Kafka confirmed publish failed: ${err.message}`))

    const recheckPayload: RecheckTaskMessage = {
      ...payload,
      originPrice: event.price,
      currentSpot: ctx.currentPrice
    }

    kafka
      .produce({
        topic: kafkaConfig.recheckTopic,
        messages: [{ key: payload.symbol, value: JSON.stringify(recheckPayload) }]
      })
      .catch(err => console.error(`[${ctx.symbol}] Kafka recheck publish failed: ${err.message}`))

    console.log(
      `[${ctx.symbol}]  ⇢ Queued RECHECK: ${payload.structure.toUpperCase()} ${payload.signal} ${payload.level} @ ${payload.price.toFixed(2)} | spot=${ctx.currentPrice.toFixed(2)} | formed=${formatDate(payload.formedTime)}`
    )

    // Log signal to file for debugging
    logSignalEvent(ctx.symbol, event, ctx.currentPrice, {
      snapshot: ctx.snapshot,
      lastCandle: ctx.candles[ctx.candles.length - 1]
    })
  }

  const emitBreakEvents = (
    ctx: SymbolContext,
    events: BreakEvent[],
    kafka?: KafkaService | null
  ) => {
    if (!events || events.length === 0) return

    for (const event of events) {
      const isSwing = event.structure === 'swing'
      const prefix = isSwing ? 'SWING' : 'INT'
      const arrow = event.level === 'high' ? '↑' : '↓'
      const sourceLabel = event.origin === 'analysis' ? 'CONFIRMED' : 'LIVE'

      const timestamp =
        event.origin === 'analysis' && event.formedTime
          ? formatDate(event.formedTime)
          : formatDate(Date.now())
      const alertMsg = `${prefix} ${event.signal} ${arrow} @ ${event.price.toFixed(2)} [${sourceLabel}]`
      ctx.alerts.unshift(`[${timestamp}] ${alertMsg}`)
      console.log(`[${ctx.symbol}] ${alertMsg}`)
      if (event.trendAfter) {
        console.log(
          `[${ctx.symbol}]     TREND CHANGE: ${prefix} now ${event.trendAfter.toUpperCase()}`
        )
      }

      if (event.origin === 'analysis') {
        const lines = [`[${timestamp}] [${ctx.symbol} ${interval}] ${alertMsg}`]
        if (event.trendAfter) {
          lines.push(
            `[${ctx.symbol} ${interval}]       ${prefix} TREND CHANGE: Now ${event.trendAfter.toUpperCase()}`
          )
        }
        notifyTelegram(lines.join('\n'))
        publishConfirmedEvent(ctx, event, kafka)
      }
    }

    while (ctx.alerts.length > 10) ctx.alerts.pop()
  }

  const emitEqualLevelAlerts = (ctx: SymbolContext, levels?: AnalysisResult['equalLevels']) => {
    if (!levels) return

    const publish = (level: EqualLevelData, label: 'EQH' | 'EQL') => {
      if (!level) return
      const id = `${label}-${level.level}-${level.time1}-${level.time2}`
      if (ctx.seenEqualLevels.has(id)) return
      ctx.seenEqualLevels.add(id)

      if (!ctx.equalLevelsInitialized) return

      const timestamp = formatDate(Math.max(level.time1 || 0, level.time2 || 0))
      const alertMsg = `${label} @ ${level.level.toFixed(2)}`
      ctx.alerts.unshift(`[${timestamp}] ${alertMsg}`)
      console.log(`[${ctx.symbol}] ${alertMsg}`)
    }

    for (const eqh of levels.highs || []) publish(eqh, 'EQH')
    for (const eql of levels.lows || []) publish(eql, 'EQL')

    ctx.equalLevelsInitialized = true

    while (ctx.alerts.length > 10) ctx.alerts.pop()
  }

  for (const symbol of symbols) {
    await bootstrapSymbol(symbol)
  }

  const handleKlineUpdate = (symbol: string, kline: any) => {
    const ctx = contexts.get(symbol)
    if (!ctx) return

    const candle: Candle = {
      time: kline.t,
      open: parseFloat(kline.o),
      high: parseFloat(kline.h),
      low: parseFloat(kline.l),
      close: parseFloat(kline.c),
      volume: parseFloat(kline.q || kline.v || 0)
    }

    const isClosed = Boolean(kline.x)
    const last = ctx.candles[ctx.candles.length - 1]

    if (last && candle.time === last.time) {
      ctx.candles[ctx.candles.length - 1] = candle
    } else if (last && candle.time > last.time) {
      ctx.candles.push(candle)
      while (ctx.candles.length > limit) {
        ctx.candles.shift()
      }
    } else if (!last) {
      ctx.candles.push(candle)
    }

    ctx.prevPrice = ctx.currentPrice
    ctx.currentPrice = candle.close

    const tickEvents = ctx.watcher.detectTickBreaks(ctx.prevPrice, ctx.currentPrice)
    emitBreakEvents(ctx, tickEvents, kafkaService)
    updateMonitorData(ctx)

    if (isClosed) {
      analyzeSymbol(ctx, useInternalFilter)
    }
  }

  const stream = new BinanceKlineStream({
    symbols,
    interval,
    onKline: handleKlineUpdate
  })

  const fallbackTimer = setInterval(() => {
    const now = Date.now()
    for (const ctx of contexts.values()) {
      if (now - ctx.lastAnalysis > checkInterval * 2) {
        analyzeSymbol(ctx, useInternalFilter)
      }
    }
  }, checkInterval)

  const closeAll = () => {
    clearInterval(fallbackTimer)
    stream.close()
  }

  process.on('SIGINT', () => {
    closeAll()
    process.exit(0)
  })

  if (port) {
    const server = http.createServer((req, res) => {
      if ((req.url || '').startsWith('/api/data')) {
        const payload = Array.from(contexts.values()).map(ctx => ctx.currentData)
        res.writeHead(200, {
          'Content-Type': 'application/json',
          'Access-Control-Allow-Origin': '*'
        })
        res.end(JSON.stringify(payload, null, 2))
      } else {
        const rows = Array.from(contexts.values())
          .map(ctx => {
            if (!ctx.currentData) return ''
            const data = ctx.currentData
            return `<tr>
              <td>${data.symbol}</td>
              <td>${data.currentPrice.toFixed(4)}</td>
              <td>${data.priceChange.toFixed(4)} (${data.priceChangePercent.toFixed(3)}%)</td>
              <td>${data.swing.trend}</td>
              <td>${data.internal.trend}</td>
              <td>${data.lastUpdate}</td>
            </tr>`
          })
          .join('')

        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
        res.end(`<!DOCTYPE html>
        <html>
        <head>
          <meta charset="UTF-8" />
          <title>SMC Multi Monitor</title>
          <style>
            body { font-family: Arial, sans-serif; background: #0f0f0f; color: #fff; padding: 20px; }
            table { width: 100%; border-collapse: collapse; }
            th, td { padding: 10px; border-bottom: 1px solid #222; text-align: left; }
            th { background: #1a1a1a; }
          </style>
        </head>
        <body>
          <h2>SMC Multi-symbol Monitor</h2>
          <table>
            <thead>
              <tr>
                <th>Symbol</th>
                <th>Price</th>
                <th>Δ (15m)</th>
                <th>Swing Trend</th>
                <th>Internal Trend</th>
                <th>Last Update</th>
              </tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
        </body>
        </html>`)
      }
    })

    server.listen(port, () => {
      console.log(`[http] Listening on ${port}`)
    })
  }
}

main().catch(err => {
  console.error(`Fatal error: ${err.message}`)
  process.exit(1)
})
