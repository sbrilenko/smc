/**
 * Retest Strategy
 * Full-featured strategy with entry after pullback
 * Includes: User Data Stream, Break-even, Order monitoring, Dust detection, Pending SL queue
 */

import { Prisma, PrismaClient, PositionSide, PositionStatus } from '@prisma/client'
import { KafkaService } from '../../integrations/kafkaService.js'
import { kafkaConfig } from '../../config/kafka.js'
import { OrderService } from '../../services/orderService.js'
import { OrderDecisionMessage, ProtectionActionMessage } from '../../types/kafka.js'
import { BinanceClient } from '../../data/binance.js'
import { TelegramService } from '../../integrations/telegramService.js'
import { registerProcessHandlers, startHeartbeat } from '../../utils/runtime.js'
import { loadMultiUserConfig, UserTradingProfile } from '../../config/multiUser.js'
import { BinanceUserDataStream } from '../../data/binanceUserStream.js'
import { BinanceOrderQueryResponse } from '../../integrations/binanceGateway.js'
import { IStrategy } from '../types.js'
import { getRetestParams } from '../strategyConfig.js'
import { PendingSignalQueue } from './pendingSignalQueue.js'
import { RetestEntryFilter } from './retestEntryFilter.js'
import { PendingSignal } from './types.js'

const POLL_INTERVAL = Number(process.env.RETEST_POLL_INTERVAL || 5000)
const CLEANUP_INTERVAL = Number(process.env.RETEST_CLEANUP_INTERVAL || 30000)
const SPOT_DUST_THRESHOLD = Number(process.env.SPOT_SYNC_DUST || '0.0001')
const SPOT_MIN_NOTIONAL = Number(process.env.SPOT_SYNC_MIN_NOTIONAL || '5')

type TradingModeType = 'spot' | 'futures'

interface ManagedUser {
  profile: UserTradingProfile
  orderServices: Map<TradingModeType, OrderService>
}

interface ManagedPosition {
  record: PositionStateWithJson
  user: ManagedUser
}

interface PendingStopLoss {
  userId: string
  symbol: string
  stopPrice: number
  quantity: number
  baseAsset: string
  lastAttempt?: number
}

interface BreakEvenRuntime {
  peakPrice?: number
  troughPrice?: number
  breakEvenStep?: number
  trailStop?: number
}

type PositionStateWithJson = NonNullable<
  Awaited<ReturnType<PrismaClient['positionState']['findFirst']>>
>

function notifyTelegram(message: string, chatId?: string) {
  if (!TelegramService.isEnabled()) return
  const options = chatId ? { chatIds: [chatId] } : undefined
  TelegramService.sendMessage(message, options).catch(err =>
    console.error(`Telegram notify failed: ${err.message}`)
  )
}

function notifyTelegramTagged(user: ManagedUser, message: string, isRealTrade: boolean = true) {
  if (!TelegramService.isEnabled()) return
  if (!user.profile.telegramId) {
    notifyTelegram(message)
    return
  }
  // Only tag user for real trades, not virtual
  if (isRealTrade) {
    const mention = `<a href="tg://user?id=${user.profile.telegramId}">${user.profile.id}</a>`
    TelegramService.sendMessage(`${mention} ${message}`, {
      chatIds: [user.profile.telegramId],
      parseMode: 'HTML'
    }).catch(err => console.error(`Telegram notify failed: ${err.message}`))
  } else {
    // Virtual trade - send without tag
    TelegramService.sendMessage(`[VIRTUAL] ${message}`, {
      chatIds: [user.profile.telegramId]
    }).catch(err => console.error(`Telegram notify failed: ${err.message}`))
  }
}

function isVirtualOrder(orderId: string | number | undefined): boolean {
  return String(orderId ?? '').startsWith('virtual')
}

function parsePercent(source: string): number {
  const trimmed = source.trim()
  if (trimmed.endsWith('%')) {
    return Number(trimmed.replace('%', '')) / 100
  }
  return Number(trimmed)
}

function resolveSymbolParts(symbol: string) {
  const quotes = ['USDT', 'BUSD', 'USDC', 'BTC', 'ETH']
  for (const quote of quotes) {
    if (symbol.endsWith(quote)) {
      return {
        baseAsset: symbol.slice(0, symbol.length - quote.length),
        quoteAsset: quote
      }
    }
  }
  return {
    baseAsset: symbol.slice(0, 3),
    quoteAsset: symbol.slice(3)
  }
}

function deriveAveragePrice(order: any, fallbackQty: number): number | undefined {
  if (!order) return undefined
  const executedQty = Number(order.executedQty || fallbackQty)
  const quoteQty = Number(order.cummulativeQuoteQty || 0)
  if (executedQty > 0 && quoteQty > 0) {
    return quoteQty / executedQty
  }
  const price = Number(order.price || 0)
  return price > 0 ? price : undefined
}

function calculatePnl(side: PositionSide, entryPrice: number, exitPrice: number, quantity: number): number {
  const direction = side === PositionSide.LONG ? 1 : -1
  return (exitPrice - entryPrice) * quantity * direction
}

class PriceFeed {
  private client = new BinanceClient()
  private cache = new Map<string, { price: number; timestamp: number }>()
  private ttl = 2000

  async getPrice(symbol: string): Promise<number> {
    const cached = this.cache.get(symbol)
    if (cached && Date.now() - cached.timestamp < this.ttl) {
      return cached.price
    }
    const price = await this.client.getCurrentPrice(symbol)
    this.cache.set(symbol, { price, timestamp: Date.now() })
    return price
  }
}

export class RetestStrategy implements IStrategy {
  readonly name = 'retest' as const

  private prisma = new PrismaClient()
  private kafka = KafkaService.getInstance()
  private producer = this.kafka ? this.kafka.getProducer() : null
  private consumer = this.kafka ? this.kafka.createConsumer('smc-retest-strategy') : null
  private userServices = new Map<string, ManagedUser>()
  private priceFeed = new PriceFeed()

  // Retest-specific components
  private signalQueue = new PendingSignalQueue()
  private entryFilter = new RetestEntryFilter()

  // Position tracking
  private positions = new Map<string, ManagedPosition>()
  private breakEvenRuntime = new Map<string, BreakEvenRuntime>()

  // User data streams
  private userStreams = new Map<string, BinanceUserDataStream>()

  // Pending stop loss queue (when balance is locked)
  private pendingStopLoss = new Map<string, PendingStopLoss>()

  // Lock to prevent multiple closePosition calls for same position
  private closingPositions = new Set<string>()

  // Intervals
  private priceLoopHandle?: NodeJS.Timeout
  private cleanupHandle?: NodeJS.Timeout
  private heartbeatHandle?: NodeJS.Timeout
  private spotSyncHandle?: NodeJS.Timeout

  // Rejection logging throttle
  private lastRejectionLog = new Map<string, number>()

  async start(): Promise<void> {
    if (!this.kafka || !this.consumer) {
      console.error('[Retest] Kafka not configured - cannot start')
      return
    }

    console.log('[Retest] Starting retest strategy (full-featured)...')
    const config = getRetestParams()
    console.log('[Retest] Config:', JSON.stringify(config, null, 2))

    this.bootstrapUsers()
    await this.syncBinanceTime()
    await this.bootstrapPositions()
    this.startUserStreams()
    await this.startConsumer()
    this.startPriceLoop()
    this.startCleanupLoop()
    this.startSpotSync()
    this.startHeartbeat()

    console.log(`[Retest] Strategy ready. Positions: ${this.positions.size}, Pending signals: ${this.signalQueue.size}`)
  }

  async stop(): Promise<void> {
    if (this.priceLoopHandle) clearInterval(this.priceLoopHandle)
    if (this.cleanupHandle) clearInterval(this.cleanupHandle)
    if (this.heartbeatHandle) clearInterval(this.heartbeatHandle)
    if (this.spotSyncHandle) clearInterval(this.spotSyncHandle)

    for (const stream of this.userStreams.values()) {
      await stream.close()
    }
    this.userStreams.clear()

    if (this.consumer) {
      try {
        await this.consumer.disconnect()
      } catch (e: any) {
        console.warn(`[Retest] Consumer disconnect: ${e.message}`)
      }
    }

    if (this.kafka) {
      await this.kafka.disconnect()
    }

    await this.prisma.$disconnect()
    console.log('[Retest] Strategy stopped')
  }

  private bootstrapUsers() {
    const profiles = loadMultiUserConfig()
      .users.filter(user => user.active && user.defensiveStrategy)

    if (profiles.length === 0) {
      console.warn('[Retest] No active users with defensive strategy. Exiting.')
      process.exit(0)
    }

    profiles.forEach(profile => {
      const serviceMap = new Map<TradingModeType, OrderService>()
      serviceMap.set(profile.trading, OrderService.create(profile.id))
      this.userServices.set(profile.id, { profile, orderServices: serviceMap })
      console.log(`[Retest] User: ${profile.id} | trading=${profile.trading} | BE=${profile.breakEven?.enabled ? 'ON' : 'OFF'}`)
    })
  }

  private async syncBinanceTime() {
    for (const [, managed] of this.userServices) {
      const orderService = managed.orderServices.get(managed.profile.trading)
      if (orderService?.isLiveTrading()) {
        try {
          await orderService.syncTime(true)
          return
        } catch (err: any) {
          console.error(`[Retest] Time sync failed: ${err.message}`)
        }
      }
    }
  }

  private async bootstrapPositions() {
    const records = await this.prisma.positionState.findMany({
      where: { status: PositionStatus.ACTIVE }
    })

    for (const record of records) {
      const user = this.userServices.get(record.userRef)
      if (!user) continue
      this.positions.set(record.id, { record, user })

      // Restore break-even runtime from strategyConfig if available
      const config = record.strategyConfig as any
      if (config?.runtime) {
        this.breakEvenRuntime.set(record.id, config.runtime)
      } else {
        this.breakEvenRuntime.set(record.id, {
          peakPrice: Number(record.entryPrice),
          troughPrice: Number(record.entryPrice)
        })
      }
    }

    console.log(`[Retest] Loaded ${this.positions.size} positions`)
  }

  // ==================== USER DATA STREAM ====================

  private startUserStreams() {
    for (const [userId, managed] of this.userServices.entries()) {
      if (managed.profile.trading !== 'spot') continue
      const orderService = this.getOrderService(managed, 'spot')
      if (!orderService.isLiveTrading()) continue
      if (this.userStreams.has(userId)) continue

      const stream = orderService.startUserDataStream(payload =>
        this.handleUserStreamEvent(managed, payload)
      )
      if (stream) {
        this.userStreams.set(userId, stream)
        console.log(`[Retest] User stream started for ${userId}`)
      }
    }
  }

  private async handleUserStreamEvent(user: ManagedUser, payload: any) {
    if (!payload || payload.e !== 'outboundAccountPosition') return
    const balances = payload.B || []
    if (!Array.isArray(balances) || balances.length === 0) return

    const now = Date.now()
    for (const entry of balances) {
      const asset = entry.a
      const free = Number(entry.f || 0)
      const locked = Number(entry.l || 0)
      if (!asset || !Number.isFinite(free)) continue

      // Try to place pending SL orders
      for (const [positionId, pending] of this.pendingStopLoss.entries()) {
        if (pending.userId !== user.profile.id || pending.baseAsset !== asset) continue
        if (pending.lastAttempt && now - pending.lastAttempt < 2000) continue
        pending.lastAttempt = now
        await this.tryPlacePendingStopLoss(positionId, pending, free)
      }

      // Check for external closes
      await this.checkSpotBalanceClosure(user, asset, free, locked)
    }
  }

  private async checkSpotBalanceClosure(user: ManagedUser, asset: string, free: number, locked: number) {
    if (free + locked > SPOT_DUST_THRESHOLD) return

    for (const [positionId, managed] of this.positions.entries()) {
      if (managed.record.userRef !== user.profile.id) continue
      if (managed.record.tradingMode !== 'spot') continue
      const { baseAsset } = resolveSymbolParts(managed.record.symbol)
      if (baseAsset !== asset) continue

      const orderService = this.getOrderService(managed.user, 'spot')
      if (!orderService.isLiveTrading()) continue

      const openOrders = await orderService.getOpenOrders(managed.record.symbol)
      if (openOrders === null || openOrders.length > 0) continue

      await this.closePosition(managed, 'External close (spot balance)', undefined, { skipExchange: true })
      this.pendingStopLoss.delete(positionId)
      return
    }
  }

  private async tryPlacePendingStopLoss(positionId: string, pending: PendingStopLoss, freeBalance: number) {
    const managed = this.positions.get(positionId)
    if (!managed) {
      this.pendingStopLoss.delete(positionId)
      return
    }

    const orderService = this.getOrderService(managed.user, managed.record.tradingMode as TradingModeType)
    const slQuantity = Math.min(pending.quantity, freeBalance)
    if (!Number.isFinite(slQuantity) || slQuantity <= 0) return

    const slOrder = await orderService.placeStopLossOrder(pending.symbol, slQuantity, pending.stopPrice)
    if (!slOrder || !slOrder.orderId) return

    await this.prisma.positionState.update({
      where: { id: managed.record.id },
      data: {
        activeExitOrderId: String(slOrder.orderId),
        activeExitPrice: new Prisma.Decimal(pending.stopPrice)
      }
    })

    this.pendingStopLoss.delete(positionId)
    console.log(`[Retest] ${managed.user.profile.id} placed pending SL for ${pending.symbol} @ ${pending.stopPrice.toFixed(4)}`)
  }

  // ==================== SPOT SYNC ====================

  private startSpotSync() {
    const interval = Number(process.env.SPOT_SYNC_INTERVAL || 60000)
    const run = () => this.syncSpotBalances().catch(err => console.error(`[Retest] Spot sync failed: ${err.message}`))
    run()
    this.spotSyncHandle = setInterval(run, interval)
  }

  private async syncSpotBalances() {
    for (const [, managed] of this.userServices) {
      if (managed.profile.trading !== 'spot') continue
      const orderService = this.getOrderService(managed, 'spot')
      if (!orderService.isLiveTrading()) continue

      const userPositions = Array.from(this.positions.values()).filter(
        pos => pos.record.userRef === managed.profile.id &&
               pos.record.tradingMode === 'spot' &&
               pos.record.status === PositionStatus.ACTIVE
      )

      for (const pos of userPositions) {
        const { baseAsset } = resolveSymbolParts(pos.record.symbol)
        const balanceDetail = await orderService.getBaseAssetBalanceDetail(pos.record.symbol)
        const totalBalance = balanceDetail.free + balanceDetail.locked
        const price = await this.safeGetPrice(pos.record.symbol)
        const notional = price ? price * totalBalance : 0

        if (totalBalance <= SPOT_DUST_THRESHOLD || (notional > 0 && notional < SPOT_MIN_NOTIONAL)) {
          const openOrders = await orderService.getOpenOrders(pos.record.symbol)
          if (openOrders && openOrders.length === 0) {
            await this.closePosition(pos, 'Dust/min notional', price, { skipExchange: true })
          }
        }
      }
    }
  }

  // ==================== KAFKA CONSUMER ====================

  private async startConsumer() {
    if (!this.consumer) return

    await this.consumer.connect()
    await this.consumer.subscribe({ topic: kafkaConfig.orderTopic, fromBeginning: false })

    this.consumer.run({
      eachMessage: async ({ message }) => {
        if (!message.value) return
        try {
          const decision: OrderDecisionMessage = JSON.parse(message.value.toString())
          await this.handleOrderDecision(decision)
        } catch (error: any) {
          console.error(`[Retest] Message processing error: ${error.message}`)
        }
      }
    })
  }

  // ==================== PRICE LOOP ====================

  private startPriceLoop() {
    this.priceLoopHandle = setInterval(() => this.checkPrices(), POLL_INTERVAL)
  }

  private startCleanupLoop() {
    this.cleanupHandle = setInterval(async () => {
      this.signalQueue.cleanupExpired()
      await this.retryFailedDbPositions()
    }, CLEANUP_INTERVAL)
  }

  /**
   * Retry saving positions that failed to save to DB
   */
  private async retryFailedDbPositions() {
    for (const [posId, managed] of this.positions) {
      const config = managed.record.strategyConfig as { dbFailed?: boolean; orderResponse?: any } | null
      if (!config?.dbFailed) continue

      try {
        // Try to create in DB
        const newRecord = await this.prisma.positionState.create({
          data: {
            userRef: managed.record.userRef,
            symbol: managed.record.symbol,
            interval: managed.record.interval,
            side: managed.record.side,
            tradingMode: managed.record.tradingMode,
            entryPrice: managed.record.entryPrice,
            positionSize: managed.record.positionSize,
            status: managed.record.status,
            strategyConfig: {
              ...config,
              dbFailed: undefined,
              orderResponse: undefined
            } as unknown as Prisma.InputJsonValue,
            currentTakeProfit: managed.record.currentTakeProfit,
            currentStopLoss: managed.record.currentStopLoss,
            entryOrderPayload: managed.record.entryOrderPayload as Prisma.InputJsonValue,
            activeExitOrderId: managed.record.activeExitOrderId,
            activeExitPrice: managed.record.activeExitPrice,
            notes: managed.record.notes?.replace(' [DB_FAILED]', '')
          }
        })

        // Update tracking with real DB record
        this.positions.delete(posId)
        this.breakEvenRuntime.delete(posId)
        this.positions.set(newRecord.id, { record: newRecord, user: managed.user })
        const runtime = this.breakEvenRuntime.get(posId)
        if (runtime) {
          this.breakEvenRuntime.set(newRecord.id, runtime)
        }

        console.log(`[Retest] DB recovery success: ${managed.record.symbol} now tracked as ${newRecord.id}`)
        notifyTelegram(`✅ [Retest] ${managed.user.profile.id} ${managed.record.symbol} DB recovered, position now properly tracked`, managed.user.profile.telegramId)
      } catch (err: any) {
        // Still failing, will retry next interval
        console.warn(`[Retest] DB retry failed for ${managed.record.symbol}: ${err.message}`)
      }
    }
  }

  private startHeartbeat() {
    this.heartbeatHandle = startHeartbeat(
      'retest-strategy',
      () => `positions=${this.positions.size} pending=${this.signalQueue.size}`,
      60000
    )
  }

  // ==================== ORDER DECISION HANDLING ====================

  private async handleOrderDecision(decision: OrderDecisionMessage) {
    if (decision.direction === 'none') return

    for (const [, user] of this.userServices) {
      const side = decision.direction === 'buy' ? PositionSide.LONG : PositionSide.SHORT

      const existing = this.findActivePosition(user.profile.id, decision.symbol, side)
      if (existing) {
        console.log(`[Retest] Skip ${decision.symbol} ${side} - position exists`)
        continue
      }

      // For sell signals with existing LONG - check reversal protection
      if (decision.direction === 'sell') {
        const longPos = this.findActivePosition(user.profile.id, decision.symbol, PositionSide.LONG)
        if (longPos) {
          const params = getRetestParams()
          const entryTime = longPos.record.createdAt.getTime()
          const elapsed = (Date.now() - entryTime) / 1000

          if (elapsed < params.minTradeLifetimeSec) {
            console.log(`[Retest] ${user.profile.id} ${decision.symbol} reversal blocked: ${params.minTradeLifetimeSec - elapsed}s remaining`)
            continue
          }

          const price = await this.safeGetPrice(decision.symbol)
          await this.closePosition(longPos, 'Reversal signal', price)
          continue
        }
      }

      // Queue signal for retest
      this.signalQueue.addSignal({
        symbol: decision.symbol,
        side,
        signalPrice: decision.eventPrice,
        impulseHigh: decision.eventPrice * (side === PositionSide.LONG ? 1.005 : 1.01),
        impulseLow: decision.eventPrice * (side === PositionSide.LONG ? 0.99 : 0.995),
        signal: decision.signal,
        level: decision.level,
        structure: decision.structure,
        interval: decision.interval
      })
    }
  }

  // ==================== PRICE CHECKING ====================

  private async checkPrices() {
    await this.checkPendingSignals()
    await this.checkActivePositions()
  }

  private async checkPendingSignals() {
    const signals = this.signalQueue.getAllSignals()

    for (const signal of signals) {
      try {
        const price = await this.priceFeed.getPrice(signal.symbol)

        if (this.entryFilter.isStructureBroken(signal, price)) {
          console.log(`[Retest] ${signal.symbol} structure broken at ${price.toFixed(4)}`)
          this.signalQueue.removeSignal(signal.symbol, signal.side)
          continue
        }

        const pullback = this.entryFilter.calculatePullbackPercent(signal, price)

        for (const [, user] of this.userServices) {
          if (this.findActivePosition(user.profile.id, signal.symbol, signal.side)) continue

          const slPercent = parsePercent(user.profile.SL)
          const tpPercent = parsePercent(user.profile.TP)
          const evaluation = this.entryFilter.evaluate(signal, price, slPercent, tpPercent)

          if (evaluation.shouldEnter) {
            // For spot SHORT - check if user has base asset to sell
            if (signal.side === PositionSide.SHORT && user.profile.trading === 'spot') {
              const orderService = this.getOrderService(user, 'spot')
              if (orderService.isLiveTrading()) {
                const baseBalance = await orderService.getBaseAssetBalance(signal.symbol)
                if (!baseBalance || baseBalance < 0.0001) {
                  console.log(`[Retest] Skip SHORT ${signal.symbol} for ${user.profile.id} - no base asset (spot)`)
                  continue
                }
              }
            }

            console.log(
              `[Retest] Entry triggered: ${signal.symbol} ${signal.side} @ ${price.toFixed(4)} | ` +
              `pullback=${(pullback * 100).toFixed(1)}% | SL=${evaluation.stopLossPrice?.toFixed(4)}`
            )

            await this.executeEntry(user, signal, price, evaluation.stopLossPrice!, evaluation.takeProfitPrice!)
            this.signalQueue.removeSignal(signal.symbol, signal.side)
          } else {
            // Log rejection reason periodically (not every tick)
            const key = `${signal.symbol}-${signal.side}-rejection`
            const now = Date.now()
            const lastLog = this.lastRejectionLog.get(key) || 0
            if (now - lastLog > 30000) { // Log every 30 seconds
              console.log(`[Retest] ${signal.symbol} ${signal.side} @ ${price.toFixed(4)}: ${evaluation.reason}`)
              this.lastRejectionLog.set(key, now)
            }
          }
        }
      } catch (error: any) {
        console.error(`[Retest] Signal check error ${signal.symbol}: ${error.message}`)
      }
    }
  }

  private async checkActivePositions() {
    for (const [id, managed] of this.positions) {
      try {
        const price = await this.priceFeed.getPrice(managed.record.symbol)
        await this.evaluatePosition(managed, price)
      } catch (error: any) {
        console.error(`[Retest] Position check error ${id}: ${error.message}`)
      }
    }
  }

  // ==================== POSITION EVALUATION WITH BREAK-EVEN ====================

  private async evaluatePosition(managed: ManagedPosition, price: number) {
    const runtime = this.breakEvenRuntime.get(managed.record.id) || {
      peakPrice: Number(managed.record.entryPrice),
      troughPrice: Number(managed.record.entryPrice)
    }

    const entryPrice = Number(managed.record.entryPrice)
    const side = managed.record.side
    const orderService = this.getOrderService(managed.user, managed.record.tradingMode as TradingModeType)

    // Update peak/trough
    if (side === PositionSide.LONG) {
      runtime.peakPrice = Math.max(runtime.peakPrice ?? entryPrice, price)
    } else {
      runtime.troughPrice = Math.min(runtime.troughPrice ?? entryPrice, price)
    }

    let stopLoss = Number(managed.record.currentStopLoss)
    const takeProfit = Number(managed.record.currentTakeProfit)
    const activeExitOrderId = managed.record.activeExitOrderId
    const activeExitPrice = managed.record.activeExitPrice ? Number(managed.record.activeExitPrice) : null

    // Check if exit order was filled externally
    if (activeExitOrderId && orderService.isLiveTrading()) {
      const exitOrder = await orderService.fetchOrder(managed.record.symbol, activeExitOrderId)
      if (exitOrder?.status?.toUpperCase() === 'FILLED') {
        const exitPrice = deriveAveragePrice(exitOrder, Number(managed.record.positionSize)) ?? price
        await this.closePosition(managed, 'SL order filled', exitPrice, { skipExchange: true, exitOrder })
        return
      }
    }

    // Break-even logic
    const breakEvenConfig = managed.user.profile.breakEven
    if (breakEvenConfig?.enabled) {
      const newStop = this.calculateBreakEvenStop(managed, runtime, entryPrice, price, side)
      if (newStop !== null) {
        const previousStep = runtime.breakEvenStep ?? 0
        if (side === PositionSide.LONG && newStop > stopLoss) {
          stopLoss = newStop
        } else if (side === PositionSide.SHORT && newStop < stopLoss) {
          stopLoss = newStop
        }

        // Update SL order on exchange if step changed OR if SL is better than current
        const stepChanged = runtime.breakEvenStep !== previousStep
        const slBetter = side === PositionSide.LONG
          ? stopLoss > (activeExitPrice ?? 0) + 0.0001
          : stopLoss < (activeExitPrice ?? Infinity) - 0.0001

        if ((stepChanged || slBetter) && activeExitOrderId && activeExitPrice !== null && slBetter) {
          try {
            const cancelled = await orderService.cancelOrder(managed.record.symbol, activeExitOrderId)
            if (cancelled) {
              const newSlOrder = await orderService.placeStopLossOrder(
                managed.record.symbol,
                Number(managed.record.positionSize),
                stopLoss
              )
              if (newSlOrder?.orderId) {
                // Update in-memory record FIRST to prevent repeated updates
                managed.record.activeExitOrderId = String(newSlOrder.orderId)
                managed.record.activeExitPrice = new Prisma.Decimal(stopLoss)
                managed.record.currentStopLoss = new Prisma.Decimal(stopLoss)

                // Then try DB update (may fail if DB is down)
                try {
                  await this.prisma.positionState.update({
                    where: { id: managed.record.id },
                    data: {
                      activeExitOrderId: String(newSlOrder.orderId),
                      activeExitPrice: new Prisma.Decimal(stopLoss),
                      currentStopLoss: new Prisma.Decimal(stopLoss)
                    }
                  })
                } catch (dbErr: any) {
                  console.warn(`[Retest] BE SL DB update failed ${managed.record.symbol}: ${dbErr.message} (in-memory updated)`)
                }

                console.log(`[Retest] ${managed.user.profile.id} BE step ${runtime.breakEvenStep} SL=${stopLoss.toFixed(4)} (was ${activeExitPrice.toFixed(4)})`)
                const beEntryPayload = managed.record.entryOrderPayload as { virtual?: boolean } | null
                const beIsRealTrade = !(beEntryPayload?.virtual ?? false)
                notifyTelegramTagged(managed.user, `[Retest] ${managed.record.symbol} SL updated: ${activeExitPrice.toFixed(4)} → ${stopLoss.toFixed(4)}`, beIsRealTrade)
              }
            }
          } catch (beErr: any) {
            if (beErr.message?.includes('429') || beErr.response?.status === 429) {
              console.warn(`[Retest] Rate limited on BE SL update ${managed.record.symbol}, will retry next tick`)
            } else {
              console.warn(`[Retest] BE SL update failed ${managed.record.symbol}: ${beErr.message}`)
            }
          }
        }
      }
    }

    // Trail stop (never goes back)
    if (runtime.trailStop !== undefined) {
      if (side === PositionSide.LONG) {
        stopLoss = Math.max(stopLoss, runtime.trailStop)
      } else {
        stopLoss = Math.min(stopLoss, runtime.trailStop)
      }
    }
    runtime.trailStop = stopLoss
    this.breakEvenRuntime.set(managed.record.id, runtime)

    // Check SL/TP hits
    if (side === PositionSide.LONG) {
      if (price <= stopLoss) {
        await this.closePosition(managed, 'STOP_LOSS', price)
        return
      }
      if (price >= takeProfit && !breakEvenConfig?.enabled) {
        await this.closePosition(managed, 'TAKE_PROFIT', price)
        return
      }
    } else {
      if (price >= stopLoss) {
        await this.closePosition(managed, 'STOP_LOSS', price)
        return
      }
      if (price <= takeProfit && !breakEvenConfig?.enabled) {
        await this.closePosition(managed, 'TAKE_PROFIT', price)
        return
      }
    }

    // Update DB with current SL
    await this.prisma.positionState.update({
      where: { id: managed.record.id },
      data: {
        currentStopLoss: new Prisma.Decimal(stopLoss),
        strategyConfig: { ...managed.record.strategyConfig as any, runtime } as unknown as Prisma.InputJsonValue
      }
    })
  }

  private calculateBreakEvenStop(
    managed: ManagedPosition,
    runtime: BreakEvenRuntime,
    entryPrice: number,
    currentPrice: number,
    side: PositionSide
  ): number | null {
    const breakEven = managed.user.profile.breakEven
    if (!breakEven?.enabled) return null

    const stepsConfig = breakEven.steps?.map(s => parsePercent(String(s)))
    const stepPercent = parsePercent(breakEven.step || breakEven.profit || '0.6%')

    const referencePrice = side === PositionSide.LONG
      ? runtime.peakPrice ?? currentPrice
      : runtime.troughPrice ?? currentPrice

    const profitPercent = side === PositionSide.LONG
      ? (referencePrice - entryPrice) / entryPrice
      : (entryPrice - referencePrice) / entryPrice

    const getThreshold = (step: number): number => {
      if (stepsConfig && stepsConfig.length > 0) {
        if (step <= stepsConfig.length) return stepsConfig[step - 1]
        return stepsConfig[stepsConfig.length - 1] + (step - stepsConfig.length) * 0.003
      }
      if (step === 1) return stepPercent
      if (step === 2) return stepPercent + stepPercent * (2 / 3)
      if (step === 3) return stepPercent * 2
      return stepPercent * 2 + (step - 3) * (stepPercent / 2)
    }

    let achievedStep = 0
    for (let s = 1; s <= 100; s++) {
      if (profitPercent >= getThreshold(s)) achievedStep = s
      else break
    }

    const currentStep = runtime.breakEvenStep ?? 0
    if (achievedStep > currentStep) {
      runtime.breakEvenStep = achievedStep
    }

    const activeStep = runtime.breakEvenStep ?? 0
    if (activeStep < 1) return null

    // plus is the offset from entry price (e.g., "0.05%" means entry + 0.05%)
    const plusValue = breakEven.plus || '0'
    const isPercent = plusValue.trim().endsWith('%')

    if (isPercent) {
      const plus = parsePercent(plusValue)
      return side === PositionSide.LONG
        ? entryPrice * (1 + plus)
        : entryPrice * (1 - plus)
    } else {
      // Treat as percent if small value (< 1 means likely 0.05 = 0.05%)
      const numValue = Number(plusValue)
      const plus = numValue < 1 ? numValue / 100 : numValue / entryPrice
      return side === PositionSide.LONG
        ? entryPrice * (1 + plus)
        : entryPrice * (1 - plus)
    }
  }

  // ==================== ENTRY EXECUTION ====================

  private async executeEntry(
    user: ManagedUser,
    signal: PendingSignal,
    entryPrice: number,
    stopLoss: number,
    takeProfit: number
  ) {
    const orderService = this.getOrderService(user, user.profile.trading as TradingModeType)

    try {
      const orderResult = await orderService.submitMarketOrder(
        signal.symbol,
        signal.side === PositionSide.LONG ? 'buy' : 'sell'
      )

      let order = orderResult.response
      if (!orderResult.isVirtual) {
        order = await orderService.ensureOrderExecution(signal.symbol, order)
      }

      const executedQty = orderService.netQuantityFromOrder(order, signal.symbol)
      if (executedQty <= 0) {
        console.error(`[Retest] ${user.profile.id} ${signal.symbol} order rejected`)
        notifyTelegram(`[Retest] ${user.profile.id} order ${signal.symbol} rejected`, user.profile.telegramId)
        return
      }

      const actualEntry = executedQty > 0 && order.cummulativeQuoteQty
        ? Number(order.cummulativeQuoteQty) / executedQty
        : entryPrice

      // CRITICAL: Order executed on Binance - we MUST track it even if DB fails
      let record: PositionStateWithJson | null = null
      let dbFailed = false

      try {
        record = await this.prisma.positionState.create({
          data: {
            userRef: user.profile.id,
            symbol: signal.symbol,
            interval: signal.originalSignal.interval,
            side: signal.side,
            tradingMode: user.profile.trading,
            entryPrice: new Prisma.Decimal(actualEntry),
            positionSize: new Prisma.Decimal(executedQty),
            status: PositionStatus.ACTIVE,
            strategyConfig: {
              strategy: 'retest',
              signal: signal.originalSignal,
              runtime: { peakPrice: actualEntry, troughPrice: actualEntry }
            } as unknown as Prisma.InputJsonValue,
            currentTakeProfit: new Prisma.Decimal(takeProfit),
            currentStopLoss: new Prisma.Decimal(stopLoss),
            entryOrderPayload: { response: order, virtual: orderResult.isVirtual } as unknown as Prisma.InputJsonValue,
            notes: `RETEST ${signal.originalSignal.signal} @ ${signal.signalPrice.toFixed(2)}`
          }
        })
      } catch (dbErr: any) {
        dbFailed = true
        console.error(`[Retest] DB FAILED but order executed! ${signal.symbol}: ${dbErr.message}`)
        notifyTelegram(`🚨 CRITICAL: ${user.profile.id} ${signal.symbol} ORDER EXECUTED but DB failed! Tracking in memory. Entry=${actualEntry.toFixed(4)} qty=${executedQty.toFixed(6)}`, user.profile.telegramId)

        // Create a temporary in-memory record with a temp ID
        const tempId = `temp-${Date.now()}-${signal.symbol}`
        record = {
          id: tempId,
          userRef: user.profile.id,
          symbol: signal.symbol,
          interval: signal.originalSignal.interval,
          side: signal.side,
          tradingMode: user.profile.trading,
          entryPrice: new Prisma.Decimal(actualEntry),
          positionSize: new Prisma.Decimal(executedQty),
          status: PositionStatus.ACTIVE,
          strategyConfig: {
            strategy: 'retest',
            signal: signal.originalSignal,
            runtime: { peakPrice: actualEntry, troughPrice: actualEntry },
            dbFailed: true,
            orderResponse: order
          } as unknown as Prisma.JsonValue,
          currentTakeProfit: new Prisma.Decimal(takeProfit),
          currentStopLoss: new Prisma.Decimal(stopLoss),
          entryOrderPayload: { response: order, virtual: orderResult.isVirtual } as unknown as Prisma.JsonValue,
          notes: `RETEST ${signal.originalSignal.signal} @ ${signal.signalPrice.toFixed(2)} [DB_FAILED]`,
          activeExitOrderId: null,
          activeExitPrice: null,
          exitPrice: null,
          quantityRealized: null,
          createdAt: new Date(),
          updatedAt: new Date()
        } as PositionStateWithJson
      }

      this.positions.set(record.id, { record, user })
      this.breakEvenRuntime.set(record.id, { peakPrice: actualEntry, troughPrice: actualEntry })

      // Place SL order - MUST do this even if DB failed
      let slQuantity = executedQty
      if (user.profile.trading === 'spot' && orderService.isLiveTrading()) {
        const availableBase = await orderService.getBaseAssetBalance(signal.symbol)
        if (Number.isFinite(availableBase) && availableBase > 0) {
          slQuantity = Math.min(executedQty, availableBase)
        }
      }

      const slOrder = await orderService.placeStopLossOrder(signal.symbol, slQuantity, stopLoss)
      if (slOrder?.orderId) {
        // Update in-memory record
        record.activeExitOrderId = String(slOrder.orderId)
        record.activeExitPrice = new Prisma.Decimal(stopLoss)

        if (!dbFailed) {
          await this.prisma.positionState.update({
            where: { id: record.id },
            data: {
              activeExitOrderId: String(slOrder.orderId),
              activeExitPrice: new Prisma.Decimal(stopLoss)
            }
          })
        }
        console.log(`[Retest] ${user.profile.id} SL placed for ${signal.symbol} @ ${stopLoss.toFixed(4)}${dbFailed ? ' [DB_FAILED]' : ''}`)
      } else if (orderService.isLiveTrading() && user.profile.trading === 'spot') {
        const { baseAsset } = resolveSymbolParts(signal.symbol)
        this.pendingStopLoss.set(record.id, {
          userId: user.profile.id,
          symbol: signal.symbol,
          stopPrice: stopLoss,
          quantity: executedQty,
          baseAsset
        })
        console.warn(`[Retest] ${user.profile.id} SL pending for ${signal.symbol} (waiting for balance)${dbFailed ? ' [DB_FAILED]' : ''}`)
      }

      const msg = `[Retest] ${user.profile.id} OPEN ${signal.symbol} ${signal.side} @ ${actualEntry.toFixed(4)} | qty=${executedQty.toFixed(6)} | SL=${stopLoss.toFixed(4)} | TP=${takeProfit.toFixed(4)}${dbFailed ? ' ⚠️[NO DB]' : ''}`
      console.log(msg)
      notifyTelegramTagged(user, msg, !orderResult.isVirtual)

      if (!dbFailed) {
        await this.emitProtectionEvent({
          userId: user.profile.id,
          positionId: record.id,
          symbol: signal.symbol,
          side: signal.side,
          action: 'OPEN',
          payload: { strategy: 'retest', entryPrice: actualEntry, stopLoss, takeProfit },
          timestamp: Date.now()
        })
      }

    } catch (error: any) {
      console.error(`[Retest] Entry failed ${signal.symbol}: ${error.message}`)
      notifyTelegram(`[Retest] ${user.profile.id} entry failed ${signal.symbol}: ${error.message}`, user.profile.telegramId)
    }
  }

  // ==================== POSITION CLOSING ====================

  private async closePosition(
    managed: ManagedPosition,
    reason: string,
    exitPrice?: number,
    options?: { skipExchange?: boolean; exitOrder?: BinanceOrderQueryResponse | null }
  ): Promise<void> {
    // Prevent multiple concurrent closePosition calls for same position
    const posKey = managed.record.id
    if (this.closingPositions.has(posKey)) {
      console.log(`[Retest] ${managed.record.symbol} already closing, skipping duplicate call`)
      return
    }
    this.closingPositions.add(posKey)

    const orderService = this.getOrderService(managed.user, managed.record.tradingMode as TradingModeType)
    let skipExchange = options?.skipExchange ?? false
    let resolvedExit = exitPrice
    let executedQty = Number(managed.record.positionSize)
    let finalReason = reason
    let providedExitOrder = options?.exitOrder

    try {
      // Check if SL order was filled first (before any other logic)
      if (managed.record.activeExitOrderId && !isVirtualOrder(managed.record.activeExitOrderId) && !skipExchange) {
        try {
          const exitOrder = await orderService.fetchOrder(managed.record.symbol, managed.record.activeExitOrderId)
          if (exitOrder?.status?.toUpperCase() === 'FILLED') {
            // SL was filled - use fill price, skip exchange, update reason
            resolvedExit = deriveAveragePrice(exitOrder, executedQty) ?? exitPrice
            finalReason = 'SL order filled'
            skipExchange = true
            providedExitOrder = exitOrder
            console.log(`[Retest] ${managed.user.profile.id} ${managed.record.symbol} SL was already filled`)
          } else if (exitOrder?.status?.toUpperCase() !== 'CANCELED') {
            // Cancel the SL order to unlock assets
            const cancelled = await orderService.cancelOrder(managed.record.symbol, managed.record.activeExitOrderId)
            if (cancelled) {
              console.log(`[Retest] ${managed.user.profile.id} SL cancelled for ${managed.record.symbol}`)
            }
            await new Promise(r => setTimeout(r, 500))
          }
        } catch (err: any) {
          if (err.message?.includes('429') || err.response?.status === 429) {
            console.warn(`[Retest] Rate limited on SL cancel ${managed.record.symbol}, waiting 5s...`)
            await new Promise(r => setTimeout(r, 5000))
          } else {
            console.warn(`[Retest] SL cancel failed ${managed.record.symbol}: ${err.message}`)
          }
        }
      }

      if (!skipExchange) {
        // Close position - sell the actual asset
        const qty = Number(managed.record.positionSize)
        if (qty > 0) {
          try {
            let closeQty = qty
            if (managed.user.profile.trading === 'spot' && orderService.isLiveTrading()) {
              const balanceDetail = await orderService.getBaseAssetBalanceDetail(managed.record.symbol)
              const totalBalance = balanceDetail.free + balanceDetail.locked

              if (balanceDetail.free > 0) {
                closeQty = balanceDetail.free
                console.log(`[Retest] ${managed.user.profile.id} closing ${managed.record.symbol} with FREE balance: ${closeQty}`)
              } else if (balanceDetail.locked > 0) {
                console.warn(`[Retest] ${managed.user.profile.id} ${managed.record.symbol} has ${balanceDetail.locked} LOCKED. Retrying SL cancel...`)
                const openOrders = await orderService.getOpenOrders(managed.record.symbol)
                if (openOrders && openOrders.length > 0) {
                  for (const order of openOrders) {
                    try {
                      await orderService.cancelOrder(managed.record.symbol, order.orderId)
                      console.log(`[Retest] Cancelled order ${order.orderId} for ${managed.record.symbol}`)
                    } catch (e: any) {
                      console.warn(`[Retest] Failed to cancel order ${order.orderId}: ${e.message}`)
                    }
                  }
                  await new Promise(r => setTimeout(r, 500))
                  const newBalance = await orderService.getBaseAssetBalance(managed.record.symbol)
                  if (newBalance > 0) {
                    closeQty = newBalance
                    console.log(`[Retest] ${managed.user.profile.id} closing ${managed.record.symbol} after unlock: ${closeQty}`)
                  }
                }
              } else if (totalBalance < 0.0001) {
                // No balance - externally closed, skip exchange and continue to DB update
                console.log(`[Retest] ${managed.user.profile.id} ${managed.record.symbol} no balance - externally closed`)
                finalReason = `${finalReason} (external close)`
                skipExchange = true
              }
            }

            if (!skipExchange) {
              const closeSide = managed.record.side === PositionSide.LONG ? 'sell' : 'buy'
              const closeResponse = await orderService.closePosition(managed.record.symbol, closeQty, closeSide)
              const ensured = await orderService.ensureOrderExecution(managed.record.symbol, closeResponse)
              executedQty = Number(ensured.executedQty || closeQty)
              const fillPrice = deriveAveragePrice(ensured, closeQty)
              if (fillPrice) resolvedExit = fillPrice
            }
          } catch (error: any) {
            console.error(`[Retest] Close position failed ${managed.record.symbol}: ${error.message}`)

            if (this.isBalanceMissingError(error)) {
              const balanceDetail = await orderService.getBaseAssetBalanceDetail(managed.record.symbol).catch(() => ({ free: 0, locked: 0 }))
              const totalBalance = balanceDetail.free + balanceDetail.locked
              const price = await this.safeGetPrice(managed.record.symbol)
              const notional = price ? price * totalBalance : 0

              if (totalBalance < 0.0001 || notional < 1) {
                // Asset is gone (dust), continue to DB update
                console.log(`[Retest] ${managed.user.profile.id} ${managed.record.symbol} externally closed (no balance)`)
                finalReason = `${finalReason} (external close)`
              } else {
                // Still has balance - DON'T mark as closed
                console.error(`[Retest] ${managed.user.profile.id} ${managed.record.symbol} close FAILED - still has ${totalBalance} (free=${balanceDetail.free}, locked=${balanceDetail.locked}, ~${notional.toFixed(2)} USDT)`)
                notifyTelegram(`⚠️ [Retest] ${managed.user.profile.id} ${managed.record.symbol} close failed! Manual intervention needed. Balance: ${totalBalance} (locked: ${balanceDetail.locked})`, managed.user.profile.telegramId)
                return // Don't mark as closed!
              }
            } else {
              return // Unknown error, don't mark as closed
            }
          }
        }
      } else {
        // skipExchange=true - use provided data
        if (!resolvedExit) resolvedExit = Number(managed.record.entryPrice)
        if (providedExitOrder) {
          executedQty = Number(providedExitOrder.executedQty || executedQty)
          resolvedExit = deriveAveragePrice(providedExitOrder, executedQty) ?? resolvedExit
        }
      }

      // Calculate PnL
      let pnlDetail = ''
      if (resolvedExit !== undefined) {
        const entryPriceForPnl = Number(managed.record.entryPrice)
        const pnlValue = calculatePnl(managed.record.side, entryPriceForPnl, resolvedExit, executedQty)
        pnlDetail = ` | PnL=${pnlValue >= 0 ? '+' : ''}${pnlValue.toFixed(4)}`
      }

      await this.prisma.positionState.update({
        where: { id: managed.record.id },
        data: {
          status: PositionStatus.CLOSED,
          notes: finalReason,
          exitPrice: resolvedExit ? new Prisma.Decimal(resolvedExit) : undefined,
          quantityRealized: new Prisma.Decimal(executedQty)
        }
      })

      this.positions.delete(managed.record.id)
      this.breakEvenRuntime.delete(managed.record.id)
      this.pendingStopLoss.delete(managed.record.id)

      const msg = `[Retest] ${managed.user.profile.id} CLOSE ${managed.record.symbol} ${finalReason} @ ${resolvedExit?.toFixed(4) ?? 'N/A'}${pnlDetail}`
      console.log(msg)
      const entryPayload = managed.record.entryOrderPayload as { virtual?: boolean } | null
      const isRealTrade = !(entryPayload?.virtual ?? false)
      notifyTelegramTagged(managed.user, msg, isRealTrade)

      await this.emitProtectionEvent({
        userId: managed.user.profile.id,
        positionId: managed.record.id,
        symbol: managed.record.symbol,
        side: managed.record.side,
        action: 'CLOSE',
        reason: finalReason,
        timestamp: Date.now()
      })
    } finally {
      // Always release the closing lock
      this.closingPositions.delete(posKey)
    }
  }

  // ==================== HELPERS ====================

  private isBalanceMissingError(error: any): boolean {
    const message: string | undefined = error?.message || error?.response?.data?.msg
    if (message && /insufficient|notional|invalid quantity/i.test(message)) return true
    const code = error?.response?.data?.code
    return code === -2010 || code === -1013 || code === -1102
  }

  private findActivePosition(userId: string, symbol: string, side: PositionSide): ManagedPosition | null {
    for (const pos of this.positions.values()) {
      if (pos.record.userRef === userId && pos.record.symbol === symbol && pos.record.side === side) {
        return pos
      }
    }
    return null
  }

  private getOrderService(user: ManagedUser, mode: TradingModeType): OrderService {
    if (!user.orderServices.has(mode)) {
      user.orderServices.set(mode, OrderService.createWithMode(user.profile.id, mode))
    }
    return user.orderServices.get(mode)!
  }

  private async safeGetPrice(symbol: string): Promise<number | undefined> {
    try {
      return await this.priceFeed.getPrice(symbol)
    } catch {
      return undefined
    }
  }

  private async emitProtectionEvent(message: ProtectionActionMessage) {
    try {
      if (!this.producer) return
      const producer = await this.producer
      await producer.send({
        topic: kafkaConfig.protectionTopic,
        messages: [{ key: message.positionId, value: JSON.stringify(message) }]
      })
    } catch (error: any) {
      console.error(`[Retest] Event emit failed: ${error.message}`)
    }
  }

}
