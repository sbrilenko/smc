import axios, { AxiosInstance } from 'axios'
import crypto from 'crypto'

type OrderSide = 'BUY' | 'SELL'

export interface BinanceGatewayOptions {
  apiKey?: string
  apiSecret?: string
  tradingMode: 'spot' | 'futures'
  leverage?: number
}

export interface BinanceOrderFill {
  price: string
  qty: string
  commission: string
  commissionAsset: string
}

export interface BinanceOrderResponse {
  orderId: string
  symbol: string
  status: string
  executedQty: string
  cummulativeQuoteQty: string
  price: string
  clientOrderId?: string
  transactTime?: number
  fills?: BinanceOrderFill[]
}

interface BinanceExchangeInfoSymbol {
  symbol: string
  status: string
  baseAsset: string
  quoteAsset: string
  filters: Array<Record<string, any> & { filterType: string }>
  quotePrecision?: number
  pricePrecision?: number
  quantityPrecision?: number
  baseAssetPrecision?: number
}

interface BinanceExchangeInfoResponse {
  symbols: BinanceExchangeInfoSymbol[]
}

export interface BinanceOrderQueryResponse {
  symbol: string
  orderId: number
  status: string
  price: string
  origQty: string
  executedQty: string
  cummulativeQuoteQty: string
  side: OrderSide
  type: string
  updateTime: number
}

export interface BinanceFuturesPosition {
  symbol: string
  positionAmt: string
  entryPrice: string
  markPrice: string
  unRealizedProfit: string
  isolatedMargin: string
  leverage: string
}

export class BinanceGateway {
  private readonly client: AxiosInstance
  private readonly apiKey?: string
  private readonly apiSecret?: string
  private readonly baseUrl: string
  private readonly tradingMode: 'spot' | 'futures'
  private readonly virtualBalance: number = 1000 // USDT equivalent for demo mode
  private readonly leverage?: number
  private appliedLeverage = new Map<string, number>()
  private marginMode = new Map<string, 'ISOLATED' | 'CROSSED'>()
  private exchangeInfoCache = new Map<string, BinanceExchangeInfoSymbol>()
  private static readonly MAX_PRECISION = 8
  private static timeOffset = 0
  private static lastSyncTime = 0
  private static readonly SYNC_INTERVAL = 5 * 60 * 1000 // Re-sync every 5 minutes

  constructor(options: BinanceGatewayOptions) {
    this.apiKey = options.apiKey?.trim()
    this.apiSecret = options.apiSecret?.trim()
    this.tradingMode = options.tradingMode
    this.leverage = options.leverage
    this.baseUrl =
      process.env.BINANCE_REST_URL ||
      (this.tradingMode === 'futures' ? 'https://fapi.binance.com' : 'https://api.binance.com')

    this.client = axios.create({
      baseURL: this.baseUrl,
      headers: this.apiKey
        ? {
            'X-MBX-APIKEY': this.apiKey
          }
        : undefined
    })
  }

  get liveTrading(): boolean {
    return Boolean(this.apiKey && this.apiSecret)
  }

  async syncTime(force = false): Promise<void> {
    const now = Date.now()
    // Skip if synced recently (unless forced)
    if (!force && BinanceGateway.lastSyncTime > 0 && now - BinanceGateway.lastSyncTime < BinanceGateway.SYNC_INTERVAL) {
      return
    }
    const endpoint = this.tradingMode === 'futures' ? '/fapi/v1/time' : '/api/v3/time'
    const localTime = Date.now()
    const { data } = await this.client.get<{ serverTime: number }>(endpoint)
    const newOffset = data.serverTime - localTime
    const offsetChanged = Math.abs(newOffset - BinanceGateway.timeOffset) > 100
    BinanceGateway.timeOffset = newOffset
    BinanceGateway.lastSyncTime = Date.now()
    if (offsetChanged || force) {
      console.log(`[Binance] Time offset: ${BinanceGateway.timeOffset}ms`)
    }
  }

  static resetTimeSync(): void {
    BinanceGateway.lastSyncTime = 0
  }

  private sign(query: string): string {
    if (!this.apiSecret) return ''
    return crypto.createHmac('sha256', this.apiSecret).update(query).digest('hex')
  }

  private async signedRequest<T>(
    method: 'GET' | 'POST' | 'DELETE',
    endpoint: string,
    params: Record<string, any> = {},
    isRetry = false
  ): Promise<T> {
    if (!this.liveTrading) {
      throw new Error('Attempted signed request without API credentials')
    }
    const timestamp = Date.now() + BinanceGateway.timeOffset
    const query = new URLSearchParams({
      ...Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)])),
      timestamp: String(timestamp),
      recvWindow: '5000'
    }).toString()
    const signature = this.sign(query)
    const url = `${endpoint}?${query}&signature=${signature}`
    try {
      const response = await this.client.request<T>({ method, url })
      return response.data
    } catch (error: any) {
      const code = error?.response?.data?.code
      // -1021 = Timestamp outside recvWindow, -1022 = Invalid signature (can be caused by bad timestamp)
      if ((code === -1021 || code === -1022) && !isRetry) {
        console.warn(`[Binance] Timestamp error (${code}), re-syncing time and retrying...`)
        await this.syncTime(true)
        return this.signedRequest<T>(method, endpoint, params, true)
      }
      throw error
    }
  }

  async getSymbolPrice(symbol: string): Promise<number> {
    const endpoint =
      this.tradingMode === 'futures' ? '/fapi/v1/ticker/price' : '/api/v3/ticker/price'
    const { data } = await this.client.get<{ price: string }>(endpoint, {
      params: { symbol }
    })
    return Number(data.price)
  }

  async getAssetBalance(asset: string): Promise<number> {
    const detail = await this.getAssetBalanceDetail(asset)
    return detail.free
  }

  async getAssetBalanceDetail(asset: string): Promise<{ free: number; locked: number; total: number }> {
    if (!this.liveTrading) {
      return { free: this.virtualBalance, locked: 0, total: this.virtualBalance }
    }
    if (this.tradingMode === 'futures') {
      const account = await this.signedRequest<{
        assets: Array<{ asset: string; walletBalance: string; availableBalance?: string }>
      }>('GET', '/fapi/v2/account')
      const entry = account.assets.find(a => a.asset === asset)
      if (!entry) return { free: 0, locked: 0, total: 0 }
      const available =
        entry.availableBalance !== undefined ? Number(entry.availableBalance) : NaN
      const free = Number.isFinite(available) ? available : Number(entry.walletBalance)
      const total = Number(entry.walletBalance)
      return { free, locked: Math.max(total - free, 0), total }
    }
    const account = await this.signedRequest<{
      balances: Array<{ asset: string; free: string; locked: string }>
    }>('GET', '/api/v3/account')
    const entry = account.balances.find(b => b.asset === asset)
    if (!entry) return { free: 0, locked: 0, total: 0 }
    const free = Number(entry.free || 0)
    const locked = Number(entry.locked || 0)
    return { free, locked, total: free + locked }
  }

  async placeMarketOrder(
    symbol: string,
    side: OrderSide,
    quantity: number,
    precision = 8,
    clientOrderId?: string
  ): Promise<BinanceOrderResponse> {
    if (!this.liveTrading) {
      return {
        orderId: `virtual-${Date.now()}`,
        symbol,
        status: 'FILLED',
        executedQty: quantity.toFixed(8),
        cummulativeQuoteQty: '0',
        price: '0'
      }
    }

    const formattedQty = this.formatQuantity(quantity, precision)
    const payload = {
      symbol,
      side,
      type: 'MARKET',
      quantity: formattedQty,
      newOrderRespType: 'FULL',
      ...(clientOrderId ? { newClientOrderId: clientOrderId } : {})
    }
    const endpoint = this.tradingMode === 'futures' ? '/fapi/v1/order' : '/api/v3/order'
    try {
      return await this.signedRequest<BinanceOrderResponse>('POST', endpoint, payload)
    } catch (error: any) {
      const code = error?.response?.data?.code
      if (code === -1111 && precision > 0) {
        console.warn(
          `Precision error for ${symbol} (${formattedQty}), retrying with precision ${precision - 1}`
        )
        return this.placeMarketOrder(symbol, side, quantity, precision - 1, clientOrderId)
      }
      throw error
    }
  }

  async closeMarketOrder(symbol: string, side: OrderSide, quantity: number, precision = 8) {
    return this.placeMarketOrder(symbol, side, quantity, precision)
  }

  private formatQuantity(quantity: number, precision: number) {
    const safePrecision = Math.min(
      Math.max(0, precision),
      BinanceGateway.MAX_PRECISION
    )
    let text = quantity.toFixed(safePrecision)
    if (text.includes('.')) {
      text = text.replace(/\.?0+$/, '')
    }
    if (text === '' || text === '-0') {
      text = '0'
    }
    return text
  }

  async ensureFuturesLeverage(symbol: string, leverage: number) {
    if (
      this.tradingMode !== 'futures' ||
      !this.liveTrading ||
      !leverage ||
      this.appliedLeverage.get(symbol) === leverage
    ) {
      return
    }
    try {
      await this.signedRequest(
        'POST',
        '/fapi/v1/leverage',
        {
          symbol,
          leverage: Math.max(1, Math.min(125, Math.floor(leverage)))
        }
      )
      this.appliedLeverage.set(symbol, leverage)
    } catch (error: any) {
      console.warn(`Failed to set futures leverage for ${symbol}: ${error.message}`)
    }
  }

  async ensureFuturesMarginType(symbol: string, marginType: 'ISOLATED' | 'CROSSED' = 'ISOLATED') {
    if (
      this.tradingMode !== 'futures' ||
      !this.liveTrading ||
      this.marginMode.get(symbol) === marginType
    ) {
      return
    }
    try {
      await this.signedRequest('POST', '/fapi/v1/marginType', {
        symbol,
        marginType
      })
      this.marginMode.set(symbol, marginType)
    } catch (error: any) {
      const code = error?.response?.data?.code
      if (code === -4046) {
        // margin type already set
        this.marginMode.set(symbol, marginType)
        return
      }
      console.warn(`Failed to set futures margin type for ${symbol}: ${error.message}`)
    }
  }

  async getExchangeInfo(symbol: string): Promise<BinanceExchangeInfoResponse | null> {
    if (this.exchangeInfoCache.has(symbol)) {
      return { symbols: [this.exchangeInfoCache.get(symbol)!] }
    }
    const endpoint = this.tradingMode === 'futures' ? '/fapi/v1/exchangeInfo' : '/api/v3/exchangeInfo'
    try {
      const { data } = await this.client.get<BinanceExchangeInfoResponse>(endpoint, {
        params: { symbol }
      })
      const symbolInfo = data.symbols?.[0]
      if (symbolInfo) {
        this.exchangeInfoCache.set(symbol, symbolInfo)
        return { symbols: [symbolInfo] }
      }
      return data
    } catch (error) {
      console.warn(`Failed to fetch exchange info for ${symbol}: ${(error as any)?.message || error}`)
      return null
    }
  }

  async getOrder(
    symbol: string,
    orderId: string | number,
    options?: { isClientOrderId?: boolean }
  ): Promise<BinanceOrderQueryResponse> {
    if (!this.liveTrading) {
      throw new Error('Attempted order lookup without API credentials')
    }
    const endpoint = this.tradingMode === 'futures' ? '/fapi/v1/order' : '/api/v3/order'
    const params: Record<string, any> = { symbol }
    if (options?.isClientOrderId) {
      params.origClientOrderId = orderId
    } else {
      params.orderId = orderId
    }
    return this.signedRequest<BinanceOrderQueryResponse>('GET', endpoint, params)
  }

  async listFuturesPositions(): Promise<BinanceFuturesPosition[]> {
    if (this.tradingMode !== 'futures' || !this.liveTrading) return []
    try {
      return await this.signedRequest<BinanceFuturesPosition[]>('GET', '/fapi/v2/positionRisk')
    } catch (error: any) {
      console.warn(`Failed to fetch futures positions: ${error.message}`)
      return []
    }
  }

  async listSpotBalances(): Promise<Array<{ asset: string; free: string }>> {
    if (this.tradingMode !== 'spot' || !this.liveTrading) return []
    try {
      const account = await this.signedRequest<{ balances: Array<{ asset: string; free: string }> }>(
        'GET',
        '/api/v3/account'
      )
      return account?.balances ?? []
    } catch (error: any) {
      console.warn(`Failed to fetch spot balances: ${error.message}`)
      return []
    }
  }

  async placeLimitOrder(
    symbol: string,
    side: OrderSide,
    quantity: number,
    price: number,
    precision = 8,
    pricePrecision = 8
  ): Promise<BinanceOrderResponse> {
    if (!this.liveTrading) {
      return {
        orderId: `virtual-limit-${Date.now()}`,
        symbol,
        status: 'NEW',
        executedQty: '0',
        cummulativeQuoteQty: '0',
        price: price.toFixed(pricePrecision)
      }
    }

    const formattedQty = this.formatQuantity(quantity, precision)
    const formattedPrice = this.formatQuantity(price, pricePrecision)
    const payload = {
      symbol,
      side,
      type: 'LIMIT',
      timeInForce: 'GTC',
      quantity: formattedQty,
      price: formattedPrice,
      newOrderRespType: 'FULL'
    }
    const endpoint = this.tradingMode === 'futures' ? '/fapi/v1/order' : '/api/v3/order'
    return this.signedRequest<BinanceOrderResponse>('POST', endpoint, payload)
  }

  async placeStopLossOrder(
    symbol: string,
    side: OrderSide,
    quantity: number,
    stopPrice: number,
    precision = 8,
    pricePrecision = 8
  ): Promise<BinanceOrderResponse> {
    if (!this.liveTrading) {
      return {
        orderId: `virtual-stop-${Date.now()}`,
        symbol,
        status: 'NEW',
        executedQty: '0',
        cummulativeQuoteQty: '0',
        price: stopPrice.toFixed(pricePrecision)
      }
    }

    const formattedQty = this.formatQuantity(quantity, precision)
    const formattedStopPrice = this.formatQuantity(stopPrice, pricePrecision)

    // For spot use STOP_LOSS_LIMIT, for futures use STOP_MARKET
    if (this.tradingMode === 'futures') {
      const payload = {
        symbol,
        side,
        type: 'STOP_MARKET',
        quantity: formattedQty,
        stopPrice: formattedStopPrice,
        closePosition: 'false',
        newOrderRespType: 'FULL'
      }
      return this.signedRequest<BinanceOrderResponse>('POST', '/fapi/v1/order', payload)
    }

    // Spot: STOP_LOSS_LIMIT requires both stopPrice and price
    const tickSize = pricePrecision > 0 ? 1 / Math.pow(10, pricePrecision) : 1
    const rawLimitPrice =
      side === 'SELL' ? stopPrice - tickSize : stopPrice + tickSize
    const limitPrice = rawLimitPrice > 0 ? rawLimitPrice : stopPrice
    const formattedLimitPrice = this.formatQuantity(limitPrice, pricePrecision)
    const payload = {
      symbol,
      side,
      type: 'STOP_LOSS_LIMIT',
      timeInForce: 'GTC',
      quantity: formattedQty,
      stopPrice: formattedStopPrice,
      price: formattedLimitPrice,
      newOrderRespType: 'FULL'
    }
    return this.signedRequest<BinanceOrderResponse>('POST', '/api/v3/order', payload)
  }

  async cancelOrder(symbol: string, orderId: string | number): Promise<boolean> {
    if (!this.liveTrading) return true
    if (!orderId || String(orderId).startsWith('virtual')) return true

    const endpoint = this.tradingMode === 'futures' ? '/fapi/v1/order' : '/api/v3/order'
    try {
      await this.signedRequest('DELETE', endpoint, { symbol, orderId })
      return true
    } catch (error: any) {
      const code = error?.response?.data?.code
      // -2011 = Unknown order (already filled/canceled)
      if (code === -2011) {
        return true
      }
      console.warn(`Failed to cancel order ${orderId} for ${symbol}: ${error.message}`)
      return false
    }
  }

  async getOpenOrders(symbol: string): Promise<BinanceOrderQueryResponse[] | null> {
    if (!this.liveTrading) return []
    const endpoint = this.tradingMode === 'futures' ? '/fapi/v1/openOrders' : '/api/v3/openOrders'
    try {
      return await this.signedRequest<BinanceOrderQueryResponse[]>('GET', endpoint, { symbol })
    } catch (error: any) {
      console.warn(`Failed to get open orders for ${symbol}: ${error.message}`)
      return null
    }
  }

  async getPricePrecision(symbol: string): Promise<number> {
    const info = await this.getExchangeInfo(symbol)
    const symbolInfo = info?.symbols?.[0]
    if (!symbolInfo) return 8

    const priceFilter = symbolInfo.filters.find(f => f.filterType === 'PRICE_FILTER')
    if (priceFilter?.tickSize) {
      const tickSize = Number(priceFilter.tickSize)
      if (tickSize > 0) {
        const tickText = tickSize.toString()
        if (tickText.includes('e-')) {
          const [, exp] = tickText.split('e-')
          return Math.max(0, parseInt(exp, 10))
        }
        const decimals = tickText.split('.')[1]
        return decimals ? decimals.length : 0
      }
    }
    return symbolInfo.quotePrecision ?? symbolInfo.pricePrecision ?? 8
  }

  async createUserDataStream(): Promise<string> {
    if (!this.liveTrading) {
      throw new Error('Attempted user stream without API credentials')
    }
    const endpoint = this.tradingMode === 'futures' ? '/fapi/v1/listenKey' : '/api/v3/userDataStream'
    const { data } = await this.client.post<{ listenKey: string }>(endpoint)
    if (!data?.listenKey) {
      throw new Error('Binance listenKey missing')
    }
    return data.listenKey
  }

  async keepAliveUserDataStream(listenKey: string) {
    if (!this.liveTrading) return
    const endpoint = this.tradingMode === 'futures' ? '/fapi/v1/listenKey' : '/api/v3/userDataStream'
    // listenKey must be passed as query parameter, not body
    await this.client.put(`${endpoint}?listenKey=${listenKey}`)
  }

  async closeUserDataStream(listenKey: string) {
    if (!this.liveTrading) return
    const endpoint = this.tradingMode === 'futures' ? '/fapi/v1/listenKey' : '/api/v3/userDataStream'
    // listenKey must be passed as query parameter
    await this.client.delete(`${endpoint}?listenKey=${listenKey}`)
  }
}
