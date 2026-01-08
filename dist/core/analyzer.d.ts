/**
 * Smart Money Concepts Analyzer
 * Главный класс для анализа всех индикаторов
 * Строки 764-822 - EXECUTION секция из оригинального индикатора
 */
import { Candle, Config } from '../types/index.js';
import { AnalysisResult } from '../types/index.js';
export declare class SmartMoneyAnalyzer {
    private candles;
    private config;
    private swingHigh;
    private swingLow;
    private internalHigh;
    private internalLow;
    private equalHigh;
    private equalLow;
    private swingTrend;
    private internalTrend;
    private parsedHighs;
    private parsedLows;
    private highs;
    private lows;
    private times;
    private swingOrderBlocks;
    private internalOrderBlocks;
    private fairValueGaps;
    private allSwingStructures;
    private allInternalStructures;
    private allLocalHighs;
    private allLocalLows;
    private trailingTop;
    private trailingBottom;
    private trailingTopTime;
    private trailingBottomTime;
    private swingLeg;
    private internalLeg;
    private equalHighs;
    private equalLows;
    private currentAlerts;
    private atrMeasure;
    private analysisResult;
    constructor(config?: Partial<Config>);
    /**
     * Установить данные для анализа
     */
    setData(candles: Candle[]): void;
    /**
     * Подготовить данные (заполнить массивы)
     * Строки 325-330
     */
    private prepareData;
    /**
     * Инициализировать начальные значения (trailing extremes)
     * Pivots теперь инициализируются через getCurrentStructure
     */
    private initializePivots;
    /**
     * Выполнить полный анализ
     * Строки 764-822 - EXECUTION секция
     */
    analyze(): AnalysisResult;
    /**
     * getCurrentStructure - ТОЧНАЯ копия логики из PineScript (строки 409-457)
     * Обновляет pivot точки когда формируется новый swing
     *
     * @param size - lookback период (50 для swing, 5 для internal)
     * @param internal - true для internal структур
     */
    private getCurrentStructure;
    /**
     * displayStructure - ТОЧНАЯ копия логики из PineScript (строки 551-612)
     * Детектирует BOS/CHoCH когда цена пересекает pivot уровень
     */
    private displayStructure;
    /**
     * Обработать swing структуры (старая версия - заменена на getCurrentStructure + displayStructure)
     */
    private processStructures;
    /**
     * Обработать internal структуры (используя ту же логику что и swing)
     */
    private processInternalStructures;
    /**
     * Обработать Equal Highs/Lows
     */
    private processEqualHighsLows;
    /**
     * Обработать Fair Value Gaps
     */
    private processFairValueGaps;
    /**
     * Удалить order blocks если они пробиты
     */
    private deleteOrderBlocksIfCrossed;
    /**
     * Вычислить Strong/Weak High/Low на основе trailing extremes и текущего тренда
     * Строки 710-733 из оригинального индикатора
     *
     * Логика:
     * - Strong High = trailing.top когда свингTrend BEARISH (медведи контролируют)
     * - Weak High = trailing.top когда swingTrend BULLISH (быки контролируют)
     * - Strong Low = trailing.bottom когда swingTrend BULLISH (быки контролируют)
     * - Weak Low = trailing.bottom когда swingTrend BEARISH (медведи контролируют)
     */
    private calculateStrongWeakLevels;
    /**
     * Получить результат анализа
     */
    getResult(): AnalysisResult | null;
    /**
     * Получить конфигурацию
     */
    getConfig(): Config;
    /**
     * Получить текущие свечи
     */
    getCandles(): Candle[];
    /**
     * Найти все локальные highs и lows
     * Локальный high = high выше чем соседние бары
     * Локальный low = low ниже чем соседние бары
     */
    private findAllLocalPivots;
}
//# sourceMappingURL=analyzer.d.ts.map