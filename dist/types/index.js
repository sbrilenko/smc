/**
 * Основные типы данных для Smart Money Concepts анализатора
 * Конвертировано из PineScript индикатора LuxAlgo (строки 9-300)
 */
// Re-export типы из structures
export * from './structures.js';
// Константы для направлений (строки 9-13)
export const BULLISH_LEG = 1;
export const BEARISH_LEG = 0;
export const BULLISH = 1;
export const BEARISH = -1;
// Цветовые константы (строки 15-20)
export const GREEN = '#089981';
export const RED = '#F23645';
export const BLUE = '#2157f3';
export const GRAY = '#878b94';
export const MONO_BULLISH = '#b2b5be';
export const MONO_BEARISH = '#5d606b';
// Текстовые константы (строки 22-30)
export const HISTORICAL = 'historical';
export const PRESENT = 'present';
export const COLORED = 'colored';
export const MONOCHROME = 'monochrome';
export const ALL = 'all';
export const BOS = 'BOS';
export const CHOCH = 'CHoCH';
export const ATR = 'atr';
export const RANGE = 'range';
export const CLOSE = 'close';
export const HIGHLOW = 'highlow';
/**
 * Дефолтные значения конфигурации
 * Соответствуют описанным в плане значениям
 */
export const DEFAULT_CONFIG = {
    mode: 'historical',
    style: 'monochrome',
    showInternals: true,
    showInternalBull: 'all',
    internalBullColor: GREEN,
    showInternalBear: 'all',
    internalBearColor: RED,
    internalFilterConfluence: false,
    internalStructureSize: 'tiny',
    showStructure: true,
    showSwingBull: 'all',
    swingBullColor: GREEN,
    showSwingBear: 'all',
    swingBearColor: RED,
    swingStructureSize: 'small',
    showSwings: false,
    swingsLength: 50,
    showHighLowSwings: true,
    showInternalOrderBlocks: true,
    internalOrderBlocksSize: 10,
    showSwingOrderBlocks: false,
    swingOrderBlocksSize: 5,
    orderBlockFilter: 'atr',
    orderBlockMitigation: 'highlow',
    internalBullishOrderBlockColor: '#3179f5',
    internalBearishOrderBlockColor: '#f77c80',
    swingBullishOrderBlockColor: '#1848cc',
    swingBearishOrderBlockColor: '#b22833',
    showEqualHighsLows: true,
    equalHighsLowsLength: 3,
    equalHighsLowsThreshold: 0.05,
    equalHighsLowsSize: 'tiny',
    showFairValueGaps: false,
    fairValueGapsAutoThreshold: true,
    fairValueGapsTimeframe: '',
    fairValueGapsBullColor: '#00ff68',
    fairValueGapsBearColor: '#ff0008',
    fairValueGapsExtend: 1,
    showDailyLevels: false,
    dailyLevelsStyle: 'solid',
    dailyLevelsColor: BLUE,
    showWeeklyLevels: false,
    weeklyLevelsStyle: 'solid',
    weeklyLevelsColor: BLUE,
    showMonthlyLevels: false,
    monthlyLevelsStyle: 'solid',
    monthlyLevelsColor: BLUE,
    showPremiumDiscountZones: false,
    premiumZoneColor: RED,
    equilibriumZoneColor: GRAY,
    discountZoneColor: GREEN,
    showTrendCandles: false,
    symbol: 'BTCUSDT',
    interval: '15m',
    limit: 500,
    output: 'pretty'
};
//# sourceMappingURL=index.js.map