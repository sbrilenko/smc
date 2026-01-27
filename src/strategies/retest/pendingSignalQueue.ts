/**
 * Pending Signal Queue
 * Manages signals waiting for price retest before entry
 */

import { PositionSide } from '@prisma/client'
import { PendingSignal } from './types.js'
import { getRetestParams } from '../strategyConfig.js'

export class PendingSignalQueue {
  private signals = new Map<string, PendingSignal>()

  /**
   * Add a new signal to the queue
   * Signal will wait for price to return to retest zone
   */
  addSignal(params: {
    symbol: string
    side: PositionSide
    signalPrice: number
    impulseHigh: number
    impulseLow: number
    signal: string
    level: string
    structure?: string
    interval: string
  }): PendingSignal {
    const config = getRetestParams()
    const now = Date.now()

    // Calculate retest zone based on pullback percent
    const impulseRange = params.impulseHigh - params.impulseLow
    const pullbackAmount = impulseRange * config.pullbackPercent

    let retestZone: { upper: number; lower: number }

    if (params.side === PositionSide.LONG) {
      // For LONG: expect price to pull back DOWN from impulse high
      // Retest zone is below the current price, above the impulse low
      retestZone = {
        upper: params.impulseHigh - pullbackAmount * 0.5,
        lower: params.impulseHigh - pullbackAmount * 1.5
      }
    } else {
      // For SHORT: expect price to pull back UP from impulse low
      retestZone = {
        upper: params.impulseLow + pullbackAmount * 1.5,
        lower: params.impulseLow + pullbackAmount * 0.5
      }
    }

    const signal: PendingSignal = {
      id: `${params.symbol}-${params.side}-${now}`,
      symbol: params.symbol,
      side: params.side,
      signalPrice: params.signalPrice,
      impulseHigh: params.impulseHigh,
      impulseLow: params.impulseLow,
      retestZone,
      createdAt: now,
      expiresAt: now + config.signalExpirationSec * 1000,
      originalSignal: {
        signal: params.signal,
        level: params.level,
        structure: params.structure,
        interval: params.interval
      }
    }

    // Key by symbol+side to allow only one pending signal per direction
    const key = `${params.symbol}:${params.side}`

    // Remove old signal for same symbol/side if exists
    this.signals.set(key, signal)

    console.log(
      `[Retest] Queued ${params.symbol} ${params.side} | zone=[${retestZone.lower.toFixed(4)}, ${retestZone.upper.toFixed(4)}] | expires=${config.signalExpirationSec}s`
    )

    return signal
  }

  /**
   * Check if a signal exists for symbol/side
   */
  hasSignal(symbol: string, side: PositionSide): boolean {
    const key = `${symbol}:${side}`
    return this.signals.has(key)
  }

  /**
   * Get pending signal for symbol/side
   */
  getSignal(symbol: string, side: PositionSide): PendingSignal | null {
    const key = `${symbol}:${side}`
    return this.signals.get(key) ?? null
  }

  /**
   * Remove signal from queue (after entry or expiration)
   */
  removeSignal(symbol: string, side: PositionSide): void {
    const key = `${symbol}:${side}`
    this.signals.delete(key)
  }

  /**
   * Get all pending signals
   */
  getAllSignals(): PendingSignal[] {
    return Array.from(this.signals.values())
  }

  /**
   * Remove expired signals
   * Returns list of removed signals
   */
  cleanupExpired(): PendingSignal[] {
    const now = Date.now()
    const expired: PendingSignal[] = []

    for (const [key, signal] of this.signals.entries()) {
      if (now > signal.expiresAt) {
        expired.push(signal)
        this.signals.delete(key)
        console.log(
          `[Retest] Signal expired: ${signal.symbol} ${signal.side} (waited ${((now - signal.createdAt) / 1000).toFixed(0)}s)`
        )
      }
    }

    return expired
  }

  /**
   * Check if price is in retest zone
   */
  isInRetestZone(signal: PendingSignal, currentPrice: number): boolean {
    return currentPrice >= signal.retestZone.lower && currentPrice <= signal.retestZone.upper
  }

  /**
   * Calculate pullback percent achieved
   */
  calculatePullback(signal: PendingSignal, currentPrice: number): number {
    const impulseRange = signal.impulseHigh - signal.impulseLow
    if (impulseRange <= 0) return 0

    if (signal.side === PositionSide.LONG) {
      // For LONG: pullback is how far price dropped from impulse high
      const pullback = signal.impulseHigh - currentPrice
      return pullback / impulseRange
    } else {
      // For SHORT: pullback is how far price rose from impulse low
      const pullback = currentPrice - signal.impulseLow
      return pullback / impulseRange
    }
  }

  /**
   * Get count of pending signals
   */
  get size(): number {
    return this.signals.size
  }

  /**
   * Clear all signals
   */
  clear(): void {
    this.signals.clear()
  }
}
