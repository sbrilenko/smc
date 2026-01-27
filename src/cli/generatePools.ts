#!/usr/bin/env node

import axios from 'axios'
import fs from 'fs'
import path from 'path'

interface ExchangeSymbol {
  symbol: string
  status: string
  quoteAsset: string
  filters: Array<{ filterType: string; tickSize?: string; minPrice?: string }>
}

interface Ticker24hr {
  symbol: string
  quoteVolume: string
  priceChangePercent: string
  lastPrice: string
  highPrice: string
  lowPrice: string
}

interface PoolConfigEntry {
  name?: string
  symbols: string[]
  interval: string
  limit: number
  port: number
  check: number
  internalFilter: boolean
}

interface ConfigFile {
  servers: PoolConfigEntry[]
}

const REST_BASE = 'https://api.binance.com'
const MARKETING_ENDPOINT =
  'https://www.binance.com/bapi/composite/v1/public/marketing/symbol/list'

function parseArgs() {
  const args = process.argv.slice(2)
  let top = 30
  let perPool = 10
  let minPrice = 0.01
  let outfile = 'multi-server.config.json'
  let startPort = 3200
  let interval = '15m'
  let minChangePercent = 0.5
  let minRangePercent = 0.5
  const blacklist: string[] = []
  const extraMonitoring: string[] = []

  for (let i = 0; i < args.length; i++) {
    const arg = args[i]
    const next = args[i + 1]
    if ((arg === '--top' || arg === '-t') && next) {
      top = parseInt(next, 10)
      i++
    } else if ((arg === '--pool' || arg === '-p') && next) {
      perPool = parseInt(next, 10)
      i++
    } else if ((arg === '--min-price' || arg === '--mp') && next) {
      minPrice = parseFloat(next)
      i++
    } else if ((arg === '--output' || arg === '-o') && next) {
      outfile = next
      i++
    } else if ((arg === '--port' || arg === '--start-port') && next) {
      startPort = parseInt(next, 10)
      i++
    } else if ((arg === '--interval' || arg === '-i') && next) {
      interval = next
      i++
    } else if (arg === '--min-change' && next) {
      minChangePercent = parseFloat(next)
      i++
    } else if (arg === '--min-range' && next) {
      minRangePercent = parseFloat(next)
      i++
    } else if (arg === '--blacklist' && next) {
      blacklist.push(...next.split(',').map(s => s.trim().toUpperCase()).filter(Boolean))
      i++
    } else if (arg === '--monitoring' && next) {
      extraMonitoring.push(...next.split(',').map(s => s.trim().toUpperCase()).filter(Boolean))
      i++
    }
  }

  return {
    top,
    perPool,
    minPrice,
    outfile,
    startPort,
    interval,
    minChangePercent,
    minRangePercent,
    blacklist,
    monitoring: extraMonitoring
  }
}

function loadMonitoringSymbols(): string[] {
  const filePath = path.resolve(process.cwd(), 'monitoring-symbols.json')
  if (!fs.existsSync(filePath)) {
    return []
  }
  try {
    const raw = fs.readFileSync(filePath, 'utf-8')
    const parsed = JSON.parse(raw)
    if (Array.isArray(parsed)) {
      return parsed.map(s => String(s).trim().toUpperCase()).filter(Boolean)
    }
    console.warn('[generate-pools] monitoring-symbols.json is not an array, ignoring')
    return []
  } catch (error: any) {
    console.warn(`[generate-pools] failed to read monitoring-symbols.json: ${error.message}`)
    return []
  }
}

async function fetchExchangeInfo(): Promise<ExchangeSymbol[]> {
  const resp = await axios.get(`${REST_BASE}/api/v3/exchangeInfo`)
  return resp.data.symbols as ExchangeSymbol[]
}

async function fetch24hr(): Promise<Ticker24hr[]> {
  const resp = await axios.get(`${REST_BASE}/api/v3/ticker/24hr`)
  return resp.data as Ticker24hr[]
}

async function fetchMonitoringSymbolsFromApi(): Promise<string[]> {
  try {
    const resp = await axios.get(MARKETING_ENDPOINT, {
      headers: { 'Accept-Encoding': 'gzip, deflate, br' }
    })
    const payload = resp.data
    const entries = Array.isArray(payload?.data) ? payload.data : []
    return entries
      .filter((item: any) => Array.isArray(item?.tags) && item.tags.includes('Monitoring'))
      .map((item: any) => String(item.symbol || '').toUpperCase())
      .filter(Boolean)
  } catch (error: any) {
    console.warn(`[generate-pools] failed to fetch monitoring list: ${error.message}`)
    return []
  }
}

function getTickSize(symbol: ExchangeSymbol): number {
  const filter = symbol.filters.find(f => f.filterType === 'PRICE_FILTER')
  if (!filter || !filter.tickSize) return 0
  return parseFloat(filter.tickSize)
}

function filterSymbols(
  exchangeSymbols: ExchangeSymbol[],
  ticker: Ticker24hr[],
  minPrice: number,
  limit: number,
  minChangePercent: number,
  minRangePercent: number,
  blacklist: string[],
  monitoring: string[]
) {
  const excludedPrefixes = ['BN', 'WB', 'ST']
  // Исключаем стейблкоины и фиатные пары
  const stablecoins = [
    'USDC', 'FDUSD', 'TUSD', 'BUSD', 'DAI', 'USDP', 'USDD', 'PYUSD', 'EURC', 'EUR',
    'PAXG', 'AEUR', 'UST', 'USTC', 'EURI', 'GBP', 'AUD', 'BRL', 'TRY', 'RUB', 'UAH',
    'BIDR', 'IDRT', 'VAI', 'USDJ', 'GUSD', 'FRAX', 'LUSD', 'CEUR', 'CUSD', 'USDN',
    'SUSD', 'HUSD', 'RSR', 'USDK', 'TRIBE', 'BKRW', 'NGN', 'PAX', 'USD1', 'WLFI'
  ]
  // Топ монеты - пропускают фильтры волатильности
  const topCoinsWhitelist = [
    'BTCUSDT', 'ETHUSDT', 'BNBUSDT', 'XRPUSDT', 'SOLUSDT',
    'ADAUSDT', 'DOGEUSDT', 'TRXUSDT', 'AVAXUSDT', 'LINKUSDT',
    'DOTUSDT', 'MATICUSDT', 'LTCUSDT', 'SHIBUSDT', 'ATOMUSDT'
  ]
  const tickerMap = new Map(ticker.map(t => [t.symbol, t]))
  const filtered: Array<{ symbol: string; volume: number }> = []
  const monitoringSet = new Set(monitoring)
  const stablecoinSet = new Set(stablecoins)
  const whitelistSet = new Set(topCoinsWhitelist)

  for (const symbol of exchangeSymbols) {
    if (symbol.status !== 'TRADING') continue
    if (symbol.quoteAsset !== 'USDT') continue
    const upperSymbol = symbol.symbol.toUpperCase()
    // Исключаем токены с не-ASCII символами (китайские и т.п.)
    if (!/^[A-Z0-9]+$/.test(upperSymbol)) continue
    // Получаем base asset (убираем USDT в конце)
    const baseAsset = upperSymbol.replace(/USDT$/, '')
    if (stablecoinSet.has(baseAsset)) continue
    if (blacklist.includes(upperSymbol)) continue
    if (monitoringSet.has(upperSymbol)) continue
    if (excludedPrefixes.some(prefix => upperSymbol.startsWith(prefix))) continue
    if (upperSymbol.endsWith('BUSD')) continue
    const tickSize = getTickSize(symbol)
    if (tickSize < minPrice) continue
    const t = tickerMap.get(symbol.symbol)
    if (!t) continue
    const volume = parseFloat(t.quoteVolume)
    if (!Number.isFinite(volume) || volume <= 0) continue

    // Топ монеты пропускают фильтры волатильности
    const isWhitelisted = whitelistSet.has(upperSymbol)
    if (!isWhitelisted) {
      const changePercent = Math.abs(parseFloat(t.priceChangePercent))
      if (Number.isFinite(changePercent) && changePercent < minChangePercent) continue
      const high = parseFloat(t.highPrice)
      const low = parseFloat(t.lowPrice)
      if (
        Number.isFinite(high) &&
        Number.isFinite(low) &&
        high > 0 &&
        low >= 0 &&
        ((high - low) / high) * 100 < minRangePercent
      ) {
        continue
      }
    }
    filtered.push({ symbol: symbol.symbol, volume })
  }

  filtered.sort((a, b) => b.volume - a.volume)
  return filtered.slice(0, limit)
}

function buildPools(
  symbols: Array<{ symbol: string; volume: number }>,
  perPool: number,
  startPort: number,
  interval: string
): PoolConfigEntry[] {
  const pools: PoolConfigEntry[] = []
  for (let i = 0; i < symbols.length; i += perPool) {
    const chunk = symbols.slice(i, i + perPool)
    const poolSymbols = chunk.map(s => s.symbol)
    const index = pools.length + 1
    pools.push({
      name: `Pool ${index} ${interval}`,
      symbols: poolSymbols,
      interval,
      limit: 5000,
      port: startPort + index - 1,
      check: 60,
      internalFilter: true
    })
  }
  return pools
}

function saveConfig(pools: PoolConfigEntry[], output: string) {
  const config: ConfigFile = { servers: pools }
  const content = JSON.stringify(config, null, 2)
  fs.writeFileSync(path.resolve(process.cwd(), output), content)
}

async function main() {
  const {
    top,
    perPool,
    minPrice,
    outfile,
    startPort,
    interval,
    minChangePercent,
    minRangePercent,
    blacklist,
    monitoring
  } = parseArgs()

  const monitoringSymbols = [
    ...new Set([
      ...(await fetchMonitoringSymbolsFromApi()),
      ...loadMonitoringSymbols(),
      ...monitoring
    ])
  ]
  if (monitoringSymbols.length > 0) {
    console.log(`Monitoring blacklist: ${monitoringSymbols.join(', ')}`)
  }

  console.log(`Fetching exchange info...`)
  const exchangeSymbols = await fetchExchangeInfo()
  console.log(`Fetching 24hr tickers...`)
  const tickers = await fetch24hr()

  const selected = filterSymbols(
    exchangeSymbols,
    tickers,
    minPrice,
    top,
    minChangePercent,
    minRangePercent,
    blacklist,
    monitoringSymbols
  )
  console.log(`Selected ${selected.length} symbols:`)
  console.log(selected.map(s => `${s.symbol} (${s.volume.toFixed(0)})`).join(', '))

  const pools = buildPools(selected, perPool, startPort, interval)
  saveConfig(pools, outfile)
  console.log(`Generated ${pools.length} pools. Saved to ${outfile}`)
}

main().catch(err => {
  console.error(`Failed to generate pools: ${err.message}`)
  process.exit(1)
})
