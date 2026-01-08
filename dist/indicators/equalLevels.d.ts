/**
 * Equal Highs/Lows детекция
 * Строки 384-402 из оригинального индикатора
 */
import { EqualLevelData } from '../types/structures.js';
/**
 * Детектировать Equal Highs
 * Строки 440-442
 *
 * Проверка: abs(currentHigh - lastHighLevel) < threshold * atrMeasure
 */
export declare function detectEqualHigh(currentHigh: number, lastHighLevel: number, threshold: number, atrMeasure: number): boolean;
/**
 * Детектировать Equal Lows
 * Строки 419-420
 *
 * Проверка: abs(currentLow - lastLowLevel) < threshold * atrMeasure
 */
export declare function detectEqualLow(currentLow: number, lastLowLevel: number, threshold: number, atrMeasure: number): boolean;
/**
 * Создать Equal Level данные
 */
export declare function createEqualLevelData(level: number, time1: number, time2: number, type: 'high' | 'low'): EqualLevelData;
//# sourceMappingURL=equalLevels.d.ts.map