/**
 * Fair Value Gaps (FVG) детекция
 * Строки 623-649 из оригинального индикатора
 */

import { Candle, BULLISH, BEARISH } from '../types/index.js'
import { FairValueGap, FVGData } from '../types/structures.js'
import { abs } from '../utils/technical.js'

/**
 * Детектировать Fair Value Gaps
 * Строки 634-649
 *
 * Bullish FVG: currentLow > last2High и lastClose > last2High
 * Bearish FVG: currentHigh < last2Low и lastClose < last2Low
 */
export function detectFairValueGaps(
  candles: Candle[],
  currentIndex: number,
  autoThreshold: boolean = true
): { bullish: FairValueGap | null; bearish: FairValueGap | null } {
  const bullish: FairValueGap | null = null
  const bearish: FairValueGap | null = null

  if (currentIndex < 2) {
    return { bullish, bearish }
  }

  const currentCandle = candles[currentIndex]
  const lastCandle = candles[currentIndex - 1]
  const last2Candle = candles[currentIndex - 2]

  // Вычислить threshold
  let threshold = 0
  if (autoThreshold) {
    const barDeltaPercent = (lastCandle.close - lastCandle.open) / (lastCandle.open * 100)
    threshold = calculateAutoThreshold(candles, currentIndex, barDeltaPercent)
  }

  // Проверить bullish FVG: currentLow > last2High и lastClose > last2High
  const bullishGap = currentCandle.low > last2Candle.high && lastCandle.close > last2Candle.high

  // Проверить bearish FVG: currentHigh < last2Low и lastClose < last2Low
  const bearishGap = currentCandle.high < last2Candle.low && lastCandle.close < last2Candle.low

  return {
    bullish: bullishGap ? { top: last2Candle.high, bottom: currentCandle.low, bias: BULLISH } : null,
    bearish: bearishGap ? { top: currentCandle.high, bottom: last2Candle.low, bias: BEARISH } : null
  }
}

/**
 * Вычислить auto threshold
 * Строка 639: threshold = fairValueGapsThresholdInput ? ta.cum(math.abs(newTimeframe ? barDeltaPercent : 0)) / bar_index * 2 : 0
 */
export function calculateAutoThreshold(
  candles: Candle[],
  currentIndex: number,
  barDeltaPercent: number
): number {
  let sum = 0
  for (let i = 0; i <= currentIndex; i++) {
    const bar = candles[i]
    const delta = (bar.close - bar.open) / (bar.open * 100)
    sum += abs(delta)
  }
  return (sum / (currentIndex + 1)) * 2
}

/**
 * Удалить заполненные FVG
 * Строки 625-630
 *
 * Bullish FVG удаляется если: low < FVG bottom и FVG bullish
 * Bearish FVG удаляется если: high > FVG top и FVG bearish
 */
export function deleteFairValueGaps(
  fairValueGaps: FairValueGap[],
  lowPrice: number,
  highPrice: number
): FairValueGap[] {
  return fairValueGaps.filter(fvg => {
    if (fvg.bias === BULLISH) {
      // Bullish FVG удаляется если цена пошла ниже нижней границы
      return lowPrice >= fvg.bottom
    } else {
      // Bearish FVG удаляется если цена пошла выше верхней границы
      return highPrice <= fvg.top
    }
  })
}

/**
 * Конвертировать FairValueGap в FVGData для вывода
 */
export function convertToFVGData(fvg: FairValueGap, time: number): FVGData {
  return {
    top: fvg.top,
    bottom: fvg.bottom,
    bias: fvg.bias === BULLISH ? 'bullish' : 'bearish',
    time
  }
}
