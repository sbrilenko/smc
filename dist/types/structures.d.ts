/**
 * Структуры данных (UDT) из PineScript
 * Линии 139-272 из оригинального индикатора
 */
/**
 * Alerts - типы алертов
 * Строки 139-172
 */
export interface Alerts {
    internalBullishBOS: boolean;
    internalBearishBOS: boolean;
    internalBullishCHoCH: boolean;
    internalBearishCHoCH: boolean;
    swingBullishBOS: boolean;
    swingBearishBOS: boolean;
    swingBullishCHoCH: boolean;
    swingBearishCHoCH: boolean;
    internalBullishOrderBlock: boolean;
    internalBearishOrderBlock: boolean;
    swingBullishOrderBlock: boolean;
    swingBearishOrderBlock: boolean;
    equalHighs: boolean;
    equalLows: boolean;
    bullishFairValueGap: boolean;
    bearishFairValueGap: boolean;
}
/**
 * TrailingExtremes - последние экстремумы swing (top & bottom)
 * Строки 174-187
 */
export interface TrailingExtremes {
    top: number;
    bottom: number;
    barTime: number;
    barIndex: number;
    lastTopTime: number;
    lastBottomTime: number;
}
/**
 * FairValueGap - структура Fair Value Gap
 * Строки 189-200
 */
export interface FairValueGap {
    top: number;
    bottom: number;
    bias: number;
    topBox?: {
        leftTime: number;
        rightTime: number;
        topPrice: number;
        bottomPrice: number;
    };
    bottomBox?: {
        leftTime: number;
        rightTime: number;
        topPrice: number;
        bottomPrice: number;
    };
}
/**
 * Trend - смещение тренда
 * Строки 202-205
 */
export interface Trend {
    bias: number;
}
/**
 * EqualDisplay - отображение Equal Highs/Lows
 * Строки 207-212
 */
export interface EqualDisplay {
    linePoint?: {
        x1: number;
        y1: number;
        x2: number;
        y2: number;
    };
    labelPoint?: {
        barIndex: number;
        price: number;
        text: string;
    };
}
/**
 * Pivot - точка поворота (swing point)
 * Строки 214-225
 */
export interface Pivot {
    currentLevel: number;
    lastLevel: number;
    crossed: boolean;
    barTime: number;
    barIndex: number;
}
/**
 * OrderBlock - структура Order Block
 * Строки 227-236
 */
export interface OrderBlock {
    barHigh: number;
    barLow: number;
    barTime: number;
    bias: number;
}
/**
 * StructurePoint - точка структуры (BOS/CHoCH)
 */
export interface StructurePoint {
    time: number;
    barIndex: number;
    price: number;
    type: 'BOS' | 'CHoCH';
}
/**
 * PivotPoint - локальный пик или впадина
 */
export interface PivotPoint {
    time: number;
    barIndex: number;
    price: number;
    type: 'HIGH' | 'LOW';
}
/**
 * OrderBlockData - данные о блоке для вывода
 */
export interface OrderBlockData {
    barHigh: number;
    barLow: number;
    barTime: number;
    bias: 'bullish' | 'bearish';
    midPrice: number;
}
/**
 * FVGData - данные о Fair Value Gap для вывода
 */
export interface FVGData {
    top: number;
    bottom: number;
    bias: 'bullish' | 'bearish';
    time: number;
}
/**
 * EqualLevelData - данные об equal level для вывода
 */
export interface EqualLevelData {
    level: number;
    time1: number;
    time2: number;
    type: 'high' | 'low';
}
/**
 * ZoneData - данные о зоне (premium/discount/equilibrium)
 */
export interface ZoneData {
    topPrice: number;
    bottomPrice: number;
    startTime: number;
    endTime?: number;
    type: 'premium' | 'discount' | 'equilibrium';
}
/**
 * MTFLevelData - данные о MTF уровне
 */
export interface MTFLevelData {
    highPrice: number;
    lowPrice: number;
    highTime: number;
    lowTime: number;
    timeframe: 'D' | 'W' | 'M';
}
/**
 * StrongWeakLevels - данные о strong/weak high/low
 */
export interface StrongWeakLevels {
    strongHigh: number;
    weakHigh: number;
    strongLow: number;
    weakLow: number;
    strongHighTime?: number;
    weakHighTime?: number;
    strongLowTime?: number;
    weakLowTime?: number;
}
/**
 * Internal structure levels - текущие internal pivot уровни
 */
export interface InternalLevels {
    high: number;
    highTime: number;
    low: number;
    lowTime: number;
}
/**
 * AnalysisResult - полный результат анализа
 */
export interface AnalysisResult {
    symbol: string;
    interval: string;
    timestamp: number;
    candleCount: number;
    structures: {
        internal: {
            bullishBOS: StructurePoint[];
            bearishBOS: StructurePoint[];
            bullishCHoCH: StructurePoint[];
            bearishCHoCH: StructurePoint[];
        };
        swing: {
            bullishBOS: StructurePoint[];
            bearishBOS: StructurePoint[];
            bullishCHoCH: StructurePoint[];
            bearishCHoCH: StructurePoint[];
        };
    };
    allStructures?: {
        swing: StructurePoint[];
        internal: StructurePoint[];
    };
    allLocalPivots?: {
        highs: PivotPoint[];
        lows: PivotPoint[];
    };
    orderBlocks: {
        internal: OrderBlockData[];
        swing: OrderBlockData[];
    };
    fairValueGaps: {
        bullish: FVGData[];
        bearish: FVGData[];
    };
    equalLevels: {
        highs: EqualLevelData[];
        lows: EqualLevelData[];
    };
    zones?: {
        premium: ZoneData;
        equilibrium: ZoneData;
        discount: ZoneData;
    };
    mtfLevels?: {
        daily?: MTFLevelData;
        weekly?: MTFLevelData;
        monthly?: MTFLevelData;
    };
    currentTrend: {
        internal: 'bullish' | 'bearish';
        swing: 'bullish' | 'bearish';
    };
    strongWeakLevels?: StrongWeakLevels;
    internalLevels?: InternalLevels;
    lastCandle?: {
        open: number;
        high: number;
        low: number;
        close: number;
        time: number;
    };
}
//# sourceMappingURL=structures.d.ts.map