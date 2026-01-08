/**
 * Smart Money Concepts Analyzer
 * Главный класс для анализа всех индикаторов
 * Строки 764-822 - EXECUTION секция из оригинального индикатора
 */
import { DEFAULT_CONFIG, BULLISH, BEARISH } from '../types/index.js';
import { calculateATR, getVolatilityMeasure, getParsedHigh, getParsedLow } from '../utils/technical.js';
import { getLeg, isStartOfNewLeg, isStartOfBullishLeg, isStartOfBearishLeg, createEmptyPivot, createTrend } from '../indicators/pivot.js';
import { crossover, crossunder } from '../utils/technical.js';
import { checkBullishBarConfluence, checkBearishBarConfluence } from '../indicators/structure.js';
import { deleteOrderBlocks, convertToOrderBlockData } from '../indicators/orderBlocks.js';
import { detectFairValueGaps, deleteFairValueGaps, convertToFVGData } from '../indicators/fairValueGaps.js';
import { detectEqualHigh, detectEqualLow, createEqualLevelData } from '../indicators/equalLevels.js';
import { updateTrailingExtremes, calculatePremiumZone, calculateDiscountZone, calculateEquilibriumZone } from '../indicators/zones.js';
export class SmartMoneyAnalyzer {
    constructor(config) {
        this.candles = [];
        // Хранилище данных (строки 259-275)
        this.parsedHighs = [];
        this.parsedLows = [];
        this.highs = [];
        this.lows = [];
        this.times = [];
        // Order Blocks (строки 273-279)
        this.swingOrderBlocks = [];
        this.internalOrderBlocks = [];
        // Fair Value Gaps (строка 259)
        this.fairValueGaps = [];
        // BOS/CHoCH структуры для сохранения всех структур
        this.allSwingStructures = [];
        this.allInternalStructures = [];
        // Все локальные highs и lows для простого сравнения с текущей ценой
        this.allLocalHighs = [];
        this.allLocalLows = [];
        // Trailing extremes (строка 271)
        this.trailingTop = 0;
        this.trailingBottom = 0;
        this.trailingTopTime = 0;
        this.trailingBottomTime = 0;
        // Leg состояния (var в PineScript - сохраняются между барами)
        this.swingLeg = 0;
        this.internalLeg = 0;
        // Equal levels
        this.equalHighs = [];
        this.equalLows = [];
        // Кэш ATR и волатильности
        this.atrMeasure = 0;
        // Результаты анализа
        this.analysisResult = null;
        this.config = { ...DEFAULT_CONFIG, ...config };
        // Инициализация pivots
        this.swingHigh = createEmptyPivot();
        this.swingLow = createEmptyPivot();
        this.internalHigh = createEmptyPivot();
        this.internalLow = createEmptyPivot();
        this.equalHigh = createEmptyPivot();
        this.equalLow = createEmptyPivot();
        // Инициализация trends
        this.swingTrend = createTrend(0);
        this.internalTrend = createTrend(0);
        // Инициализация alerts
        this.currentAlerts = {
            internalBullishBOS: false,
            internalBearishBOS: false,
            internalBullishCHoCH: false,
            internalBearishCHoCH: false,
            swingBullishBOS: false,
            swingBearishBOS: false,
            swingBullishCHoCH: false,
            swingBearishCHoCH: false,
            internalBullishOrderBlock: false,
            internalBearishOrderBlock: false,
            swingBullishOrderBlock: false,
            swingBearishOrderBlock: false,
            equalHighs: false,
            equalLows: false,
            bullishFairValueGap: false,
            bearishFairValueGap: false
        };
    }
    /**
     * Установить данные для анализа
     */
    setData(candles) {
        this.candles = [...candles];
        this.prepareData();
    }
    /**
     * Подготовить данные (заполнить массивы)
     * Строки 325-330
     */
    prepareData() {
        this.parsedHighs = [];
        this.parsedLows = [];
        this.highs = [];
        this.lows = [];
        this.times = [];
        this.atrMeasure = calculateATR(this.candles, 200);
        for (const candle of this.candles) {
            const volatilityMeasure = getVolatilityMeasure(this.candles, this.candles.indexOf(candle), this.config.orderBlockFilter === 'atr');
            const parsedHigh = getParsedHigh(candle, volatilityMeasure);
            const parsedLow = getParsedLow(candle, volatilityMeasure);
            this.parsedHighs.push(parsedHigh);
            this.parsedLows.push(parsedLow);
            this.highs.push(candle.high);
            this.lows.push(candle.low);
            this.times.push(candle.time);
        }
        // Инициализировать trailing extremes с первой свечи
        if (this.candles.length > 0) {
            this.trailingTop = this.candles[0].high;
            this.trailingBottom = this.candles[0].low;
            this.trailingTopTime = this.candles[0].time;
            this.trailingBottomTime = this.candles[0].time;
        }
    }
    /**
     * Инициализировать начальные значения (trailing extremes)
     * Pivots теперь инициализируются через getCurrentStructure
     */
    initializePivots() {
        // Инициализировать trailing extremes с первой свечи
        if (this.candles.length > 0) {
            this.trailingTop = this.candles[0].high;
            this.trailingBottom = this.candles[0].low;
            this.trailingTopTime = this.candles[0].time;
            this.trailingBottomTime = this.candles[0].time;
        }
        // Сбросить leg состояния
        this.swingLeg = 0;
        this.internalLeg = 0;
    }
    /**
     * Выполнить полный анализ
     * Строки 764-822 - EXECUTION секция
     */
    analyze() {
        if (this.candles.length === 0) {
            throw new Error('No candles data provided');
        }
        // Инициализировать pivots перед анализом
        this.initializePivots();
        // Сбросить результаты алертов
        this.currentAlerts = {
            internalBullishBOS: false,
            internalBearishBOS: false,
            internalBullishCHoCH: false,
            internalBearishCHoCH: false,
            swingBullishBOS: false,
            swingBearishBOS: false,
            swingBullishCHoCH: false,
            swingBearishCHoCH: false,
            internalBullishOrderBlock: false,
            internalBearishOrderBlock: false,
            swingBullishOrderBlock: false,
            swingBearishOrderBlock: false,
            equalHighs: false,
            equalLows: false,
            bullishFairValueGap: false,
            bearishFairValueGap: false
        };
        // Сбросить результаты
        const swingBullishBOS = [];
        const swingBearishBOS = [];
        const swingBullishCHoCH = [];
        const swingBearishCHoCH = [];
        const internalBullishBOS = [];
        const internalBearishBOS = [];
        const internalBullishCHoCH = [];
        const internalBearishCHoCH = [];
        // Обработать каждую свечу
        for (let i = 0; i < this.candles.length; i++) {
            const candle = this.candles[i];
            const currentIndex = i;
            // Обновить trailing extremes
            if (this.config.showHighLowSwings || this.config.showPremiumDiscountZones) {
                const updated = updateTrailingExtremes(candle, this.trailingTop, this.trailingBottom, this.trailingTopTime, this.trailingBottomTime);
                this.trailingTop = updated.top;
                this.trailingBottom = updated.bottom;
                this.trailingTopTime = updated.topTime;
                this.trailingBottomTime = updated.bottomTime;
            }
            // Процесс структур и детекция
            this.processStructures(currentIndex, swingBullishBOS, swingBearishBOS, swingBullishCHoCH, swingBearishCHoCH);
            this.processInternalStructures(currentIndex, internalBullishBOS, internalBearishBOS, internalBullishCHoCH, internalBearishCHoCH);
            // Equal highs/lows
            if (this.config.showEqualHighsLows) {
                this.processEqualHighsLows(currentIndex);
            }
            // Fair value gaps
            if (this.config.showFairValueGaps) {
                this.processFairValueGaps(currentIndex);
                this.fairValueGaps = deleteFairValueGaps(this.fairValueGaps, candle.low, candle.high);
            }
            // Order blocks - удаление
            if (this.config.showInternalOrderBlocks) {
                this.internalOrderBlocks = this.deleteOrderBlocksIfCrossed(this.internalOrderBlocks, candle.close, candle.high, candle.low, true);
            }
            if (this.config.showSwingOrderBlocks) {
                this.swingOrderBlocks = this.deleteOrderBlocksIfCrossed(this.swingOrderBlocks, candle.close, candle.high, candle.low, false);
            }
        }
        // Найти все локальные highs и lows
        this.findAllLocalPivots();
        // Собрать результат
        this.analysisResult = {
            symbol: this.config.symbol,
            interval: this.config.interval,
            timestamp: Date.now(),
            candleCount: this.candles.length,
            structures: {
                swing: {
                    bullishBOS: swingBullishBOS,
                    bearishBOS: swingBearishBOS,
                    bullishCHoCH: swingBullishCHoCH,
                    bearishCHoCH: swingBearishCHoCH
                },
                internal: {
                    bullishBOS: internalBullishBOS,
                    bearishBOS: internalBearishBOS,
                    bullishCHoCH: internalBullishCHoCH,
                    bearishCHoCH: internalBearishCHoCH
                }
            },
            allStructures: {
                swing: this.allSwingStructures,
                internal: this.allInternalStructures
            },
            allLocalPivots: {
                highs: this.allLocalHighs,
                lows: this.allLocalLows
            },
            orderBlocks: {
                swing: this.swingOrderBlocks.map(convertToOrderBlockData),
                internal: this.internalOrderBlocks.map(convertToOrderBlockData)
            },
            fairValueGaps: {
                bullish: this.fairValueGaps
                    .filter(fvg => fvg.bias === BULLISH)
                    .map((fvg, i) => convertToFVGData(fvg, this.times[this.candles.length - 1])),
                bearish: this.fairValueGaps
                    .filter(fvg => fvg.bias === BEARISH)
                    .map((fvg, i) => convertToFVGData(fvg, this.times[this.candles.length - 1]))
            },
            equalLevels: {
                highs: this.equalHighs,
                lows: this.equalLows
            },
            currentTrend: {
                swing: this.swingTrend.bias === BULLISH ? 'bullish' : 'bearish',
                internal: this.internalTrend.bias === BULLISH ? 'bullish' : 'bearish'
            },
            zones: this.config.showPremiumDiscountZones ? {
                premium: calculatePremiumZone(this.trailingTop, this.trailingBottom, this.trailingTopTime, this.times[this.candles.length - 1]),
                discount: calculateDiscountZone(this.trailingTop, this.trailingBottom, this.trailingTopTime, this.times[this.candles.length - 1]),
                equilibrium: calculateEquilibriumZone(this.trailingTop, this.trailingBottom, this.trailingTopTime, this.times[this.candles.length - 1])
            } : undefined,
            strongWeakLevels: this.calculateStrongWeakLevels(),
            // Internal structure levels для мониторинга internal CHoCH/BOS
            internalLevels: {
                high: this.internalHigh.currentLevel,
                highTime: this.internalHigh.barTime,
                low: this.internalLow.currentLevel,
                lowTime: this.internalLow.barTime
            },
            lastCandle: this.candles.length > 0 ? {
                open: this.candles[this.candles.length - 1].open,
                high: this.candles[this.candles.length - 1].high,
                low: this.candles[this.candles.length - 1].low,
                close: this.candles[this.candles.length - 1].close,
                time: this.candles[this.candles.length - 1].time
            } : undefined
        };
        return this.analysisResult;
    }
    /**
     * getCurrentStructure - ТОЧНАЯ копия логики из PineScript (строки 409-457)
     * Обновляет pivot точки когда формируется новый swing
     *
     * @param size - lookback период (50 для swing, 5 для internal)
     * @param internal - true для internal структур
     */
    getCurrentStructure(currentIndex, size, internal = false) {
        if (currentIndex < size * 2)
            return;
        // Получить текущую ногу (leg) и предыдущую
        const prevLeg = internal ? this.internalLeg : this.swingLeg;
        const currentLeg = getLeg(this.candles, size, currentIndex, prevLeg);
        // Обновить состояние leg
        if (internal) {
            this.internalLeg = currentLeg;
        }
        else {
            this.swingLeg = currentLeg;
        }
        // Проверить начало новой ноги
        const newPivot = isStartOfNewLeg(currentLeg, prevLeg);
        const pivotLow = isStartOfBullishLeg(currentLeg, prevLeg);
        const pivotHigh = isStartOfBearishLeg(currentLeg, prevLeg);
        if (newPivot) {
            // Индекс бара со смещением (как в PineScript: low[size], high[size])
            const offsetIndex = currentIndex - size;
            if (offsetIndex < 0)
                return;
            const offsetCandle = this.candles[offsetIndex];
            if (pivotLow) {
                // Новый swing/internal low сформировался
                const pivot = internal ? this.internalLow : this.swingLow;
                pivot.lastLevel = pivot.currentLevel;
                pivot.currentLevel = offsetCandle.low;
                pivot.crossed = false;
                pivot.barTime = offsetCandle.time;
                pivot.barIndex = offsetIndex;
                // Обновить trailing extremes только для swing (не internal)
                if (!internal) {
                    this.trailingBottom = pivot.currentLevel;
                    this.trailingBottomTime = pivot.barTime;
                }
            }
            else if (pivotHigh) {
                // Новый swing/internal high сформировался
                const pivot = internal ? this.internalHigh : this.swingHigh;
                pivot.lastLevel = pivot.currentLevel;
                pivot.currentLevel = offsetCandle.high;
                pivot.crossed = false;
                pivot.barTime = offsetCandle.time;
                pivot.barIndex = offsetIndex;
                // Обновить trailing extremes только для swing (не internal)
                if (!internal) {
                    this.trailingTop = pivot.currentLevel;
                    this.trailingTopTime = pivot.barTime;
                }
            }
        }
    }
    /**
     * displayStructure - ТОЧНАЯ копия логики из PineScript (строки 551-612)
     * Детектирует BOS/CHoCH когда цена пересекает pivot уровень
     */
    displayStructure(currentIndex, internal, bullishBOS, bearishBOS, bullishCHoCH, bearishCHoCH) {
        if (currentIndex === 0)
            return;
        const candle = this.candles[currentIndex];
        const prevCandle = this.candles[currentIndex - 1];
        // Confluence filter для internal
        let bullishBar = true;
        let bearishBar = true;
        if (internal && this.config.internalFilterConfluence) {
            bullishBar = checkBullishBarConfluence(candle);
            bearishBar = checkBearishBarConfluence(candle);
        }
        const pivotHigh = internal ? this.internalHigh : this.swingHigh;
        const pivotLow = internal ? this.internalLow : this.swingLow;
        const trend = internal ? this.internalTrend : this.swingTrend;
        // Проверка extraCondition для internal (строки 565, 590 в PineScript)
        const extraConditionBullish = internal
            ? this.internalHigh.currentLevel !== this.swingHigh.currentLevel && bullishBar
            : true;
        const extraConditionBearish = internal
            ? this.internalLow.currentLevel !== this.swingLow.currentLevel && bearishBar
            : true;
        // Bullish crossover (цена пересекает pivot high вверх)
        if (extraConditionBullish) {
            const crossed = crossover(candle.close, pivotHigh.currentLevel, prevCandle.close, pivotHigh.currentLevel);
            if (crossed && !pivotHigh.crossed && pivotHigh.currentLevel > 0) {
                const tag = trend.bias === BEARISH ? 'CHoCH' : 'BOS';
                pivotHigh.crossed = true;
                trend.bias = BULLISH;
                const structurePoint = {
                    time: candle.time,
                    barIndex: pivotHigh.barIndex, // Используем barIndex пивота, а не текущий!
                    price: pivotHigh.currentLevel,
                    type: tag
                };
                if (tag === 'BOS') {
                    bullishBOS.push(structurePoint);
                }
                else {
                    bullishCHoCH.push(structurePoint);
                }
                if (internal) {
                    this.allInternalStructures.unshift(structurePoint);
                }
                else {
                    this.allSwingStructures.unshift(structurePoint);
                }
            }
        }
        // Bearish crossunder (цена пересекает pivot low вниз)
        if (extraConditionBearish) {
            const crossed = crossunder(candle.close, pivotLow.currentLevel, prevCandle.close, pivotLow.currentLevel);
            if (crossed && !pivotLow.crossed && pivotLow.currentLevel > 0) {
                const tag = trend.bias === BULLISH ? 'CHoCH' : 'BOS';
                pivotLow.crossed = true;
                trend.bias = BEARISH;
                const structurePoint = {
                    time: candle.time,
                    barIndex: pivotLow.barIndex, // Используем barIndex пивота, а не текущий!
                    price: pivotLow.currentLevel,
                    type: tag
                };
                if (tag === 'BOS') {
                    bearishBOS.push(structurePoint);
                }
                else {
                    bearishCHoCH.push(structurePoint);
                }
                if (internal) {
                    this.allInternalStructures.unshift(structurePoint);
                }
                else {
                    this.allSwingStructures.unshift(structurePoint);
                }
            }
        }
    }
    /**
     * Обработать swing структуры (старая версия - заменена на getCurrentStructure + displayStructure)
     */
    processStructures(currentIndex, bullishBOS, bearishBOS, bullishCHoCH, bearishCHoCH) {
        // Шаг 1: Обновить pivot точки (как getCurrentStructure в PineScript)
        this.getCurrentStructure(currentIndex, this.config.swingsLength, false);
        // Шаг 2: Детектировать BOS/CHoCH (как displayStructure в PineScript)
        this.displayStructure(currentIndex, false, bullishBOS, bearishBOS, bullishCHoCH, bearishCHoCH);
    }
    /**
     * Обработать internal структуры (используя ту же логику что и swing)
     */
    processInternalStructures(currentIndex, bullishBOS, bearishBOS, bullishCHoCH, bearishCHoCH) {
        // Шаг 1: Обновить internal pivot точки (как getCurrentStructure(5, false, true) в PineScript)
        this.getCurrentStructure(currentIndex, 5, true);
        // Шаг 2: Детектировать internal BOS/CHoCH
        this.displayStructure(currentIndex, true, bullishBOS, bearishBOS, bullishCHoCH, bearishCHoCH);
    }
    /**
     * Обработать Equal Highs/Lows
     */
    processEqualHighsLows(currentIndex) {
        if (currentIndex < this.config.equalHighsLowsLength)
            return;
        const candle = this.candles[currentIndex];
        // Проверить equal high
        if (detectEqualHigh(candle.high, this.equalHigh.currentLevel, this.config.equalHighsLowsThreshold, this.atrMeasure)) {
            this.equalHighs.push(createEqualLevelData(candle.high, this.equalHigh.barTime, candle.time, 'high'));
        }
        // Проверить equal low
        if (detectEqualLow(candle.low, this.equalLow.currentLevel, this.config.equalHighsLowsThreshold, this.atrMeasure)) {
            this.equalLows.push(createEqualLevelData(candle.low, this.equalLow.barTime, candle.time, 'low'));
        }
    }
    /**
     * Обработать Fair Value Gaps
     */
    processFairValueGaps(currentIndex) {
        const { bullish, bearish } = detectFairValueGaps(this.candles, currentIndex, this.config.fairValueGapsAutoThreshold);
        if (bullish) {
            this.fairValueGaps.unshift(bullish);
        }
        if (bearish) {
            this.fairValueGaps.unshift(bearish);
        }
    }
    /**
     * Удалить order blocks если они пробиты
     */
    deleteOrderBlocksIfCrossed(orderBlocks, closePrice, highPrice, lowPrice, isInternal) {
        const mitigationType = this.config.orderBlockMitigation;
        return deleteOrderBlocks(orderBlocks, closePrice, highPrice, lowPrice, mitigationType);
    }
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
    calculateStrongWeakLevels() {
        // Если нет данных о trailing extremes, вернуть нули
        if (this.trailingTop === 0 || this.trailingBottom === 0) {
            return {
                strongHigh: 0,
                weakHigh: 0,
                strongLow: 0,
                weakLow: 0,
                strongHighTime: 0,
                weakHighTime: 0,
                strongLowTime: 0,
                weakLowTime: 0
            };
        }
        // В PineScript есть только 2 уровня: trailing.top и trailing.bottom
        // "Strong" vs "Weak" - это МЕТКА в зависимости от текущего тренда:
        //
        // Строка 728: swingTrend.bias == BEARISH ? 'Strong High' : 'Weak High'
        // Строка 733: swingTrend.bias == BULLISH ? 'Strong Low' : 'Weak Low'
        //
        // При BEARISH тренде:
        //   - top = "Strong High" (пробитие = CHoCH вверх)
        //   - bottom = "Weak Low" (пробитие = BOS вниз, продолжение)
        //
        // При BULLISH тренде:
        //   - top = "Weak High" (пробитие = BOS вверх, продолжение)
        //   - bottom = "Strong Low" (пробитие = CHoCH вниз)
        const isBearish = this.swingTrend.bias === BEARISH;
        return {
            // Strong High только в BEARISH тренде (иначе 0)
            strongHigh: isBearish ? this.trailingTop : 0,
            // Weak High только в BULLISH тренде (иначе 0)
            weakHigh: !isBearish ? this.trailingTop : 0,
            // Strong Low только в BULLISH тренде (иначе 0)
            strongLow: !isBearish ? this.trailingBottom : 0,
            // Weak Low только в BEARISH тренде (иначе 0)
            weakLow: isBearish ? this.trailingBottom : 0,
            // Time values
            strongHighTime: isBearish ? this.trailingTopTime : 0,
            weakHighTime: !isBearish ? this.trailingTopTime : 0,
            strongLowTime: !isBearish ? this.trailingBottomTime : 0,
            weakLowTime: isBearish ? this.trailingBottomTime : 0
        };
    }
    /**
     * Получить результат анализа
     */
    getResult() {
        return this.analysisResult;
    }
    /**
     * Получить конфигурацию
     */
    getConfig() {
        return this.config;
    }
    /**
     * Получить текущие свечи
     */
    getCandles() {
        return this.candles;
    }
    /**
     * Найти все локальные highs и lows
     * Локальный high = high выше чем соседние бары
     * Локальный low = low ниже чем соседние бары
     */
    findAllLocalPivots() {
        this.allLocalHighs = [];
        this.allLocalLows = [];
        const lookback = 2; // Проверяем 2 бара слева и справа
        for (let i = lookback; i < this.candles.length - lookback; i++) {
            const candle = this.candles[i];
            // Проверяем локальный high
            let isLocalHigh = true;
            for (let j = i - lookback; j <= i + lookback; j++) {
                if (j !== i && this.candles[j].high >= candle.high) {
                    isLocalHigh = false;
                    break;
                }
            }
            if (isLocalHigh) {
                this.allLocalHighs.unshift({
                    time: candle.time,
                    barIndex: i,
                    price: candle.high,
                    type: 'HIGH'
                });
            }
            // Проверяем локальный low
            let isLocalLow = true;
            for (let j = i - lookback; j <= i + lookback; j++) {
                if (j !== i && this.candles[j].low <= candle.low) {
                    isLocalLow = false;
                    break;
                }
            }
            if (isLocalLow) {
                this.allLocalLows.unshift({
                    time: candle.time,
                    barIndex: i,
                    price: candle.low,
                    type: 'LOW'
                });
            }
        }
    }
}
//# sourceMappingURL=analyzer.js.map