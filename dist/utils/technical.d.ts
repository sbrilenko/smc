/**
 * Технические индикаторы и расчеты
 * Аналоги PineScript функций из оригинального индикатора (строки 315-401)
 */
import { Candle } from '../types/index.js';
/**
 * Average True Range (ATR) - строка 315
 * ta.atr(200) в оригинале
 */
export declare function calculateATR(candles: Candle[], period?: number): number;
/**
 * True Range - компонент ATR
 */
export declare function calculateTR(current: Candle, prev: Candle): number;
/**
 * Получить максимум за период - строка 339
 * ta.highest(size) в оригинале
 */
export declare function getHighest(candles: Candle[], period: number, currentIndex: number): number;
/**
 * Получить минимум за период - строка 340
 * ta.lowest(size) в оригинале
 */
export declare function getLowest(candles: Candle[], period: number, currentIndex: number): number;
/**
 * Изменение значения - строки 351, 356, 361
 * ta.change(leg) в оригинале
 */
export declare function getChange<T>(value: T, prevValue: T): number;
/**
 * Пересечение вверх - строка 568
 * ta.crossover(close, level) в оригинале
 */
export declare function crossover(currentValue: number, currentLevel: number, prevValue: number, prevLevel: number): boolean;
/**
 * Пересечение вниз - строка 593
 * ta.crossunder(close, level) в оригинале
 */
export declare function crossunder(currentValue: number, currentLevel: number, prevValue: number, prevLevel: number): boolean;
/**
 * Кумулятивная сумма - строка 317
 * ta.cum(ta.tr)/bar_index в оригинале
 */
export declare function getCumulativeSum(candles: Candle[], currentIndex: number): number;
/**
 * Среднее значение - используется в нескольких местах
 */
export declare function average(...values: number[]): number;
/**
 * Абсолютное значение
 */
export declare function abs(value: number): number;
/**
 * Округление
 */
export declare function round(value: number, decimals?: number): number;
/**
 * Минимум из двух значений
 */
export declare function min(a: number, b: number): number;
/**
 * Максимум из двух значений
 */
export declare function max(a: number, b: number): number;
/**
 * Получить высокий волатильный бар - строки 318-323
 * highVolatilityBar = (high - low) >= (2 * volatilityMeasure)
 */
export declare function isHighVolatilityBar(candle: Candle, volatilityMeasure: number): boolean;
/**
 * Получить parsed high (для фильтрации волатильных баров)
 * Строка 321: parsedHigh = highVolatilityBar ? low : high
 */
export declare function getParsedHigh(candle: Candle, volatilityMeasure: number): number;
/**
 * Получить parsed low (для фильтрации волатильных баров)
 * Строка 323: parsedLow = highVolatilityBar ? high : low
 */
export declare function getParsedLow(candle: Candle, volatilityMeasure: number): number;
/**
 * Получить volatility меру (ATR или Cumulative Mean Range)
 * Строка 317: volatilityMeasure = orderBlockFilterInput == ATR ? atrMeasure : ta.cum(ta.tr)/bar_index
 */
export declare function getVolatilityMeasure(candles: Candle[], currentIndex: number, useATR?: boolean): number;
/**
 * Получить max значение из массива
 */
export declare function getMax(values: number[]): number;
/**
 * Получить min значение из массива
 */
export declare function getMin(values: number[]): number;
/**
 * Найти индекс max значения в массиве
 */
export declare function getMaxIndex(values: number[]): number;
/**
 * Найти индекс min значения в массиве
 */
export declare function getMinIndex(values: number[]): number;
/**
 * Проверить пересечение: было ниже/равно, теперь выше
 */
export declare function isCrossoverRaw(prev: number, curr: number, level: number): boolean;
/**
 * Проверить пересечение: было выше/равно, теперь ниже
 */
export declare function isCrossunderRaw(prev: number, curr: number, level: number): boolean;
//# sourceMappingURL=technical.d.ts.map