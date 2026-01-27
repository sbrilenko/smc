/**
 * Retest Strategy Types
 * Types specific to the retest entry strategy
 */

import { PositionSide } from '@prisma/client'

export interface PendingSignal {
  /** Unique ID for this signal */
  id: string
  /** Symbol (e.g., BTCUSDT) */
  symbol: string
  /** Direction */
  side: PositionSide
  /** Price at BOS/CHoCH event */
  signalPrice: number
  /** Impulse high (for LONG: the peak before pullback expected) */
  impulseHigh: number
  /** Impulse low (for LONG: the low to protect) */
  impulseLow: number
  /** Target entry zone - price must return here */
  retestZone: {
    upper: number
    lower: number
  }
  /** Timestamp when signal was created */
  createdAt: number
  /** Expiration timestamp */
  expiresAt: number
  /** Original signal data */
  originalSignal: {
    signal: string
    level: string
    structure?: string
    interval: string
  }
}

export interface RetestEntryResult {
  /** Whether to enter the trade */
  shouldEnter: boolean
  /** Reason for decision */
  reason: string
  /** Calculated stop loss price */
  stopLossPrice?: number
  /** Calculated take profit price */
  takeProfitPrice?: number
  /** Stop distance in percent */
  stopDistancePercent?: number
}

export interface ActiveRetestPosition {
  /** Position ID from database */
  positionId: string
  /** User ID */
  userId: string
  /** Symbol */
  symbol: string
  /** Side */
  side: PositionSide
  /** Entry price */
  entryPrice: number
  /** Entry timestamp */
  entryTimestamp: number
  /** Calculated stop loss */
  stopLoss: number
  /** Calculated take profit */
  takeProfit: number
  /** Whether reversal protection is active */
  reversalProtectionUntil: number
}

export interface RetestCheckResult {
  /** Signal triggered retest zone */
  triggered: boolean
  /** Current price */
  currentPrice: number
  /** Pullback percent achieved */
  pullbackPercent: number
  /** Entry evaluation result */
  entry?: RetestEntryResult
}
