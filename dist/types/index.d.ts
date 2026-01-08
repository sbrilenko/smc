/**
 * Основные типы данных для Smart Money Concepts анализатора
 * Конвертировано из PineScript индикатора LuxAlgo (строки 9-300)
 */
export * from './structures.js';
export declare const BULLISH_LEG = 1;
export declare const BEARISH_LEG = 0;
export declare const BULLISH = 1;
export declare const BEARISH = -1;
export declare const GREEN = "#089981";
export declare const RED = "#F23645";
export declare const BLUE = "#2157f3";
export declare const GRAY = "#878b94";
export declare const MONO_BULLISH = "#b2b5be";
export declare const MONO_BEARISH = "#5d606b";
export declare const HISTORICAL = "historical";
export declare const PRESENT = "present";
export declare const COLORED = "colored";
export declare const MONOCHROME = "monochrome";
export declare const ALL = "all";
export declare const BOS = "BOS";
export declare const CHOCH = "CHoCH";
export declare const ATR = "atr";
export declare const RANGE = "range";
export declare const CLOSE = "close";
export declare const HIGHLOW = "highlow";
/**
 * Структура свечи (OHLCV)
 */
export interface Candle {
    time: number;
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number;
}
/**
 * Конфигурация анализатора
 * Соответствует всем input параметрам из PineScript (строки 76-134)
 */
export interface Config {
    mode: 'historical' | 'present';
    style: 'colored' | 'monochrome';
    showInternals: boolean;
    showInternalBull: 'all' | 'BOS' | 'CHoCH';
    internalBullColor: string;
    showInternalBear: 'all' | 'BOS' | 'CHoCH';
    internalBearColor: string;
    internalFilterConfluence: boolean;
    internalStructureSize: 'tiny' | 'small' | 'normal';
    showStructure: boolean;
    showSwingBull: 'all' | 'BOS' | 'CHoCH';
    swingBullColor: string;
    showSwingBear: 'all' | 'BOS' | 'CHoCH';
    swingBearColor: string;
    swingStructureSize: 'tiny' | 'small' | 'normal';
    showSwings: boolean;
    swingsLength: number;
    showHighLowSwings: boolean;
    showInternalOrderBlocks: boolean;
    internalOrderBlocksSize: number;
    showSwingOrderBlocks: boolean;
    swingOrderBlocksSize: number;
    orderBlockFilter: 'atr' | 'range';
    orderBlockMitigation: 'close' | 'highlow';
    internalBullishOrderBlockColor: string;
    internalBearishOrderBlockColor: string;
    swingBullishOrderBlockColor: string;
    swingBearishOrderBlockColor: string;
    showEqualHighsLows: boolean;
    equalHighsLowsLength: number;
    equalHighsLowsThreshold: number;
    equalHighsLowsSize: 'tiny' | 'small' | 'normal';
    showFairValueGaps: boolean;
    fairValueGapsAutoThreshold: boolean;
    fairValueGapsTimeframe: string;
    fairValueGapsBullColor: string;
    fairValueGapsBearColor: string;
    fairValueGapsExtend: number;
    showDailyLevels: boolean;
    dailyLevelsStyle: 'solid' | 'dashed' | 'dotted';
    dailyLevelsColor: string;
    showWeeklyLevels: boolean;
    weeklyLevelsStyle: 'solid' | 'dashed' | 'dotted';
    weeklyLevelsColor: string;
    showMonthlyLevels: boolean;
    monthlyLevelsStyle: 'solid' | 'dashed' | 'dotted';
    monthlyLevelsColor: string;
    showPremiumDiscountZones: boolean;
    premiumZoneColor: string;
    equilibriumZoneColor: string;
    discountZoneColor: string;
    showTrendCandles: boolean;
    symbol: string;
    interval: string;
    limit: number;
    output: 'json' | 'pretty' | 'summary';
}
/**
 * Дефолтные значения конфигурации
 * Соответствуют описанным в плане значениям
 */
export declare const DEFAULT_CONFIG: Config;
//# sourceMappingURL=index.d.ts.map