/**
 * Equal Highs/Lows детекция
 * Строки 384-402 из оригинального индикатора
 */

import { Candle } from '../types/index.js'
import { EqualLevelData } from '../types/structures.js'
import { abs } from '../utils/technical.js'

/**
 * Детектировать Equal Highs
 * Строки 440-442
 *
 * Проверка: abs(currentHigh - lastHighLevel) < threshold * atrMeasure
 */
export function detectEqualHigh(
  currentHigh: number,
  lastHighLevel: number,
  threshold: number,
  atrMeasure: number
): boolean {
  const difference = abs(currentHigh - lastHighLevel)
  const maxDifference = threshold * atrMeasure
  return difference < maxDifference
}

/**
 * Детектировать Equal Lows
 * Строки 419-420
 *
 * Проверка: abs(currentLow - lastLowLevel) < threshold * atrMeasure
 */
export function detectEqualLow(
  currentLow: number,
  lastLowLevel: number,
  threshold: number,
  atrMeasure: number
): boolean {
  const difference = abs(currentLow - lastLowLevel)
  const maxDifference = threshold * atrMeasure
  return difference < maxDifference
}

/**
 * Создать Equal Level данные
 */
export function createEqualLevelData(
  level: number,
  time1: number,
  time2: number,
  type: 'high' | 'low'
): EqualLevelData {
  return {
    level,
    time1,
    time2,
    type
  }
}
