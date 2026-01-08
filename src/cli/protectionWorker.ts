#!/usr/bin/env node

import { Prisma, PrismaClient, PositionSide, PositionStatus } from '@prisma/client'
import { KafkaService } from '../integrations/kafkaService.js'
import { kafkaConfig } from '../config/kafka.js'
import { OrderService } from '../services/orderService.js'
import { StrategyEngine, StrategySnapshot, StrategyConfig } from '../services/protectionEngine.js'
import { OrderDecisionMessage, ProtectionActionMessage } from '../types/kafka.js'
import { BinanceClient } from '../data/binance.js'
import { TelegramService } from '../integrations/telegramService.js'
import { registerProcessHandlers, startHeartbeat } from '../utils/runtime.js'
import { loadMultiUserConfig, UserTradingProfile } from '../config/multiUser.js'
import { BinanceOrderResponse } from '../integrations/binanceGateway.js'
import { evaluateMinProfitGuard } from '../services/minProfitGuard.js'

const POLL_INTERVAL = Number(process.env.PROTECTION_POLL_INTERVAL || 15000)
const HOLD_NOTIFY_INTERVAL = Number(process.env.PROTECTION_HOLD_NOTIFY_INTERVAL || 300000)
const FUTURES_SYNC_INTERVAL = Number(process.env.FUTURES_SYNC_INTERVAL || 60000)
const SPOT_DUST_REPORT_MIN = Number(process.env.SPOT_DUST_REPORT_MIN || '0.1')
const SPOT_DUST_NOTIFY = process.env.SPOT_DUST_NOTIFY === 'true'

type TradingModeType = 'spot' | 'futures'

interface ManagedUser {
  profile: UserTradingProfile
  orderServices: Map<TradingModeType, OrderService>
}

interface ManagedPosition {
  record: PositionStateWithJson
  user: ManagedUser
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

class PriceFeed {
  private client = new BinanceClient()
  private cache = new Map<string, { price: number; timestamp: number }>()
  private ttl = 5000

  async getPrice(symbol: string) {
    const cached = this.cache.get(symbol)
    if (cached && Date.now() - cached.timestamp < this.ttl) {
      return cached.price
    }
    const price = await this.client.getCurrentPrice(symbol)
    this.cache.set(symbol, { price, timestamp: Date.now() })
    return price
  }
}

class ProtectionWorker {
  private prisma: PrismaClient = new PrismaClient()
  private kafka = KafkaService.getInstance()
  private producer = this.kafka ? this.kafka.getProducer() : null
  private consumer = this.kafka ? this.kafka.createConsumer('smc-protection-worker') : null
  private userServices = new Map<string, ManagedUser>()
  private positions = new Map<string, ManagedPosition>()
  private priceFeed = new PriceFeed()
  private priceLoopHandle?: NodeJS.Timeout
  private futuresSyncHandle?: NodeJS.Timeout
  private spotSyncHandle?: NodeJS.Timeout
  private checkingPositions = false
  private heartbeatHandle?: NodeJS.Timeout
  private consumerRestarting = false
  private holdNotifications = new Map<string, { reason: string; timestamp: number }>()

  async start() {
    if (!this.kafka || !this.consumer) {
      console.error('Kafka is not configured – protection worker cannot start.')
      return
    }

    this.bootstrapUsers()
    await this.bootstrapPositions()
    await this.startConsumer()
    this.startPriceLoop()
    this.startHeartbeat()
    this.startFuturesSync()
    if (process.env.SPOT_SYNC_ENABLED === 'true') {
      this.startSpotSync()
    } else {
      console.log('[spot-sync] disabled (set SPOT_SYNC_ENABLED=true to enable)')
    }

    console.log('Protection worker ready. Tracking positions:', this.positions.size)
  }

  private bootstrapUsers() {
    const profiles = loadMultiUserConfig()
      .users.filter(user => user.active && user.defensiveStrategy)
    if (profiles.length === 0) {
      console.warn('No active users with defensive strategy enabled. Exiting.')
      process.exit(0)
    }

    profiles.forEach(profile => {
      const serviceMap = new Map<TradingModeType, OrderService>()
      serviceMap.set(profile.trading, OrderService.create(profile.id))
      this.userServices.set(profile.id, {
        profile,
        orderServices: serviceMap
      })
      console.log(
        `[init] user ${profile.id} | telegram=${profile.telegramId} | trading=${profile.trading} | SL=${profile.SL} TP=${profile.TP}`
      )
    })
  }

  private async bootstrapPositions() {
    await this.reloadPositionsFromDatabase(true)
  }

  private async reloadPositionsFromDatabase(logAll = false) {
    const records = await this.runWithPrisma(client =>
      client.positionState.findMany({ where: { status: PositionStatus.ACTIVE } })
    )
    this.applyPositionRecords(records, logAll)
  }

  private applyPositionRecords(records: PositionStateWithJson[], logAll = false) {
    const previousIds = new Set(this.positions.keys())
    this.positions.clear()
    for (const record of records) {
      const user = this.userServices.get(record.userRef)
      if (!user) continue
      this.positions.set(record.id, { record, user })
      if (logAll || !previousIds.has(record.id)) {
        console.log(`[restore] Loaded position ${record.id} for ${record.userRef} (${record.symbol})`)
      }
    }
  }

  private async runWithPrisma<T>(
    operation: (client: PrismaClient) => Promise<T>,
    attempt = 1
  ): Promise<T> {
    try {
      return await operation(this.prisma)
    } catch (error: any) {
      if (this.shouldResetPrisma(error) && attempt <= 3) {
        console.warn(`[Protection] Prisma error detected (attempt ${attempt}): ${error.message}`)
        await this.resetPrismaClient()
        return this.runWithPrisma(operation, attempt + 1)
      }
      throw error
    }
  }

  private shouldResetPrisma(error: any) {
    if (error instanceof Prisma.PrismaClientInitializationError) return true
    if (error instanceof Prisma.PrismaClientRustPanicError) return true
    if (error instanceof Prisma.PrismaClientUnknownRequestError) return true
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      return error.code === 'P1001' || error.code === 'P1002'
    }
    return false
  }

  private async resetPrismaClient() {
    try {
      await this.prisma.$disconnect()
    } catch (error: any) {
      console.warn(`[Protection] Prisma disconnect error: ${error.message}`)
    }
    this.prisma = new PrismaClient()
    try {
      const records = await this.prisma.positionState.findMany({
        where: { status: PositionStatus.ACTIVE }
      })
      this.applyPositionRecords(records)
    } catch (error: any) {
      console.warn(`[Protection] Unable to reload positions after Prisma reset: ${error.message}`)
    }
  }

  private async startConsumer() {
    if (!this.consumer) return
    await this.consumer.connect()
    await this.consumer.subscribe({ topic: kafkaConfig.orderTopic, fromBeginning: false })
    this.consumer.on(this.consumer.events.CRASH, async event => {
      const reason = event.payload.error
      console.error(`[Protection] Kafka consumer crash: ${reason?.message || reason}`)
      await this.restartConsumer()
    })
    this.consumer
      .run({
        eachMessage: async ({ message }) => {
          if (!message.value) return
          try {
          const decision: OrderDecisionMessage = JSON.parse(message.value.toString())
          await this.handleOrderDecision(decision)
        } catch (error: any) {
          console.error(`Protection worker failed to process order decision: ${error.message}`)
        }
      }
    })
      .catch(async error => {
        console.error(`[Protection] Kafka consumer run failure: ${error.message}`)
        await this.restartConsumer()
      })
  }

  private startPriceLoop() {
    this.priceLoopHandle = setInterval(() => this.checkPositions(), POLL_INTERVAL)
  }

  private startHeartbeat() {
    if (this.heartbeatHandle) {
      clearInterval(this.heartbeatHandle)
    }
    this.heartbeatHandle = startHeartbeat(
      'protection-worker',
      () => `positions=${this.positions.size}`,
      60000
    )
  }

  private startFuturesSync() {
    if (this.futuresSyncHandle) {
      clearInterval(this.futuresSyncHandle)
    }
    const run = () =>
      this.syncFuturesPositions().catch(err =>
        console.error(`[futures-sync] failed: ${err.message}`)
      )
    run()
    this.futuresSyncHandle = setInterval(run, FUTURES_SYNC_INTERVAL)
  }

  private startSpotSync() {
    if (this.spotSyncHandle) {
      clearInterval(this.spotSyncHandle)
    }
    const interval = Number(process.env.SPOT_SYNC_INTERVAL || 60000)
    const run = () =>
      this.syncSpotBalances().catch(err =>
        console.error(`[spot-sync] failed: ${err.message}`)
      )
    run()
    this.spotSyncHandle = setInterval(run, interval)
  }

  private async syncFuturesPositions() {
    for (const [, managed] of this.userServices) {
      const orderService = this.getOrderServiceForMode(managed, 'futures')
      let remotePositions: any[] = []
      try {
        remotePositions = await orderService.listOpenFuturesPositions()
      } catch (error: any) {
        console.warn(
          `[futures-sync] unable to load positions for ${managed.profile.id}: ${error.message}`
        )
        continue
      }
      const userActivePositions = Array.from(this.positions.values()).filter(
        pos =>
          pos.record.userRef === managed.profile.id &&
          pos.record.tradingMode === 'futures' &&
          pos.record.status === PositionStatus.ACTIVE
      )
      const remoteKeys = new Set<string>()
      for (const remote of remotePositions) {
        const amount = Number(remote.positionAmt)
        if (!Number.isFinite(amount) || amount === 0) continue
        const side = amount > 0 ? PositionSide.LONG : PositionSide.SHORT
        const symbol = remote.symbol
        const key = `${symbol}:${side}`
        remoteKeys.add(key)
        const existing = userActivePositions.find(
          pos => pos.record.symbol === symbol && pos.record.side === side
        )
        if (existing) continue
        await this.restoreExternalFuturesPosition(managed, remote, side, Math.abs(amount)).catch(
          error => console.error(`[futures-sync] restore failed for ${symbol}: ${error.message}`)
        )
      }
      const orphaned = userActivePositions.filter(
        pos => !remoteKeys.has(`${pos.record.symbol}:${pos.record.side}`)
      )
      for (const orphan of orphaned) {
        const price = await this.safeCurrentPrice(orphan.record.symbol)
        await this.closePosition(orphan, 'External close detected', price, {
          skipExchange: true
        })
      }
    }
  }

  private async syncSpotBalances() {
    const dustThreshold = Number(process.env.SPOT_SYNC_DUST || '0.0001')
    const minNotional = Number(process.env.SPOT_SYNC_MIN_NOTIONAL || '5')
    for (const [, managed] of this.userServices) {
      if (managed.profile.trading !== 'spot') continue
      const orderService = this.getOrderServiceForMode(managed, 'spot')
      if (!orderService || !orderService.isLiveTrading()) continue
      let balances: Array<{ asset: string; free: string }> = []
      try {
        balances = await orderService.listSpotBalances()
      } catch (error: any) {
        console.warn(
          `[spot-sync] unable to load balances for ${managed.profile.id}: ${error.message}`
        )
        continue
      }
      const balanceMap = new Map<string, number>()
      for (const entry of balances) {
        const amount = parseFloat(entry.free)
        if (!Number.isFinite(amount) || amount <= dustThreshold) continue
        balanceMap.set(entry.asset, amount)
      }
      const dustReports: Array<{ asset: string; amount: number; value: number }> = []
      const userActivePositions = Array.from(this.positions.values()).filter(
        pos =>
          pos.record.userRef === managed.profile.id &&
          pos.record.tradingMode === 'spot' &&
          pos.record.status === PositionStatus.ACTIVE
      )
      for (const managedPos of userActivePositions) {
        const { baseAsset } = resolveSymbolParts(managedPos.record.symbol)
        const available = balanceMap.get(baseAsset) ?? 0
        const required = Number(managedPos.record.positionSize)
        const price = await this.safeCurrentPrice(managedPos.record.symbol)
        const notional = price ? price * required : 0
        if (notional > 0 && notional < minNotional) {
          if (notional >= SPOT_DUST_REPORT_MIN) {
            dustReports.push({
              asset: baseAsset,
              amount: required,
              value: notional
            })
          }
          await this.closePosition(
            managedPos,
            'Spot dust below min notional',
            price ?? Number(managedPos.record.entryPrice),
            { skipExchange: true }
          )
          balanceMap.set(baseAsset, Math.max((balanceMap.get(baseAsset) ?? 0) - required, 0))
          continue
        }
        if (available + dustThreshold < required) {
          const price = await this.safeCurrentPrice(managedPos.record.symbol)
          await this.closePosition(managedPos, 'External close detected (spot)', price, {
            skipExchange: true
          })
        } else {
          const remaining = available - required
          if (remaining <= dustThreshold) {
            balanceMap.delete(baseAsset)
          } else {
            balanceMap.set(baseAsset, remaining)
          }
        }
      }
      for (const [asset, amount] of balanceMap.entries()) {
        if (amount <= dustThreshold) continue
        const symbol = `${asset}USDT`
        if (this.findActivePosition(managed.profile.id, symbol, PositionSide.LONG)) continue
        const lastHistory = await this.runWithPrisma(client =>
          client.positionState.findFirst({
            where: { userRef: managed.profile.id, symbol },
            orderBy: { createdAt: 'desc' }
          })
        )
        if (!lastHistory) continue
        const price = await this.safeCurrentPrice(symbol)
        if (!price) continue
        const notional = price * amount
        if (notional < minNotional) {
          if (notional >= SPOT_DUST_REPORT_MIN) {
            dustReports.push({ asset, amount, value: notional })
          }
          continue
        }
        try {
          await this.restoreSpotPositionFromBalance(managed, symbol, amount, price)
        } catch (error: any) {
          console.error(`[spot-sync] restore failed for ${symbol}: ${error.message}`)
        }
      }
      if (dustReports.length > 0) {
        const summary = dustReports
          .map(
            entry =>
              `${entry.asset} ${entry.amount.toFixed(6)} (~${entry.value.toFixed(2)} USDT)`
          )
          .join(', ')
        console.log(`[spot-dust] ${managed.profile.id}: ${summary}`)
        if (SPOT_DUST_NOTIFY) {
          notifyTelegram(
            `[Protection] ${managed.profile.id} dust assets: ${summary}`,
            managed.profile.telegramId
          )
        }
      }
    }
  }


  private async restartConsumer(delayMs = 3000) {
    if (this.consumerRestarting) return
    this.consumerRestarting = true
    if (delayMs > 0) {
      await new Promise(resolve => setTimeout(resolve, delayMs))
    }
    try {
      if (this.consumer) {
        try {
          await this.consumer.disconnect()
        } catch (error: any) {
          console.warn(`[Protection] Consumer disconnect warning: ${error.message}`)
        }
      }
      this.consumer = this.kafka ? this.kafka.createConsumer('smc-protection-worker') : null
      if (!this.consumer) {
        throw new Error('Kafka unavailable for consumer restart')
      }
      await this.startConsumer()
      console.log('[Protection] Kafka consumer restarted successfully.')
    } catch (error: any) {
      console.error(`[Protection] Failed to restart Kafka consumer: ${error.message}`)
      this.consumerRestarting = false
      setTimeout(() => {
        this.restartConsumer(Math.min(delayMs * 2, 15000)).catch(err =>
          console.error(`[Protection] Consumer restart retry failed: ${err.message}`)
        )
      }, 5000)
      return
    }
    this.consumerRestarting = false
  }

  private async handleOrderDecision(decision: OrderDecisionMessage) {
    if (decision.direction === 'none') return
    for (const [, managedUser] of this.userServices) {
      if (decision.direction === 'buy') {
        await this.openPosition(managedUser, decision, PositionSide.LONG)
      } else if (decision.direction === 'sell') {
        await this.handleSellSignal(managedUser, decision)
      }
    }
  }

  private async handleSellSignal(user: ManagedUser, decision: OrderDecisionMessage) {
    const existingLong = this.findActivePosition(user.profile.id, decision.symbol, PositionSide.LONG)
    if (existingLong) {
      const price = await this.safeCurrentPrice(decision.symbol)
      await this.closePosition(existingLong, `Signal ${decision.signal}`, price)
      return
    }

    if (user.profile.trading !== 'spot') {
      const existingShort = this.findActivePosition(
        user.profile.id,
        decision.symbol,
        PositionSide.SHORT
      )
      if (!existingShort) {
        await this.openPosition(user, decision, PositionSide.SHORT)
      } else {
        await this.closePosition(existingShort, `Signal ${decision.signal}`)
      }
    }
  }

  private async openPosition(
    user: ManagedUser,
    decision: OrderDecisionMessage,
    side: PositionSide
  ) {
    if (this.findActivePosition(user.profile.id, decision.symbol, side)) {
      console.log(
        `[open-skip] ${user.profile.id} already has ${decision.symbol} ${side}, ignoring signal`
      )
      return
    }

    const strategyConfig = buildStrategyConfig(user.profile)
    const orderService = this.getOrderServiceForMode(user, user.profile.trading as TradingModeType)
    const balanceDetail = await orderService.getQuoteBalanceDetail(decision.symbol)
    console.log(
      `[balance] ${user.profile.id} ${decision.symbol} free=${balanceDetail.free.toFixed(
        4
      )} locked=${balanceDetail.locked.toFixed(4)} total=${balanceDetail.total.toFixed(4)}`
    )
    const guard = evaluateMinProfitGuard({
      profile: user.profile,
      quoteBalance: balanceDetail.free,
      price: decision.recheckPrice,
      tradingMode: user.profile.trading as TradingModeType
    })
    if (guard.skip) {
      const reason = guard.reason || 'Low potential profit'
      console.log(
        `[min-profit] ${user.profile.id} skip ${decision.symbol}: ${reason}`
      )
      notifyTelegram(
        `[Protection] ${user.profile.id} skip ${decision.symbol}: ${reason}`,
        user.profile.telegramId
      )
      return
    }
      const orderResult = await orderService.submitMarketOrder(
        decision.symbol,
        side === PositionSide.LONG ? 'buy' : 'sell'
      )
      let order = orderResult.response
      if (!orderResult.isVirtual) {
        order = await orderService.ensureOrderExecution(decision.symbol, order)
      }
      const executedQtyGross = Number(order.executedQty || 0)
      if (executedQtyGross <= 0) {
        const statusText =
          order.status && order.status !== 'REJECTED' ? `Order ${order.status}` : null
        const errorMessage = orderResult.error || statusText || 'Order rejected by exchange'
        console.error(
          `[open-failed] ${user.profile.id} ${decision.symbol} ${side} -> ${errorMessage}`
        )
        notifyTelegram(
          `[Protection] ${user.profile.id} order ${decision.symbol} ${side} skipped: ${errorMessage}`,
          user.profile.telegramId
        )
        return
      }
      const executedQtyNet = orderService.netQuantityFromOrder(order, decision.symbol)
    const entryPrice =
      executedQtyNet > 0 && order.cummulativeQuoteQty
        ? Number(order.cummulativeQuoteQty) / executedQtyNet
        : decision.recheckPrice

    const snapshot: StrategySnapshot = {
      config: strategyConfig,
      runtime: {
        peakPrice: entryPrice,
        troughPrice: entryPrice
      }
    }

    const takeProfit = StrategyEngine.computeTakeProfit(entryPrice, strategyConfig, side)
    const stopLoss = StrategyEngine.computeStopLoss(entryPrice, strategyConfig, side)

    const decimal = Prisma.Decimal
    const entryPayload = {
      requestedSide: side,
      symbol: decision.symbol,
        virtual: orderResult.isVirtual ?? false,
      error: orderResult.error,
      response: order,
      orderId: order.orderId,
      decidedAt: decision.decidedAt,
      spotAtDecision: decision.recheckPrice
    } as unknown as Prisma.InputJsonValue

    const record = await this.runWithPrisma(client =>
      client.positionState.create({
        data: {
          userRef: user.profile.id,
          symbol: decision.symbol,
          interval: decision.interval,
          side,
          tradingMode: user.profile.trading,
          entryPrice: new decimal(entryPrice),
          positionSize: new decimal(executedQtyNet),
          status: PositionStatus.ACTIVE,
          strategyConfig: snapshot as unknown as Prisma.InputJsonValue,
          currentTakeProfit: new decimal(takeProfit),
          currentStopLoss: new decimal(stopLoss),
          entryOrderPayload: entryPayload,
          notes: `Signal ${decision.signal}`
        }
      })
    )

    this.positions.set(record.id, { record, user })

    notifyTelegram(
      `[Protection] ${user.profile.id} opened ${decision.symbol} ${side} @ ${entryPrice.toFixed(
        4
      )} | qty=${executedQtyNet.toFixed(6)} | balance=${balanceDetail.free.toFixed(2)} ${
        balanceDetail.asset
      }`,
      user.profile.telegramId
    )
    await this.emitProtectionEvent({
      userId: user.profile.id,
      positionId: record.id,
      symbol: decision.symbol,
      side,
      action: 'OPEN',
      payload: { entryPrice, quantity: executedQtyNet },
      timestamp: Date.now()
    })
  }

  private async closePosition(
    position: ManagedPosition,
    reason: string,
    exitPrice?: number,
    options?: { skipExchange?: boolean }
  ): Promise<PositionStateWithJson | null> {
    const entryPayload = (position.record.entryOrderPayload ?? {}) as any
    const entryOrderId = entryPayload?.orderId ?? entryPayload?.response?.orderId
    const entryMarkedVirtual =
      entryPayload?.virtual === true ||
      entryPayload?.response?.virtual === true ||
      (typeof entryOrderId === 'string' && entryOrderId.startsWith('virtual'))
    const skipExchange = options?.skipExchange || entryMarkedVirtual

    let resolvedExit = exitPrice
    let executedQty = Number(position.record.positionSize)
    let exitOrderPayload: Prisma.InputJsonValue | undefined
    const mode = position.record.tradingMode as TradingModeType
    const orderService = this.getOrderServiceForMode(position.user, mode)
    if (!skipExchange) {
      try {
        const qty = Number(position.record.positionSize)
        if (qty > 0) {
          const closeSide = position.record.side === PositionSide.LONG ? 'sell' : 'buy'
          const orderResponse = await orderService.closePosition(
            position.record.symbol,
            qty,
            closeSide
          )
          const responseForPayload = await orderService.ensureOrderExecution(
            position.record.symbol,
            orderResponse
          )
          const netExecuted = orderService.netQuantityFromOrder(
            responseForPayload,
            position.record.symbol
          )
          executedQty =
            netExecuted > 0 ? netExecuted : Number(responseForPayload.executedQty || qty) || qty
          if (!resolvedExit) {
            resolvedExit = deriveAveragePrice(responseForPayload, qty)
          }
          const responseOrderId =
            responseForPayload.orderId !== undefined && responseForPayload.orderId !== null
              ? String(responseForPayload.orderId)
              : undefined
          exitOrderPayload = {
            symbol: position.record.symbol,
            requestedQty: qty,
            response: responseForPayload,
            orderId: responseOrderId,
            virtual: responseOrderId ? responseOrderId.startsWith('virtual') : false,
            reason,
            timestamp: Date.now()
          } as unknown as Prisma.InputJsonValue
        }
      } catch (error: any) {
        const message = error?.message || 'Unknown close error'
        if (this.isBalanceMissingError(error)) {
          console.warn(
            `[Protection] ${position.user.profile.id} ${position.record.symbol} close skipped: balance missing on exchange.`
          )
          const fallbackExit =
            resolvedExit ??
            (await this.safeCurrentPrice(position.record.symbol)) ??
            Number(position.record.entryPrice)
          return await this.closePosition(
            position,
            `${reason} (balance missing)`,
            fallbackExit,
            { skipExchange: true }
          )
        }
        console.error(`Failed to close position on exchange: ${message}`)
        notifyTelegram(
          `[Protection] ${position.user.profile.id} close ${position.record.symbol} failed: ${message}`,
          position.user.profile.telegramId
        )
        return null
      }
    } else {
      if (!resolvedExit) {
        resolvedExit = Number(position.record.entryPrice)
      }
      exitOrderPayload = {
        symbol: position.record.symbol,
        requestedQty: Number(position.record.positionSize),
        virtual: true,
        reason,
        skippedExchange: true,
        timestamp: Date.now()
      } as unknown as Prisma.InputJsonValue
    }

    const updateData: Prisma.PositionStateUpdateInput = {
      status: PositionStatus.CLOSED,
      notes: reason,
      lastActionType: 'CLOSE'
    }
    if (resolvedExit !== undefined) {
      updateData.exitPrice = new Prisma.Decimal(resolvedExit)
    }
    if (!Number.isNaN(executedQty)) {
      updateData.quantityRealized = new Prisma.Decimal(executedQty)
    }
    if (exitOrderPayload) {
      updateData.exitOrderPayload = exitOrderPayload
    }
    const updated = await this.runWithPrisma(client =>
      client.positionState.update({
        where: { id: position.record.id },
        data: updateData
      })
    )

    this.positions.delete(position.record.id)
    this.holdNotifications.delete(position.record.id)
    let pnlDetail = ''
    if (resolvedExit !== undefined) {
      const pnlValue = calculatePnl(
        position.record.side,
        Number(position.record.entryPrice),
        resolvedExit,
        executedQty
      )
      pnlDetail = ` | PnL=${pnlValue >= 0 ? '+' : ''}${pnlValue.toFixed(4)} (${executedQty.toFixed(
        6
      )} × (${resolvedExit.toFixed(4)} - ${Number(position.record.entryPrice).toFixed(4)}) × ${
        position.record.side === PositionSide.LONG ? 'LONG' : 'SHORT'
      })`
    }

    const priceText = resolvedExit !== undefined ? ` @ ${resolvedExit.toFixed(4)}` : ''

    notifyTelegram(
      `[Protection] ${position.user.profile.id} closed ${position.record.symbol} (${position.record.side}) reason=${reason}${priceText}${pnlDetail}`,
      position.user.profile.telegramId
    )

    await this.emitProtectionEvent({
      userId: position.user.profile.id,
      positionId: position.record.id,
      symbol: position.record.symbol,
      side: position.record.side,
      action: 'CLOSE',
      reason,
      timestamp: Date.now()
    })
    return updated
  }

  private async checkPositions() {
    if (this.checkingPositions) return
    this.checkingPositions = true
    try {
      for (const [id, managed] of this.positions.entries()) {
        try {
          const price = await this.priceFeed.getPrice(managed.record.symbol)
          await this.evaluatePosition(managed, price)
        } catch (error: any) {
          console.error(`Failed to evaluate position ${id}: ${error.message}`)
        }
      }
    } finally {
      this.checkingPositions = false
    }
  }

  private async evaluatePosition(managed: ManagedPosition, price: number) {
    const snapshot = (managed.record.strategyConfig || {
      config: buildStrategyConfig(managed.user.profile),
      runtime: {}
    }) as StrategySnapshot

    const previousTake = managed.record.currentTakeProfit
      ? Number(managed.record.currentTakeProfit)
      : null
    const previousStop = managed.record.currentStopLoss
      ? Number(managed.record.currentStopLoss)
      : null
    const result = StrategyEngine.evaluate({
      side: managed.record.side,
      entryPrice: Number(managed.record.entryPrice),
      currentPrice: price,
      snapshot
    })

    if (result.action === 'close') {
      await this.closePosition(managed, result.reason, price)
      return
    }

    const updated = await this.runWithPrisma(client =>
      client.positionState.update({
        where: { id: managed.record.id },
        data: {
          strategyConfig: result.snapshot as unknown as Prisma.InputJsonValue,
          currentTakeProfit: new Prisma.Decimal(result.takeProfit),
          currentStopLoss: new Prisma.Decimal(result.stopLoss)
        }
      })
    )

    this.positions.set(managed.record.id, {
      record: updated,
      user: managed.user
    })

    this.maybeNotifyAdjustment(
      managed,
      previousTake,
      previousStop,
      result.takeProfit,
      result.stopLoss,
      price
    )
  }

  private async safeCurrentPrice(symbol: string): Promise<number | undefined> {
    try {
      return await this.priceFeed.getPrice(symbol)
    } catch (error: any) {
      console.warn(`Failed to fetch live price for ${symbol}: ${error.message}`)
      return undefined
    }
  }

  private maybeNotifyAdjustment(
    managed: ManagedPosition,
    previousTake: number | null,
    previousStop: number | null,
    nextTake: number,
    nextStop: number,
    price: number
  ) {
    const threshold = 1e-8
    const takeChanged =
      previousTake === null || Math.abs(previousTake - nextTake) > threshold
    const stopChanged =
      previousStop === null || Math.abs(previousStop - nextStop) > threshold

    if (!takeChanged && !stopChanged) return

    const formatChange = (prev: number | null, next: number) =>
      prev === null ? `set ${next.toFixed(4)}` : `${prev.toFixed(4)} -> ${next.toFixed(4)}`

    const segments: string[] = []
    if (takeChanged) {
      segments.push(`TP ${formatChange(previousTake, nextTake)}`)
    }
    if (stopChanged) {
      segments.push(`SL ${formatChange(previousStop, nextStop)}`)
    }

    const message = `[Protection] ${managed.user.profile.id} adjust ${managed.record.symbol} (${managed.record.side}) | ${segments.join(
      ' | '
    )} | price ${price.toFixed(4)}`
    notifyTelegram(message, managed.user.profile.telegramId)
  }

  private findActivePosition(userId: string, symbol: string, side: PositionSide) {
    for (const position of this.positions.values()) {
      if (
        position.record.userRef === userId &&
        position.record.symbol === symbol &&
        position.record.side === side
      ) {
        return position
      }
    }
    return null
  }

  private async restoreExternalFuturesPosition(
    user: ManagedUser,
    remote: any,
    side: PositionSide,
    size: number
  ) {
    const entryPrice = Number(remote.entryPrice)
    if (!Number.isFinite(entryPrice) || !Number.isFinite(size) || size <= 0) {
      return
    }
    const strategyConfig = buildStrategyConfig(user.profile)
    const snapshot: StrategySnapshot = {
      config: strategyConfig,
      runtime: {
        peakPrice: side === PositionSide.LONG ? entryPrice : undefined,
        troughPrice: side === PositionSide.SHORT ? entryPrice : undefined
      }
    }
    const takeProfit = StrategyEngine.computeTakeProfit(entryPrice, strategyConfig, side)
    const stopLoss = StrategyEngine.computeStopLoss(entryPrice, strategyConfig, side)
    const decimal = Prisma.Decimal
    const entryPayload = {
      origin: 'futures-sync',
      capturedAt: Date.now(),
      raw: remote
    } as Prisma.InputJsonValue
    const record = await this.runWithPrisma(client =>
      client.positionState.create({
        data: {
          userRef: user.profile.id,
          symbol: remote.symbol,
          interval: 'sync',
          side,
          tradingMode: 'futures',
          entryPrice: new decimal(entryPrice),
          positionSize: new decimal(size),
          status: PositionStatus.ACTIVE,
          strategyConfig: snapshot as unknown as Prisma.InputJsonValue,
          currentTakeProfit: new decimal(takeProfit),
          currentStopLoss: new decimal(stopLoss),
          entryOrderPayload: entryPayload,
          notes: 'Restored from Binance futures'
        }
      })
    )
    this.positions.set(record.id, { record, user })
    console.log(
      `[futures-sync] Attached ${user.profile.id} ${remote.symbol} ${side} @ ${entryPrice} qty=${size}`
    )
    notifyTelegram(
      `[Protection] ${user.profile.id} attached ${remote.symbol} ${side} @ ${entryPrice.toFixed(
        4
      )} via futures sync (qty=${size.toFixed(6)})`,
      user.profile.telegramId
    )
    await this.emitProtectionEvent({
      userId: user.profile.id,
      positionId: record.id,
      symbol: record.symbol,
      side: record.side,
      action: 'OPEN',
      payload: { origin: 'futures-sync' },
      timestamp: Date.now()
    })
  }

  private async restoreSpotPositionFromBalance(
    user: ManagedUser,
    symbol: string,
    amount: number,
    price: number
  ) {
    const dust = Number(process.env.SPOT_SYNC_DUST || '0.0001')
    const minNotional = Number(process.env.SPOT_SYNC_MIN_NOTIONAL || '5')
    if (amount <= dust || price <= 0 || price * amount < minNotional) return
    const strategyConfig = buildStrategyConfig(user.profile)
    const snapshot: StrategySnapshot = {
      config: strategyConfig,
      runtime: {
        peakPrice: price,
        troughPrice: price
      }
    }
    const takeProfit = StrategyEngine.computeTakeProfit(price, strategyConfig, PositionSide.LONG)
    const stopLoss = StrategyEngine.computeStopLoss(price, strategyConfig, PositionSide.LONG)
    const decimal = Prisma.Decimal
    const entryPayload = {
      origin: 'spot-sync',
      capturedAt: Date.now(),
      amount
    } as Prisma.InputJsonValue
    const record = await this.runWithPrisma(client =>
      client.positionState.create({
        data: {
          userRef: user.profile.id,
          symbol,
          interval: 'spot-sync',
          side: PositionSide.LONG,
          tradingMode: 'spot',
          entryPrice: new decimal(price),
          positionSize: new decimal(amount),
          status: PositionStatus.ACTIVE,
          strategyConfig: snapshot as unknown as Prisma.InputJsonValue,
          currentTakeProfit: new decimal(takeProfit),
          currentStopLoss: new decimal(stopLoss),
          entryOrderPayload: entryPayload,
          notes: 'Restored from Binance spot balance'
        }
      })
    )
    this.positions.set(record.id, { record, user })
    notifyTelegram(
      `[Protection] ${user.profile.id} attached ${symbol} LONG @ ${price.toFixed(
        4
      )} via spot balance sync (qty=${amount.toFixed(6)})`,
      user.profile.telegramId
    )
    await this.emitProtectionEvent({
      userId: user.profile.id,
      positionId: record.id,
      symbol: record.symbol,
      side: record.side,
      action: 'OPEN',
      payload: { origin: 'spot-sync' },
      timestamp: Date.now()
    })
  }

  private shouldSendHoldNotice(positionId: string, reason: string) {
    const now = Date.now()
    const prev = this.holdNotifications.get(positionId)
    if (prev && prev.reason === reason && now - prev.timestamp < HOLD_NOTIFY_INTERVAL) {
      return false
    }
    this.holdNotifications.set(positionId, { reason, timestamp: now })
    return true
  }

  private getOrderServiceForMode(user: ManagedUser, mode: TradingModeType) {
    if (!user.orderServices.has(mode)) {
      user.orderServices.set(mode, OrderService.createWithMode(user.profile.id, mode))
    }
    return user.orderServices.get(mode)!
  }

  private isBalanceMissingError(error: any) {
    if (!error) return false
    const message: string | undefined = error?.message || error?.response?.data?.msg
    if (message && /insufficient/i.test(message)) {
      return true
    }
    const code = error?.response?.data?.code
    return code === -2010 || code === -1102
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
      console.error(`Failed to emit protection event: ${error.message}`)
    }
  }

  async stop() {
    if (this.heartbeatHandle) {
      clearInterval(this.heartbeatHandle)
      this.heartbeatHandle = undefined
    }
    if (this.priceLoopHandle) {
      clearInterval(this.priceLoopHandle)
      this.priceLoopHandle = undefined
    }
    if (this.futuresSyncHandle) {
      clearInterval(this.futuresSyncHandle)
      this.futuresSyncHandle = undefined
    }
    if (this.spotSyncHandle) {
      clearInterval(this.spotSyncHandle)
      this.spotSyncHandle = undefined
    }
    if (this.consumer) {
      try {
        await this.consumer.disconnect()
      } catch (error: any) {
        console.warn(`Protection worker consumer disconnect error: ${error.message}`)
      }
    }
    this.consumerRestarting = false
    if (this.kafka) {
      await this.kafka.disconnect()
    }
    await this.prisma.$disconnect()
  }
}

function buildStrategyConfig(profile: UserTradingProfile): StrategyConfig {
  const config: StrategyConfig = {
    takeProfitPercent: parsePercent(profile.TP),
    stopLossPercent: parsePercent(profile.SL)
  }
  if (profile.breakEven?.enabled) {
    const plusValue = profile.breakEven.plus || '0'
    const isPercent = plusValue.trim().endsWith('%')
    // Поддержка нового формата (step) и старого (profit)
    const stepValue = profile.breakEven.step || profile.breakEven.profit || '0.6%'
    config.breakEven = {
      enabled: true,
      stepPercent: parsePercent(stepValue),
      ...(isPercent
        ? { plusPercent: Math.max(0, parsePercent(plusValue)) }
        : { plusAbsolute: Math.max(0, Number(plusValue)) })
    }
  }
  return config
}

function parsePercent(source: string) {
  const trimmed = source.trim()
  if (trimmed.endsWith('%')) {
    return Number(trimmed.replace('%', '')) / 100
  }
  return Number(trimmed)
}

function deriveAveragePrice(order: BinanceOrderResponse | null, fallbackQty: number) {
  if (!order) return undefined
  const executedQty = Number(order.executedQty || fallbackQty)
  const quoteQty = Number(order.cummulativeQuoteQty || 0)
  if (executedQty > 0 && quoteQty > 0) {
    return quoteQty / executedQty
  }
  const price = Number(order.price || 0)
  return price > 0 ? price : undefined
}

function calculatePnl(side: PositionSide, entryPrice: number, exitPrice: number, quantity: number) {
  const direction = side === PositionSide.LONG ? 1 : -1
  return (exitPrice - entryPrice) * quantity * direction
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

const worker = new ProtectionWorker()

worker.start().catch(err => {
  console.error(`Protection worker fatal error: ${err.message}`)
  process.exit(1)
})

registerProcessHandlers('protection-worker', async () => {
  console.log('Stopping protection worker...')
  await worker.stop()
})
