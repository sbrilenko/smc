/**
 * Определение swing points (pivot точек)
 * Строки 335-361 из оригинального индикатора
 */
import { Candle } from '../types/index.js';
import { Pivot, Trend } from '../types/structures.js';
/**
 * Инициализировать пустой pivot
 */
export declare function createEmptyPivot(): Pivot;
/**
 * Инициализировать тренд
 */
export declare function createTrend(bias?: number): Trend;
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
export declare function getLeg(candles: Candle[], size: number, currentIndex: number, prevLeg: number): number;
/**
 * Определить начало новой ноги (leg change)
 * Строка 351
 */
export declare function isStartOfNewLeg(currentLeg: number, prevLeg: number): boolean;
/**
 * Определить начало новой медвежьей ноги
 * Строка 356
 */
export declare function isStartOfBearishLeg(currentLeg: number, prevLeg: number): boolean;
/**
 * Определить начало новой бычьей ноги
 * Строка 361
 */
export declare function isStartOfBullishLeg(currentLeg: number, prevLeg: number): boolean;
/**
 * Определить является ли это pivot high (локальный максимум)
 * Используется для определения swing high
 */
export declare function isPivotHigh(candles: Candle[], currentIndex: number, lookback: number): boolean;
/**
 * Определить является ли это pivot low (локальный минимум)
 * Используется для определения swing low
 */
export declare function isPivotLow(candles: Candle[], currentIndex: number, lookback: number): boolean;
/**
 * Найти последний swing high
 */
export declare function getLastSwingHigh(candles: Candle[], currentIndex: number): {
    index: number;
    price: number;
} | null;
/**
 * Найти последний swing low
 */
export declare function getLastSwingLow(candles: Candle[], currentIndex: number): {
    index: number;
    price: number;
} | null;
//# sourceMappingURL=pivot.d.ts.map