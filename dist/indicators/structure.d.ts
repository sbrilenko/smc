/**
 * Детекция структуры (BOS/CHoCH)
 * Строки 404-612 из оригинального индикатора
 */
import { Candle } from '../types/index.js';
import { Pivot, Trend } from '../types/structures.js';
/**
 * Детектировать BOS (Break of Structure)
 * Если есть пересечение и тренд был противоположен, это CHoCH
 * Если нет - это BOS
 */
export declare function detectStructure(candles: Candle[], currentIndex: number, pivot: Pivot, trend: Trend, isPivotHigh: boolean): {
    type: 'BOS' | 'CHoCH' | null;
    crossed: boolean;
};
/**
 * Обновить тренд при структурном изменении
 * Строки 578-604
 */
export declare function updateTrendOnStructureBreak(trend: Trend, isPivotHigh: boolean): void;
/**
 * Проверить confluence фильтр для internal структур
 * Строки 555-557
 * bullishBar := high - math.max(close, open) > math.min(close, open - low)
 * bearishBar := high - math.max(close, open) < math.min(close, open - low)
 */
export declare function checkBullishBarConfluence(candle: Candle): boolean;
export declare function checkBearishBarConfluence(candle: Candle): boolean;
//# sourceMappingURL=structure.d.ts.map