/**
 * Детекция структуры (BOS/CHoCH)
 * Строки 404-612 из оригинального индикатора
 */

import { Candle, BULLISH, BEARISH } from '../types/index.js'
import { Pivot, Trend } from '../types/structures.js'
import { crossover, crossunder } from '../utils/technical.js'

/**
 * Детектировать BOS (Break of Structure)
 * Если есть пересечение и тренд был противоположен, это CHoCH
 * Если нет - это BOS
 */
export function detectStructure(
  candles: Candle[],
  currentIndex: number,
  pivot: Pivot,
  trend: Trend,
  isPivotHigh: boolean
): { type: 'BOS' | 'CHoCH' | null; crossed: boolean } {
  if (currentIndex === 0 || pivot.currentLevel === 0) {
    return { type: null, crossed: false }
  }

  const currentCandle = candles[currentIndex]
  const prevCandle = candles[currentIndex - 1]

  let isCrossed = false
  let type: 'BOS' | 'CHoCH' | null = null

  if (isPivotHigh) {
    // Детекция пересечения вниз (bearish pivot)
    isCrossed = crossunder(
      currentCandle.close,
      pivot.currentLevel,
      prevCandle.close,
      pivot.currentLevel
    )

    if (isCrossed && !pivot.crossed) {
      // Если тренд был bullish, то это CHoCH, иначе BOS
      type = trend.bias === BULLISH ? 'CHoCH' : 'BOS'
    }
  } else {
    // Детекция пересечения вверх (bullish pivot)
    isCrossed = crossover(
      currentCandle.close,
      pivot.currentLevel,
      prevCandle.close,
      pivot.currentLevel
    )

    if (isCrossed && !pivot.crossed) {
      // Если тренд был bearish, то это CHoCH, иначе BOS
      type = trend.bias === BEARISH ? 'CHoCH' : 'BOS'
    }
  }

  return { type, crossed: isCrossed }
}

/**
 * Обновить тренд при структурном изменении
 * Строки 578-604
 */
export function updateTrendOnStructureBreak(
  trend: Trend,
  isPivotHigh: boolean
): void {
  if (isPivotHigh) {
    // Пересечение bearish pivot - тренд становится bullish
    trend.bias = BULLISH
  } else {
    // Пересечение bullish pivot - тренд становится bearish
    trend.bias = BEARISH
  }
}

/**
 * Проверить confluence фильтр для internal структур
 * Строки 555-557
 * bullishBar := high - math.max(close, open) > math.min(close, open - low)
 * bearishBar := high - math.max(close, open) < math.min(close, open - low)
 */
export function checkBullishBarConfluence(candle: Candle): boolean {
  const upperWick = candle.high - Math.max(candle.close, candle.open)
  const comparator = Math.min(candle.close, candle.open - candle.low)
  return upperWick > comparator
}

export function checkBearishBarConfluence(candle: Candle): boolean {
  const upperWick = candle.high - Math.max(candle.close, candle.open)
  const comparator = Math.min(candle.close, candle.open - candle.low)
  return upperWick < comparator
}
