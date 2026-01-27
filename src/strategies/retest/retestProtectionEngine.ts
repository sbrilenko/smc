/**
 * Retest Protection Engine
 * Manages position protection with reversal immunity period
 */

import { PositionSide } from '@prisma/client'
import { ActiveRetestPosition } from './types.js'
import { getRetestParams } from '../strategyConfig.js'

export type CloseReason = 'STOP_LOSS' | 'TAKE_PROFIT' | 'REVERSAL' | 'MANUAL'

export interface ProtectionEvalResult {
  action: 'none' | 'close'
  reason?: CloseReason
  blocked?: boolean
  blockReason?: string
  currentStopLoss: number
  currentTakeProfit: number
}

export class RetestProtectionEngine {
  private positions = new Map<string, ActiveRetestPosition>()

  /**
   * Register a new position for protection
   */
  registerPosition(params: {
    positionId: string
    userId: string
    symbol: string
    side: PositionSide
    entryPrice: number
    stopLoss: number
    takeProfit: number
  }): ActiveRetestPosition {
    const config = getRetestParams()
    const now = Date.now()

    const position: ActiveRetestPosition = {
      positionId: params.positionId,
      userId: params.userId,
      symbol: params.symbol,
      side: params.side,
      entryPrice: params.entryPrice,
      entryTimestamp: now,
      stopLoss: params.stopLoss,
      takeProfit: params.takeProfit,
      reversalProtectionUntil: now + config.minTradeLifetimeSec * 1000
    }

    this.positions.set(params.positionId, position)

    console.log(
      `[Retest] Position registered: ${params.symbol} ${params.side} | ` +
      `SL=${params.stopLoss.toFixed(4)} TP=${params.takeProfit.toFixed(4)} | ` +
      `reversal protection for ${config.minTradeLifetimeSec}s`
    )

    return position
  }

  /**
   * Get position by ID
   */
  getPosition(positionId: string): ActiveRetestPosition | null {
    return this.positions.get(positionId) ?? null
  }

  /**
   * Remove position from tracking
   */
  removePosition(positionId: string): void {
    this.positions.delete(positionId)
  }

  /**
   * Evaluate position against current price
   */
  evaluate(positionId: string, currentPrice: number): ProtectionEvalResult {
    const position = this.positions.get(positionId)
    if (!position) {
      return {
        action: 'none',
        currentStopLoss: 0,
        currentTakeProfit: 0
      }
    }

    // Check stop loss hit
    if (position.side === PositionSide.LONG) {
      if (currentPrice <= position.stopLoss) {
        return {
          action: 'close',
          reason: 'STOP_LOSS',
          currentStopLoss: position.stopLoss,
          currentTakeProfit: position.takeProfit
        }
      }
      if (currentPrice >= position.takeProfit) {
        return {
          action: 'close',
          reason: 'TAKE_PROFIT',
          currentStopLoss: position.stopLoss,
          currentTakeProfit: position.takeProfit
        }
      }
    } else {
      if (currentPrice >= position.stopLoss) {
        return {
          action: 'close',
          reason: 'STOP_LOSS',
          currentStopLoss: position.stopLoss,
          currentTakeProfit: position.takeProfit
        }
      }
      if (currentPrice <= position.takeProfit) {
        return {
          action: 'close',
          reason: 'TAKE_PROFIT',
          currentStopLoss: position.stopLoss,
          currentTakeProfit: position.takeProfit
        }
      }
    }

    return {
      action: 'none',
      currentStopLoss: position.stopLoss,
      currentTakeProfit: position.takeProfit
    }
  }

  /**
   * Check if reversal signal should be blocked
   * Returns true if position is still in protection period
   */
  shouldBlockReversal(positionId: string): { blocked: boolean; reason?: string; remainingSec?: number } {
    const position = this.positions.get(positionId)
    if (!position) {
      return { blocked: false }
    }

    const now = Date.now()
    if (now < position.reversalProtectionUntil) {
      const remainingSec = Math.ceil((position.reversalProtectionUntil - now) / 1000)
      return {
        blocked: true,
        reason: `Reversal protection active`,
        remainingSec
      }
    }

    return { blocked: false }
  }

  /**
   * Try to close position by reversal signal
   * Respects minimum trade lifetime
   */
  tryReversalClose(positionId: string): { allowed: boolean; reason: string } {
    const reversal = this.shouldBlockReversal(positionId)
    if (reversal.blocked) {
      return {
        allowed: false,
        reason: `${reversal.reason} (${reversal.remainingSec}s remaining)`
      }
    }

    return { allowed: true, reason: 'Reversal close allowed' }
  }

  /**
   * Update stop loss (for trailing)
   */
  updateStopLoss(positionId: string, newStopLoss: number): boolean {
    const position = this.positions.get(positionId)
    if (!position) return false

    // Only allow stop to move in favorable direction
    if (position.side === PositionSide.LONG) {
      if (newStopLoss <= position.stopLoss) return false
    } else {
      if (newStopLoss >= position.stopLoss) return false
    }

    position.stopLoss = newStopLoss
    return true
  }

  /**
   * Get all tracked positions
   */
  getAllPositions(): ActiveRetestPosition[] {
    return Array.from(this.positions.values())
  }

  /**
   * Get position count
   */
  get size(): number {
    return this.positions.size
  }

  /**
   * Clear all positions
   */
  clear(): void {
    this.positions.clear()
  }
}
