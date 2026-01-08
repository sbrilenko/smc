/**
 * Premium/Discount Zones и MTF Levels
 * Строки 660-761 из оригинального индикатора
 */

import { Candle } from '../types/index.js'
import { ZoneData } from '../types/structures.js'

/**
 * Вычислить Premium Zone (top 5%)
 * Строка 756: trailing.top, 0.95*trailing.top + 0.05*trailing.bottom
 */
export function calculatePremiumZone(
  trailingTop: number,
  trailingBottom: number,
  startTime: number,
  endTime: number
): ZoneData {
  const topPrice = trailingTop
  const bottomPrice = 0.95 * trailingTop + 0.05 * trailingBottom

  return {
    topPrice,
    bottomPrice,
    startTime,
    endTime,
    type: 'premium'
  }
}

/**
 * Вычислить Discount Zone (bottom 5%)
 * Строка 761: 0.95*trailing.bottom + 0.05*trailing.top, trailing.bottom
 */
export function calculateDiscountZone(
  trailingTop: number,
  trailingBottom: number,
  startTime: number,
  endTime: number
): ZoneData {
  const topPrice = 0.95 * trailingBottom + 0.05 * trailingTop
  const bottomPrice = trailingBottom

  return {
    topPrice,
    bottomPrice,
    startTime,
    endTime,
    type: 'discount'
  }
}

/**
 * Вычислить Equilibrium Zone (47.5%-52.5%)
 * Строка 759: 0.525*trailing.top + 0.475*trailing.bottom, 0.525*trailing.bottom + 0.475*trailing.top
 */
export function calculateEquilibriumZone(
  trailingTop: number,
  trailingBottom: number,
  startTime: number,
  endTime: number
): ZoneData {
  const topPrice = 0.525 * trailingTop + 0.475 * trailingBottom
  const bottomPrice = 0.525 * trailingBottom + 0.475 * trailingTop

  return {
    topPrice,
    bottomPrice,
    startTime,
    endTime,
    type: 'equilibrium'
  }
}

/**
 * Обновить trailing extremes
 * Строки 710-713
 */
export function updateTrailingExtremes(
  candle: Candle,
  currentTop: number,
  currentBottom: number,
  currentTopTime: number,
  currentBottomTime: number
): {
  top: number
  bottom: number
  topTime: number
  bottomTime: number
} {
  return {
    top: Math.max(currentTop, candle.high),
    topTime: Math.max(currentTop, candle.high) === candle.high ? candle.time : currentTopTime,
    bottom: Math.min(currentBottom, candle.low),
    bottomTime: Math.min(currentBottom, candle.low) === candle.low ? candle.time : currentBottomTime
  }
}
