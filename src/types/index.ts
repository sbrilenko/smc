/**
 * Основные типы данных для Smart Money Concepts анализатора
 * Конвертировано из PineScript индикатора LuxAlgo (строки 9-300)
 */

// Re-export типы из structures
export * from './structures.js'

// Константы для направлений (строки 9-13)
export const BULLISH_LEG = 1
export const BEARISH_LEG = 0
export const BULLISH = 1
export const BEARISH = -1

// Цветовые константы (строки 15-20)
export const GREEN = '#089981'
export const RED = '#F23645'
export const BLUE = '#2157f3'
export const GRAY = '#878b94'
export const MONO_BULLISH = '#b2b5be'
export const MONO_BEARISH = '#5d606b'

// Текстовые константы (строки 22-30)
export const HISTORICAL = 'historical'
export const PRESENT = 'present'
export const COLORED = 'colored'
export const MONOCHROME = 'monochrome'
export const ALL = 'all'
export const BOS = 'BOS'
export const CHOCH = 'CHoCH'
export const ATR = 'atr'
export const RANGE = 'range'
export const CLOSE = 'close'
export const HIGHLOW = 'highlow'

/**
 * Структура свечи (OHLCV)
 */
export interface Candle {
  time: number
  open: number
  high: number
  low: number
  close: number
  volume: number
}

/**
 * Конфигурация анализатора
 * Соответствует всем input параметрам из PineScript (строки 76-134)
 */
export interface Config {
  // Режим и стиль (строки 76-77)
  mode: 'historical' | 'present'
  style: 'colored' | 'monochrome'

  // Internal структуры (строки 80-86)
  showInternals: boolean
  showInternalBull: 'all' | 'BOS' | 'CHoCH'
  internalBullColor: string
  showInternalBear: 'all' | 'BOS' | 'CHoCH'
  internalBearColor: string
  internalFilterConfluence: boolean
  internalStructureSize: 'tiny' | 'small' | 'normal'

  // Swing структуры (строки 88-96)
  showStructure: boolean
  showSwingBull: 'all' | 'BOS' | 'CHoCH'
  swingBullColor: string
  showSwingBear: 'all' | 'BOS' | 'CHoCH'
  swingBearColor: string
  swingStructureSize: 'tiny' | 'small' | 'normal'
  showSwings: boolean
  swingsLength: number
  showHighLowSwings: boolean

  // Order Blocks (строки 98-107)
  showInternalOrderBlocks: boolean
  internalOrderBlocksSize: number
  showSwingOrderBlocks: boolean
  swingOrderBlocksSize: number
  orderBlockFilter: 'atr' | 'range'
  orderBlockMitigation: 'close' | 'highlow'
  internalBullishOrderBlockColor: string
  internalBearishOrderBlockColor: string
  swingBullishOrderBlockColor: string
  swingBearishOrderBlockColor: string

  // Equal Highs/Lows (строки 109-112)
  showEqualHighsLows: boolean
  equalHighsLowsLength: number
  equalHighsLowsThreshold: number
  equalHighsLowsSize: 'tiny' | 'small' | 'normal'

  // Fair Value Gaps (строки 114-119)
  showFairValueGaps: boolean
  fairValueGapsAutoThreshold: boolean
  fairValueGapsTimeframe: string
  fairValueGapsBullColor: string
  fairValueGapsBearColor: string
  fairValueGapsExtend: number

  // MTF Levels (строки 121-129)
  showDailyLevels: boolean
  dailyLevelsStyle: 'solid' | 'dashed' | 'dotted'
  dailyLevelsColor: string
  showWeeklyLevels: boolean
  weeklyLevelsStyle: 'solid' | 'dashed' | 'dotted'
  weeklyLevelsColor: string
  showMonthlyLevels: boolean
  monthlyLevelsStyle: 'solid' | 'dashed' | 'dotted'
  monthlyLevelsColor: string

  // Premium/Discount зоны (строки 131-134)
  showPremiumDiscountZones: boolean
  premiumZoneColor: string
  equilibriumZoneColor: string
  discountZoneColor: string

  // Color candles (строка 78)
  showTrendCandles: boolean

  // Для CLI (дополнительно)
  symbol: string
  interval: string
  limit: number
  output: 'json' | 'pretty' | 'summary'
}

/**
 * Дефолтные значения конфигурации
 * Соответствуют описанным в плане значениям
 */
export const DEFAULT_CONFIG: Config = {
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
}
