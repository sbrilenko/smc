/**
 * Chart Generator - создание SVG графиков с ценой и уровнями
 */
import { Candle, AnalysisResult } from '../types/index.js';
interface ChartConfig {
    width: number;
    height: number;
    margin: number;
    candleWidth: number;
}
/**
 * Генерирует SVG график с ценой, BOS/CHoCH и локальными пиками
 */
export declare function generateChart(candles: Candle[], result: AnalysisResult, config?: Partial<ChartConfig>): string;
/**
 * Генерирует HTML страницу с графиком
 */
export declare function generateHtmlChart(candles: Candle[], result: AnalysisResult, filename?: string): string;
export {};
//# sourceMappingURL=chartGenerator.d.ts.map