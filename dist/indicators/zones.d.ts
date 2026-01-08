/**
 * Premium/Discount Zones и MTF Levels
 * Строки 660-761 из оригинального индикатора
 */
import { Candle } from '../types/index.js';
import { ZoneData } from '../types/structures.js';
/**
 * Вычислить Premium Zone (top 5%)
 * Строка 756: trailing.top, 0.95*trailing.top + 0.05*trailing.bottom
 */
export declare function calculatePremiumZone(trailingTop: number, trailingBottom: number, startTime: number, endTime: number): ZoneData;
/**
 * Вычислить Discount Zone (bottom 5%)
 * Строка 761: 0.95*trailing.bottom + 0.05*trailing.top, trailing.bottom
 */
export declare function calculateDiscountZone(trailingTop: number, trailingBottom: number, startTime: number, endTime: number): ZoneData;
/**
 * Вычислить Equilibrium Zone (47.5%-52.5%)
 * Строка 759: 0.525*trailing.top + 0.475*trailing.bottom, 0.525*trailing.bottom + 0.475*trailing.top
 */
export declare function calculateEquilibriumZone(trailingTop: number, trailingBottom: number, startTime: number, endTime: number): ZoneData;
/**
 * Обновить trailing extremes
 * Строки 710-713
 */
export declare function updateTrailingExtremes(candle: Candle, currentTop: number, currentBottom: number, currentTopTime: number, currentBottomTime: number): {
    top: number;
    bottom: number;
    topTime: number;
    bottomTime: number;
};
//# sourceMappingURL=zones.d.ts.map