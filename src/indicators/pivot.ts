/**
 * Определение swing points (pivot точек)
 * Строки 335-361 из оригинального индикатора
 */

import { Candle, BULLISH_LEG, BEARISH_LEG } from '../types/index.js'
import { Pivot, Trend } from '../types/structures.js'
import { getHighest, getLowest } from '../utils/technical.js'

/**
 * Инициализировать пустой pivot
 */
export function createEmptyPivot(): Pivot {
  return {
    currentLevel: 0,
    lastLevel: 0,
    crossed: false,
    barTime: 0,
    barIndex: 0
  }
}

/**
 * Инициализировать тренд
 */
export function createTrend(bias: number = 0): Trend {
  return { bias }
}

/**
 * Получить текущую ногу (leg) - ТОЧНО как в оригинальном PineScript
 * Строки 337-346
 *
 * ВАЖНО: В PineScript используется high[size] и ta.highest(size)
 * high[size] - это значение high СМЕЩЁННОЕ на size баров назад
 * ta.highest(size) - это максимум за последние size баров (НЕ включая текущий)
 *
 * newLegHigh = high[size] > ta.highest(size)
 * newLegLow = low[size] < ta.lowest(size)
 */
export function getLeg(
  candles: Candle[],
  size: number,
  currentIndex: number,
  prevLeg: number
): number {
  // Если недостаточно данных, возвращаем предыдущее состояние
  if (currentIndex < size) {
    return prevLeg
  }

  // high[size] - значение high на баре (currentIndex - size)
  const offsetIndex = currentIndex - size
  if (offsetIndex < 0) return prevLeg

  const highAtOffset = candles[offsetIndex].high
  const lowAtOffset = candles[offsetIndex].low

  // ta.highest(size)/ta.lowest(size) compare the pivot with the following `size` bars (offsetIndex -> currentIndex]
  let highest = -Infinity
  let lowest = Infinity
  const lookAheadEnd = Math.min(candles.length - 1, offsetIndex + size)

  for (let i = offsetIndex + 1; i <= lookAheadEnd; i++) {
    if (candles[i].high > highest) highest = candles[i].high
    if (candles[i].low < lowest) lowest = candles[i].low
  }

  if (highest === -Infinity || lowest === Infinity) {
    return prevLeg
  }

  const newLegHigh = highAtOffset > highest
  const newLegLow = lowAtOffset < lowest

  let leg = prevLeg
  if (newLegHigh) {
    leg = BEARISH_LEG
  } else if (newLegLow) {
    leg = BULLISH_LEG
  }

  return leg
}

/**
 * Определить начало новой ноги (leg change)
 * Строка 351
 */
export function isStartOfNewLeg(currentLeg: number, prevLeg: number): boolean {
  return currentLeg !== prevLeg
}

/**
 * Определить начало новой медвежьей ноги
 * Строка 356
 */
export function isStartOfBearishLeg(currentLeg: number, prevLeg: number): boolean {
  return currentLeg === BEARISH_LEG && prevLeg === BULLISH_LEG
}

/**
 * Определить начало новой бычьей ноги
 * Строка 361
 */
export function isStartOfBullishLeg(currentLeg: number, prevLeg: number): boolean {
  return currentLeg === BULLISH_LEG && prevLeg === BEARISH_LEG
}

/**
 * Определить является ли это pivot high (локальный максимум)
 * Используется для определения swing high
 */
export function isPivotHigh(
  candles: Candle[],
  currentIndex: number,
  lookback: number
): boolean {
  if (currentIndex < lookback || currentIndex >= candles.length - lookback) {
    return false
  }

  const currentHigh = candles[currentIndex].high

  // Проверить что текущий high выше всех предыдущих
  for (let i = currentIndex - lookback; i <= currentIndex; i++) {
    if (i !== currentIndex && candles[i].high >= currentHigh) {
      return false
    }
  }

  // Проверить что текущий high выше всех следующих
  for (let i = currentIndex; i <= currentIndex + lookback; i++) {
    if (i !== currentIndex && candles[i].high >= currentHigh) {
      return false
    }
  }

  return true
}

/**
 * Определить является ли это pivot low (локальный минимум)
 * Используется для определения swing low
 */
export function isPivotLow(
  candles: Candle[],
  currentIndex: number,
  lookback: number
): boolean {
  if (currentIndex < lookback || currentIndex >= candles.length - lookback) {
    return false
  }

  const currentLow = candles[currentIndex].low

  // Проверить что текущий low ниже всех предыдущих
  for (let i = currentIndex - lookback; i <= currentIndex; i++) {
    if (i !== currentIndex && candles[i].low <= currentLow) {
      return false
    }
  }

  // Проверить что текущий low ниже всех следующих
  for (let i = currentIndex; i <= currentIndex + lookback; i++) {
    if (i !== currentIndex && candles[i].low <= currentLow) {
      return false
    }
  }

  return true
}

/**
 * Найти последний swing high
 */
export function getLastSwingHigh(
  candles: Candle[],
  currentIndex: number
): { index: number; price: number } | null {
  for (let i = currentIndex; i >= 0; i--) {
    if (isPivotHigh(candles, i, 5)) {
      return { index: i, price: candles[i].high }
    }
  }
  return null
}

/**
 * Найти последний swing low
 */
export function getLastSwingLow(
  candles: Candle[],
  currentIndex: number
): { index: number; price: number } | null {
  for (let i = currentIndex; i >= 0; i--) {
    if (isPivotLow(candles, i, 5)) {
      return { index: i, price: candles[i].low }
    }
  }
  return null
}
