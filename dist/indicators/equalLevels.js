/**
 * Equal Highs/Lows детекция
 * Строки 384-402 из оригинального индикатора
 */
import { abs } from '../utils/technical.js';
/**
 * Детектировать Equal Highs
 * Строки 440-442
 *
 * Проверка: abs(currentHigh - lastHighLevel) < threshold * atrMeasure
 */
export function detectEqualHigh(currentHigh, lastHighLevel, threshold, atrMeasure) {
    const difference = abs(currentHigh - lastHighLevel);
    const maxDifference = threshold * atrMeasure;
    return difference < maxDifference;
}
/**
 * Детектировать Equal Lows
 * Строки 419-420
 *
 * Проверка: abs(currentLow - lastLowLevel) < threshold * atrMeasure
 */
export function detectEqualLow(currentLow, lastLowLevel, threshold, atrMeasure) {
    const difference = abs(currentLow - lastLowLevel);
    const maxDifference = threshold * atrMeasure;
    return difference < maxDifference;
}
/**
 * Создать Equal Level данные
 */
export function createEqualLevelData(level, time1, time2, type) {
    return {
        level,
        time1,
        time2,
        type
    };
}
//# sourceMappingURL=equalLevels.js.map