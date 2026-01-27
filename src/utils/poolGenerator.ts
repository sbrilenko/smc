import axios from 'axios'
import fs from 'fs'
import path from 'path'

const REST_BASE = 'https://api.binance.com'
const MARKETING_ENDPOINT =
  'https://www.binance.com/bapi/composite/v1/public/marketing/symbol/list'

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

export interface PoolConfigEntry {
  name?: string
  symbols: string[]
  interval: string
  limit: number
  port: number
  check: number
  internalFilter: boolean
}

export interface PoolGeneratorOptions {
  top?: number
  perPool?: number
  minPrice?: number
  startPort?: number
  interval?: string
  minChangePercent?: number
  minRangePercent?: number
  blacklist?: string[]
  extraMonitoring?: string[]
}

const STABLECOINS = [
  'USDC', 'FDUSD', 'TUSD', 'BUSD', 'DAI', 'USDP', 'USDD', 'PYUSD', 'EURC', 'EUR',
  'PAXG', 'AEUR', 'UST', 'USTC', 'EURI', 'GBP', 'AUD', 'BRL', 'TRY', 'RUB', 'UAH',
  'BIDR', 'IDRT', 'VAI', 'USDJ', 'GUSD', 'FRAX', 'LUSD', 'CEUR', 'CUSD', 'USDN',
  'SUSD', 'HUSD', 'RSR', 'USDK', 'TRIBE', 'BKRW', 'NGN', 'PAX', 'USD1', 'WLFI'
]

const EXCLUDED_PREFIXES = ['BN', 'WB', 'ST']

// Top coins that bypass volatility filters (minChangePercent, minRangePercent)
const TOP_COINS_WHITELIST = [
  'BTCUSDT', 'ETHUSDT', 'BNBUSDT', 'XRPUSDT', 'SOLUSDT',
  'ADAUSDT', 'DOGEUSDT', 'TRXUSDT', 'AVAXUSDT', 'LINKUSDT',
  'DOTUSDT', 'MATICUSDT', 'LTCUSDT', 'SHIBUSDT', 'ATOMUSDT'
]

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
  } catch {
    return []
  }
}

export function loadMonitoringSymbolsFromFile(): string[] {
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
    return []
  } catch {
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
): Array<{ symbol: string; volume: number }> {
  const tickerMap = new Map(ticker.map(t => [t.symbol, t]))
  const filtered: Array<{ symbol: string; volume: number }> = []
  const monitoringSet = new Set(monitoring)
  const stablecoinSet = new Set(STABLECOINS)

  const whitelistSet = new Set(TOP_COINS_WHITELIST)

  for (const symbol of exchangeSymbols) {
    if (symbol.status !== 'TRADING') continue
    if (symbol.quoteAsset !== 'USDT') continue
    const upperSymbol = symbol.symbol.toUpperCase()
    if (!/^[A-Z0-9]+$/.test(upperSymbol)) continue
    const baseAsset = upperSymbol.replace(/USDT$/, '')
    if (stablecoinSet.has(baseAsset)) continue
    if (blacklist.includes(upperSymbol)) continue
    if (monitoringSet.has(upperSymbol)) continue
    if (EXCLUDED_PREFIXES.some(prefix => upperSymbol.startsWith(prefix))) continue
    if (upperSymbol.endsWith('BUSD')) continue
    const tickSize = getTickSize(symbol)
    if (tickSize < minPrice) continue
    const t = tickerMap.get(symbol.symbol)
    if (!t) continue
    const volume = parseFloat(t.quoteVolume)
    if (!Number.isFinite(volume) || volume <= 0) continue

    // Skip volatility filters for whitelisted top coins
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

export interface GeneratedPoolsResult {
  pools: PoolConfigEntry[]
  symbols: Array<{ symbol: string; volume: number }>
  monitoringBlacklist: string[]
}

export async function generatePools(options: PoolGeneratorOptions = {}): Promise<GeneratedPoolsResult> {
  const {
    top = 30,
    perPool = 10,
    minPrice = 0.01,
    startPort = 3200,
    interval = '15m',
    minChangePercent = 0.5,
    minRangePercent = 0.5,
    blacklist = [],
    extraMonitoring = []
  } = options

  const monitoringSymbols = [
    ...new Set([
      ...(await fetchMonitoringSymbolsFromApi()),
      ...loadMonitoringSymbolsFromFile(),
      ...extraMonitoring
    ])
  ]

  const exchangeSymbols = await fetchExchangeInfo()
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

  const pools = buildPools(selected, perPool, startPort, interval)

  return {
    pools,
    symbols: selected,
    monitoringBlacklist: monitoringSymbols
  }
}

export function getSymbolsFromPools(pools: PoolConfigEntry[]): string[] {
  const all: string[] = []
  for (const pool of pools) {
    all.push(...pool.symbols)
  }
  return [...new Set(all)]
}

export function poolsDiffer(a: PoolConfigEntry[], b: PoolConfigEntry[]): boolean {
  const symbolsA = getSymbolsFromPools(a).sort()
  const symbolsB = getSymbolsFromPools(b).sort()
  if (symbolsA.length !== symbolsB.length) return true
  for (let i = 0; i < symbolsA.length; i++) {
    if (symbolsA[i] !== symbolsB[i]) return true
  }
  return false
}

export function diffSymbols(
  oldPools: PoolConfigEntry[],
  newPools: PoolConfigEntry[]
): { added: string[]; removed: string[] } {
  const oldSet = new Set(getSymbolsFromPools(oldPools))
  const newSet = new Set(getSymbolsFromPools(newPools))

  const added = [...newSet].filter(s => !oldSet.has(s))
  const removed = [...oldSet].filter(s => !newSet.has(s))

  return { added, removed }
}
