/**
 * Retest Entry Filter
 * Evaluates whether conditions are met for entry after retest
 */

import { PositionSide } from '@prisma/client'
import { PendingSignal, RetestEntryResult } from './types.js'
import { getRetestParams } from '../strategyConfig.js'

export class RetestEntryFilter {
  /**
   * Evaluate if we should enter based on current price and signal
   */
  evaluate(signal: PendingSignal, currentPrice: number, userSL: number, userTP: number): RetestEntryResult {
    const config = getRetestParams()

    // Convert config percentages to decimals (0.8 in config means 0.8%, so divide by 100)
    const minStopDistance = config.minStopDistancePercent / 100
    const maxStopDistance = config.maxStopDistancePercent / 100

    // Check if price is in retest zone
    const inZone = currentPrice >= signal.retestZone.lower && currentPrice <= signal.retestZone.upper
    if (!inZone) {
      return {
        shouldEnter: false,
        reason: `Price ${currentPrice.toFixed(4)} not in retest zone [${signal.retestZone.lower.toFixed(4)}, ${signal.retestZone.upper.toFixed(4)}]`
      }
    }

    // Calculate stop loss based on structure
    const { stopLoss, stopDistancePercent } = this.calculateStructuralStop(signal, currentPrice)

    // Check min stop distance
    if (stopDistancePercent < minStopDistance) {
      return {
        shouldEnter: false,
        reason: `Stop distance ${(stopDistancePercent * 100).toFixed(2)}% below minimum ${config.minStopDistancePercent}%`,
        stopDistancePercent
      }
    }

    // Check max stop distance
    if (stopDistancePercent > maxStopDistance) {
      return {
        shouldEnter: false,
        reason: `Stop distance ${(stopDistancePercent * 100).toFixed(2)}% above maximum ${config.maxStopDistancePercent}%`,
        stopDistancePercent
      }
    }

    // Calculate take profit with RR >= 2
    const takeProfit = this.calculateTakeProfit(signal.side, currentPrice, stopLoss, userTP)

    return {
      shouldEnter: true,
      reason: 'Retest conditions met',
      stopLossPrice: stopLoss,
      takeProfitPrice: takeProfit,
      stopDistancePercent
    }
  }

  /**
   * Calculate stop loss behind structure (swing low for LONG, swing high for SHORT)
   */
  private calculateStructuralStop(
    signal: PendingSignal,
    entryPrice: number
  ): { stopLoss: number; stopDistancePercent: number } {
    // Use impulse low/high as structure reference
    // Add small buffer (0.1%) below/above for safety
    const buffer = 0.001

    let stopLoss: number
    if (signal.side === PositionSide.LONG) {
      // Stop below impulse low
      stopLoss = signal.impulseLow * (1 - buffer)
    } else {
      // Stop above impulse high
      stopLoss = signal.impulseHigh * (1 + buffer)
    }

    const stopDistancePercent = Math.abs(entryPrice - stopLoss) / entryPrice

    return { stopLoss, stopDistancePercent }
  }

  /**
   * Calculate take profit ensuring RR >= 2
   */
  private calculateTakeProfit(
    side: PositionSide,
    entryPrice: number,
    stopLoss: number,
    userTPPercent: number
  ): number {
    const riskAmount = Math.abs(entryPrice - stopLoss)
    const minReward = riskAmount * 2 // RR = 2

    // User's TP in absolute terms
    const userTP =
      side === PositionSide.LONG
        ? entryPrice * (1 + userTPPercent)
        : entryPrice * (1 - userTPPercent)

    // Use the larger of user TP or RR=2 TP
    if (side === PositionSide.LONG) {
      const rrTP = entryPrice + minReward
      return Math.max(userTP, rrTP)
    } else {
      const rrTP = entryPrice - minReward
      return Math.min(userTP, rrTP)
    }
  }

  /**
   * Check if price has broken structure (invalidates the signal)
   */
  isStructureBroken(signal: PendingSignal, currentPrice: number): boolean {
    if (signal.side === PositionSide.LONG) {
      // For LONG: structure broken if price goes below impulse low
      return currentPrice < signal.impulseLow
    } else {
      // For SHORT: structure broken if price goes above impulse high
      return currentPrice > signal.impulseHigh
    }
  }

  /**
   * Calculate pullback percent from impulse
   */
  calculatePullbackPercent(signal: PendingSignal, currentPrice: number): number {
    const impulseRange = signal.impulseHigh - signal.impulseLow
    if (impulseRange <= 0) return 0

    if (signal.side === PositionSide.LONG) {
      return (signal.impulseHigh - currentPrice) / impulseRange
    } else {
      return (currentPrice - signal.impulseLow) / impulseRange
    }
  }
}
