/**
 * Технические индикаторы и расчеты
 * Аналоги PineScript функций из оригинального индикатора (строки 315-401)
 */

import { Candle } from '../types/index.js'

/**
 * Average True Range (ATR) - строка 315
 * ta.atr(200) в оригинале
 */
export function calculateATR(candles: Candle[], period: number = 200): number {
  if (candles.length < period) return 0

  let trSum = 0
  for (let i = candles.length - period; i < candles.length; i++) {
    const current = candles[i]
    const prev = i > 0 ? candles[i - 1] : current

    const tr = Math.max(
      current.high - current.low,
      Math.abs(current.high - prev.close),
      Math.abs(current.low - prev.close)
    )
    trSum += tr
  }

  return trSum / period
}

/**
 * True Range - компонент ATR
 */
export function calculateTR(current: Candle, prev: Candle): number {
  return Math.max(
    current.high - current.low,
    Math.abs(current.high - prev.close),
    Math.abs(current.low - prev.close)
  )
}

/**
 * Получить максимум за период - строка 339
 * ta.highest(size) в оригинале
 */
export function getHighest(
  candles: Candle[],
  period: number,
  currentIndex: number
): number {
  let highest = -Infinity

  for (
    let i = Math.max(0, currentIndex - period);
    i <= currentIndex;
    i++
  ) {
    highest = Math.max(highest, candles[i].high)
  }

  return highest
}

/**
 * Получить минимум за период - строка 340
 * ta.lowest(size) в оригинале
 */
export function getLowest(
  candles: Candle[],
  period: number,
  currentIndex: number
): number {
  let lowest = Infinity

  for (
    let i = Math.max(0, currentIndex - period);
    i <= currentIndex;
    i++
  ) {
    lowest = Math.min(lowest, candles[i].low)
  }

  return lowest
}

/**
 * Изменение значения - строки 351, 356, 361
 * ta.change(leg) в оригинале
 */
export function getChange<T>(value: T, prevValue: T): number {
  if (typeof value === 'number' && typeof prevValue === 'number') {
    return value - prevValue
  }
  return 0
}

/**
 * Пересечение вверх - строка 568
 * ta.crossover(close, level) в оригинале
 */
export function crossover(
  currentValue: number,
  currentLevel: number,
  prevValue: number,
  prevLevel: number
): boolean {
  return prevValue <= prevLevel && currentValue > currentLevel
}

/**
 * Пересечение вниз - строка 593
 * ta.crossunder(close, level) в оригинале
 */
export function crossunder(
  currentValue: number,
  currentLevel: number,
  prevValue: number,
  prevLevel: number
): boolean {
  return prevValue >= prevLevel && currentValue < currentLevel
}

/**
 * Кумулятивная сумма - строка 317
 * ta.cum(ta.tr)/bar_index в оригинале
 */
export function getCumulativeSum(
  candles: Candle[],
  currentIndex: number
): number {
  let sum = 0

  for (let i = 0; i <= currentIndex; i++) {
    const current = candles[i]
    const prev = i > 0 ? candles[i - 1] : current
    const tr = calculateTR(current, prev)
    sum += tr
  }

  return sum / (currentIndex + 1)
}

/**
 * Среднее значение - используется в нескольких местах
 */
export function average(...values: number[]): number {
  return values.reduce((a, b) => a + b, 0) / values.length
}

/**
 * Абсолютное значение
 */
export function abs(value: number): number {
  return Math.abs(value)
}

/**
 * Округление
 */
export function round(value: number, decimals: number = 0): number {
  return Math.round(value * Math.pow(10, decimals)) / Math.pow(10, decimals)
}

/**
 * Минимум из двух значений
 */
export function min(a: number, b: number): number {
  return Math.min(a, b)
}

/**
 * Максимум из двух значений
 */
export function max(a: number, b: number): number {
  return Math.max(a, b)
}

/**
 * Получить высокий волатильный бар - строки 318-323
 * highVolatilityBar = (high - low) >= (2 * volatilityMeasure)
 */
export function isHighVolatilityBar(
  candle: Candle,
  volatilityMeasure: number
): boolean {
  return candle.high - candle.low >= 2 * volatilityMeasure
}

/**
 * Получить parsed high (для фильтрации волатильных баров)
 * Строка 321: parsedHigh = highVolatilityBar ? low : high
 */
export function getParsedHigh(
  candle: Candle,
  volatilityMeasure: number
): number {
  return isHighVolatilityBar(candle, volatilityMeasure) ? candle.low : candle.high
}

/**
 * Получить parsed low (для фильтрации волатильных баров)
 * Строка 323: parsedLow = highVolatilityBar ? high : low
 */
export function getParsedLow(
  candle: Candle,
  volatilityMeasure: number
): number {
  return isHighVolatilityBar(candle, volatilityMeasure) ? candle.high : candle.low
}

/**
 * Получить volatility меру (ATR или Cumulative Mean Range)
 * Строка 317: volatilityMeasure = orderBlockFilterInput == ATR ? atrMeasure : ta.cum(ta.tr)/bar_index
 */
export function getVolatilityMeasure(
  candles: Candle[],
  currentIndex: number,
  useATR: boolean = true
): number {
  if (useATR) {
    return calculateATR(candles, 200)
  } else {
    return getCumulativeSum(candles, currentIndex)
  }
}

/**
 * Получить max значение из массива
 */
export function getMax(values: number[]): number {
  return Math.max(...values)
}

/**
 * Получить min значение из массива
 */
export function getMin(values: number[]): number {
  return Math.min(...values)
}

/**
 * Найти индекс max значения в массиве
 */
export function getMaxIndex(values: number[]): number {
  let maxIndex = 0
  for (let i = 1; i < values.length; i++) {
    if (values[i] > values[maxIndex]) {
      maxIndex = i
    }
  }
  return maxIndex
}

/**
 * Найти индекс min значения в массиве
 */
export function getMinIndex(values: number[]): number {
  let minIndex = 0
  for (let i = 1; i < values.length; i++) {
    if (values[i] < values[minIndex]) {
      minIndex = i
    }
  }
  return minIndex
}

/**
 * Проверить пересечение: было ниже/равно, теперь выше
 */
export function isCrossoverRaw(prev: number, curr: number, level: number): boolean {
  return prev <= level && curr > level
}

/**
 * Проверить пересечение: было выше/равно, теперь ниже
 */
export function isCrossunderRaw(prev: number, curr: number, level: number): boolean {
  return prev >= level && curr < level
}
