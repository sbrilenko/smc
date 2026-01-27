/**
 * Daily Report Service
 * Generates and sends daily trading reports to users
 * Works independently of the active strategy
 */

import { PrismaClient, PositionSide, PositionStatus } from '@prisma/client'
import { TelegramService } from '../integrations/telegramService.js'
import { loadMultiUserConfig } from '../config/multiUser.js'
import { BinanceClient } from '../data/binance.js'

const prisma = new PrismaClient()
const binance = new BinanceClient()

interface ReportConfig {
  /** Hour to send report (0-23, default 0 = midnight) */
  hour?: number
  /** Minute to send report (0-59, default 0) */
  minute?: number
  /** Send report immediately on start (for testing) */
  sendNow?: boolean
}

class DailyReportService {
  private timer?: NodeJS.Timeout
  private config: ReportConfig
  private priceCache = new Map<string, { price: number; ts: number }>()

  constructor(config: ReportConfig = {}) {
    this.config = {
      hour: config.hour ?? 0,
      minute: config.minute ?? 0,
      sendNow: config.sendNow ?? false
    }
  }

  start() {
    console.log(`[DailyReport] Starting service (report time: ${this.config.hour}:${String(this.config.minute).padStart(2, '0')})`)

    if (this.config.sendNow || process.env.SEND_DAILY_REPORT === '1') {
      console.log('[DailyReport] Sending report now (SEND_DAILY_REPORT=1)...')
      setTimeout(() => this.generateAndSendReports(), 5000)
    }

    this.scheduleNext()
  }

  stop() {
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = undefined
    }
  }

  private scheduleNext() {
    const now = new Date()
    const next = new Date(now)

    next.setHours(this.config.hour!, this.config.minute!, 0, 0)

    // If time already passed today, schedule for tomorrow
    if (next <= now) {
      next.setDate(next.getDate() + 1)
    }

    const msUntil = next.getTime() - now.getTime()
    const hoursUntil = Math.floor(msUntil / 1000 / 60 / 60)
    const minutesUntil = Math.floor((msUntil / 1000 / 60) % 60)

    console.log(`[DailyReport] Next report in ${hoursUntil}h ${minutesUntil}m`)

    this.timer = setTimeout(async () => {
      await this.generateAndSendReports()
      this.scheduleNext()
    }, msUntil)
  }

  async generateAndSendReports() {
    console.log('[DailyReport] Generating reports...')

    const { users } = loadMultiUserConfig()

    // Yesterday's full day (00:00 - 23:59:59)
    const todayStart = new Date()
    todayStart.setHours(0, 0, 0, 0)

    const yesterdayStart = new Date(todayStart)
    yesterdayStart.setDate(yesterdayStart.getDate() - 1)

    const yesterdayEnd = new Date(todayStart)
    yesterdayEnd.setMilliseconds(-1) // 23:59:59.999 yesterday

    for (const user of users) {
      if (!user.active || !user.telegramId) continue

      try {
        const report = await this.generateUserReport(user.id, yesterdayStart, yesterdayEnd)

        await TelegramService.sendMessage(report, {
          chatIds: [user.telegramId],
          parseMode: 'HTML'
        })

        console.log(`[DailyReport] Sent to ${user.id}`)
      } catch (error: any) {
        console.error(`[DailyReport] Failed for ${user.id}: ${error.message}`)
      }
    }
  }

  private async generateUserReport(userId: string, startDate: Date, endDate: Date): Promise<string> {
    // Get closed positions in date range
    const closedPositions = await prisma.positionState.findMany({
      where: {
        userRef: userId,
        status: PositionStatus.CLOSED,
        updatedAt: {
          gte: startDate,
          lte: endDate
        }
      },
      orderBy: { updatedAt: 'desc' }
    })

    // Get active positions
    const activePositions = await prisma.positionState.findMany({
      where: {
        userRef: userId,
        status: PositionStatus.ACTIVE
      }
    })

    // Separate real and virtual trades
    const realClosed: typeof closedPositions = []
    const virtualClosed: typeof closedPositions = []

    for (const pos of closedPositions) {
      const payload = pos.entryOrderPayload as { virtual?: boolean } | null
      if (payload?.virtual) {
        virtualClosed.push(pos)
      } else {
        realClosed.push(pos)
      }
    }

    // Calculate realized PnL for real trades
    let realPnL = 0
    let realWinCount = 0
    let realLossCount = 0
    const realDetails: string[] = []

    for (const pos of realClosed) {
      if (pos.exitPrice && pos.entryPrice) {
        const pnl = this.calculatePnl(
          pos.side,
          Number(pos.entryPrice),
          Number(pos.exitPrice),
          Number(pos.quantityRealized || pos.positionSize)
        )
        realPnL += pnl

        if (pnl >= 0) {
          realWinCount++
        } else {
          realLossCount++
        }

        const pnlStr = pnl >= 0 ? `+$${pnl.toFixed(2)}` : `-$${Math.abs(pnl).toFixed(2)}`
        realDetails.push(`  ${pnl >= 0 ? '✅' : '❌'} ${pos.symbol}: ${pnlStr}`)
      }
    }

    // Calculate PnL for virtual trades
    let virtualPnL = 0
    let virtualWinCount = 0
    let virtualLossCount = 0
    const virtualDetails: string[] = []

    for (const pos of virtualClosed) {
      if (pos.exitPrice && pos.entryPrice) {
        const pnl = this.calculatePnl(
          pos.side,
          Number(pos.entryPrice),
          Number(pos.exitPrice),
          Number(pos.quantityRealized || pos.positionSize)
        )
        virtualPnL += pnl

        if (pnl >= 0) {
          virtualWinCount++
        } else {
          virtualLossCount++
        }

        const pnlStr = pnl >= 0 ? `+$${pnl.toFixed(2)}` : `-$${Math.abs(pnl).toFixed(2)}`
        virtualDetails.push(`  ${pnl >= 0 ? '✅' : '❌'} ${pos.symbol}: ${pnlStr}`)
      }
    }

    // Calculate unrealized PnL for active positions (separate real and virtual)
    let unrealizedRealPnL = 0
    let unrealizedVirtualPnL = 0
    let totalActiveRealValue = 0
    const activeRealDetails: string[] = []
    const activeVirtualDetails: string[] = []
    let activeRealCount = 0
    let activeVirtualCount = 0

    for (const pos of activePositions) {
      const payload = pos.entryOrderPayload as { virtual?: boolean } | null
      const isVirtual = payload?.virtual === true

      try {
        const price = await this.getPrice(pos.symbol)
        const entryPrice = Number(pos.entryPrice)
        const qty = Number(pos.positionSize)
        const value = price * qty
        const pnl = this.calculatePnl(pos.side, entryPrice, price, qty)
        const pnlPercent = ((price - entryPrice) / entryPrice) * 100 * (pos.side === PositionSide.LONG ? 1 : -1)
        const emoji = pnlPercent >= 0 ? '📈' : '📉'
        const detail = `  ${emoji} ${pos.symbol}: ${pnlPercent >= 0 ? '+' : ''}${pnlPercent.toFixed(2)}% ($${pnl.toFixed(2)})`

        if (isVirtual) {
          activeVirtualCount++
          unrealizedVirtualPnL += pnl
          activeVirtualDetails.push(detail)
        } else {
          activeRealCount++
          unrealizedRealPnL += pnl
          totalActiveRealValue += value
          activeRealDetails.push(detail)
        }
      } catch {
        const detail = `  ⚠️ ${pos.symbol}: price unavailable`
        if (isVirtual) {
          activeVirtualCount++
          activeVirtualDetails.push(detail)
        } else {
          activeRealCount++
          activeRealDetails.push(detail)
        }
      }
    }

    // Build report
    const dateStr = startDate.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' })

    let report = `📊 <b>Отчёт за ${dateStr}</b>\n`
    report += `👤 ${userId}\n`
    report += `━━━━━━━━━━━━━━━━━━━━━\n\n`

    // === REAL TRADES SECTION ===
    report += `<b>💰 РЕАЛЬНЫЕ СДЕЛКИ</b>\n`

    // Closed real trades
    const realWinRate = realClosed.length > 0 ? ((realWinCount / realClosed.length) * 100).toFixed(0) : '-'
    report += `\n<b>📈 Закрытые:</b> ${realClosed.length}\n`
    if (realClosed.length > 0) {
      report += `  ✅ Прибыльных: ${realWinCount}\n`
      report += `  ❌ Убыточных: ${realLossCount}\n`
      report += `  📊 Win Rate: ${realWinRate}%\n`
      report += `  💵 P&L: ${realPnL >= 0 ? '+' : ''}$${realPnL.toFixed(2)}\n`

      if (realDetails.length > 0 && realDetails.length <= 10) {
        report += realDetails.join('\n') + '\n'
      }
    }

    // Active real positions
    report += `\n<b>📂 Открытые:</b> ${activeRealCount}\n`
    if (activeRealCount > 0) {
      if (activeRealDetails.length <= 10) {
        report += activeRealDetails.join('\n') + '\n'
      }
      report += `  💼 Объём: $${totalActiveRealValue.toFixed(2)}\n`
      report += `  📊 Нереализ.: ${unrealizedRealPnL >= 0 ? '+' : ''}$${unrealizedRealPnL.toFixed(2)}\n`
    }

    const totalRealPnL = realPnL + unrealizedRealPnL
    report += `\n<b>💰 Итого реальный P&L:</b> ${totalRealPnL >= 0 ? '+' : ''}$${totalRealPnL.toFixed(2)}\n`

    // === VIRTUAL TRADES SECTION ===
    report += `\n━━━━━━━━━━━━━━━━━━━━━\n`
    report += `<b>🔮 ВИРТУАЛЬНЫЕ СДЕЛКИ</b>\n`

    // Closed virtual trades
    const virtualWinRate = virtualClosed.length > 0 ? ((virtualWinCount / virtualClosed.length) * 100).toFixed(0) : '-'
    report += `\n<b>📈 Закрытые:</b> ${virtualClosed.length}\n`
    if (virtualClosed.length > 0) {
      report += `  ✅ Прибыльных: ${virtualWinCount}\n`
      report += `  ❌ Убыточных: ${virtualLossCount}\n`
      report += `  📊 Win Rate: ${virtualWinRate}%\n`
      report += `  💵 P&L: ${virtualPnL >= 0 ? '+' : ''}$${virtualPnL.toFixed(2)}\n`

      // Show only first 5 virtual details (can be many)
      if (virtualDetails.length > 0 && virtualDetails.length <= 5) {
        report += virtualDetails.join('\n') + '\n'
      } else if (virtualDetails.length > 5) {
        report += virtualDetails.slice(0, 5).join('\n') + '\n'
        report += `  ... и ещё ${virtualDetails.length - 5}\n`
      }
    }

    // Active virtual positions
    report += `\n<b>📂 Открытые:</b> ${activeVirtualCount}\n`
    if (activeVirtualCount > 0) {
      report += `  📊 Нереализ.: ${unrealizedVirtualPnL >= 0 ? '+' : ''}$${unrealizedVirtualPnL.toFixed(2)}\n`
    }

    const totalVirtualPnL = virtualPnL + unrealizedVirtualPnL
    report += `\n<b>🔮 Итого виртуальный P&L:</b> ${totalVirtualPnL >= 0 ? '+' : ''}$${totalVirtualPnL.toFixed(2)}`

    return report
  }

  private calculatePnl(side: PositionSide, entry: number, exit: number, qty: number): number {
    if (side === PositionSide.LONG) {
      return (exit - entry) * qty
    } else {
      return (entry - exit) * qty
    }
  }

  private async getPrice(symbol: string): Promise<number> {
    const cached = this.priceCache.get(symbol)
    if (cached && Date.now() - cached.ts < 60000) {
      return cached.price
    }

    const price = await binance.getCurrentPrice(symbol)
    this.priceCache.set(symbol, { price, ts: Date.now() })
    return price
  }
}

// Singleton instance
let instance: DailyReportService | null = null

export function startDailyReport(config?: ReportConfig) {
  if (instance) {
    console.warn('[DailyReport] Already running')
    return instance
  }

  instance = new DailyReportService(config)
  instance.start()
  return instance
}

export function stopDailyReport() {
  if (instance) {
    instance.stop()
    instance = null
  }
}

export { DailyReportService }
