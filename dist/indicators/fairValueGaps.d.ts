/**
 * Fair Value Gaps (FVG) детекция
 * Строки 623-649 из оригинального индикатора
 */
import { Candle } from '../types/index.js';
import { FairValueGap, FVGData } from '../types/structures.js';
/**
 * Детектировать Fair Value Gaps
 * Строки 634-649
 *
 * Bullish FVG: currentLow > last2High и lastClose > last2High
 * Bearish FVG: currentHigh < last2Low и lastClose < last2Low
 */
export declare function detectFairValueGaps(candles: Candle[], currentIndex: number, autoThreshold?: boolean): {
    bullish: FairValueGap | null;
    bearish: FairValueGap | null;
};
/**
 * Вычислить auto threshold
 * Строка 639: threshold = fairValueGapsThresholdInput ? ta.cum(math.abs(newTimeframe ? barDeltaPercent : 0)) / bar_index * 2 : 0
 */
export declare function calculateAutoThreshold(candles: Candle[], currentIndex: number, barDeltaPercent: number): number;
/**
 * Удалить заполненные FVG
 * Строки 625-630
 *
 * Bullish FVG удаляется если: low < FVG bottom и FVG bullish
 * Bearish FVG удаляется если: high > FVG top и FVG bearish
 */
export declare function deleteFairValueGaps(fairValueGaps: FairValueGap[], lowPrice: number, highPrice: number): FairValueGap[];
/**
 * Конвертировать FairValueGap в FVGData для вывода
 */
export declare function convertToFVGData(fvg: FairValueGap, time: number): FVGData;
//# sourceMappingURL=fairValueGaps.d.ts.map