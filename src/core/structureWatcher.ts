import { AnalysisResult, StructurePoint } from '../types/structures.js'

type Trend = 'bullish' | 'bearish'
type StructureKind = 'swing' | 'internal'
type LevelKind = 'high' | 'low'
type EventOrigin = 'tick' | 'analysis'

interface LevelState {
  high: number
  highTime: number
  low: number
  lowTime: number
  trend: Trend
  highId: string
  lowId: string
  highAlerted: boolean
  lowAlerted: boolean
}

interface PointEntry {
  id: string
  structure: StructureKind
  level: LevelKind
  signal: 'BOS' | 'CHoCH'
  price: number
  formedTime: number
}

export interface LevelSnapshot {
  high: number
  highTime: number
  low: number
  lowTime: number
  trend: Trend
}

export interface StructureSnapshot {
  swing: LevelSnapshot
  internal: LevelSnapshot
}

export interface BreakEvent {
  structure: StructureKind
  level: LevelKind
  signal: 'BOS' | 'CHoCH'
  price: number
  formedTime: number
  trendAfter?: Trend
  origin: EventOrigin
}

export class StructureWatcher {
  private swing: LevelState = {
    high: 0,
    highTime: 0,
    low: 0,
    lowTime: 0,
    trend: 'bullish',
    highId: '',
    lowId: '',
    highAlerted: false,
    lowAlerted: false
  }

  private internal: LevelState = {
    high: 0,
    highTime: 0,
    low: 0,
    lowTime: 0,
    trend: 'bullish',
    highId: '',
    lowId: '',
    highAlerted: false,
    lowAlerted: false
  }

  private initialized = false
  private pendingPoints: PointEntry[] = []
  private seenStructurePoints = new Set<string>()

  applyAnalysisResult(result: AnalysisResult): BreakEvent[] {
    const swingLevels = result.strongWeakLevels
    const swingHigh = swingLevels
      ? swingLevels.strongHigh || swingLevels.weakHigh || 0
      : 0
    const swingHighTime = swingLevels
      ? swingLevels.strongHighTime || swingLevels.weakHighTime || 0
      : 0
    const swingLow = swingLevels
      ? swingLevels.strongLow || swingLevels.weakLow || 0
      : 0
    const swingLowTime = swingLevels
      ? swingLevels.strongLowTime || swingLevels.weakLowTime || 0
      : 0

    this.assignLevel(this.swing, 'high', swingHigh, swingHighTime)
    this.assignLevel(this.swing, 'low', swingLow, swingLowTime)
    this.swing.trend = result.currentTrend.swing

    const internalLevels = result.internalLevels
    const internalHigh = internalLevels ? internalLevels.high : 0
    const internalHighTime = internalLevels ? internalLevels.highTime : 0
    const internalLow = internalLevels ? internalLevels.low : 0
    const internalLowTime = internalLevels ? internalLevels.lowTime : 0

    this.assignLevel(this.internal, 'high', internalHigh, internalHighTime)
    this.assignLevel(this.internal, 'low', internalLow, internalLowTime)
    this.internal.trend = result.currentTrend.internal

    this.collectPoints(result.structures?.swing, 'swing')
    this.collectPoints(result.structures?.internal, 'internal')

    const confirmed = this.flushConfirmedEvents(this.initialized)
    this.initialized = true
    return confirmed
  }

  detectTickBreaks(prevPrice: number, currentPrice: number): BreakEvent[] {
    if (prevPrice <= 0) return []
    const events: BreakEvent[] = []
    events.push(...this.checkSide('swing', this.swing, prevPrice, currentPrice))
    events.push(...this.checkSide('internal', this.internal, prevPrice, currentPrice))
    return events
  }

  getSnapshot(): StructureSnapshot {
    return {
      swing: this.snapshot(this.swing),
      internal: this.snapshot(this.internal)
    }
  }

  private snapshot(state: LevelState): LevelSnapshot {
    return {
      high: state.high,
      highTime: state.highTime,
      low: state.low,
      lowTime: state.lowTime,
      trend: state.trend
    }
  }

  private assignLevel(state: LevelState, level: 'high' | 'low', value: number, time: number) {
    const id = value > 0 ? `${value}-${time}` : ''
    if (level === 'high') {
      if (state.highId !== id) {
        state.highId = id
        state.highAlerted = false
      }
      state.high = value
      state.highTime = time
    } else {
      if (state.lowId !== id) {
        state.lowId = id
        state.lowAlerted = false
      }
      state.low = value
      state.lowTime = time
    }
  }

  private collectPoints(
    structures: AnalysisResult['structures']['swing'] | AnalysisResult['structures']['internal'] | undefined,
    structure: StructureKind
  ) {
    if (!structures) return
    const add = (points: StructurePoint[] | undefined, level: LevelKind) => {
      if (!points) return
      for (const point of points) {
        const id = `${structure}-${level}-${point.type}-${point.time}-${point.price}`
        if (this.seenStructurePoints.has(id)) continue
        this.seenStructurePoints.add(id)
        this.pendingPoints.push({
          id,
          structure,
          level,
          signal: point.type,
          price: point.price,
          formedTime: point.time
        })
      }
    }

    add(structures.bullishBOS, 'high')
    add(structures.bullishCHoCH, 'high')
    add(structures.bearishBOS, 'low')
    add(structures.bearishCHoCH, 'low')
  }

  private flushConfirmedEvents(emit: boolean): BreakEvent[] {
    if (!emit) {
      this.pendingPoints = []
      return []
    }
    if (this.pendingPoints.length === 0) return []
    const events: BreakEvent[] = []
    for (const entry of this.pendingPoints) {
      const event: BreakEvent = {
        structure: entry.structure,
        level: entry.level,
        signal: entry.signal,
        price: entry.price,
        formedTime: entry.formedTime,
        origin: 'analysis'
      }
      const trendAfter = this.getTrendAfter(entry.level, entry.signal)
      if (trendAfter) event.trendAfter = trendAfter
      events.push(event)
    }
    this.pendingPoints = []
    return events
  }

  private checkSide(
    structure: StructureKind,
    state: LevelState,
    prevPrice: number,
    currentPrice: number
  ): BreakEvent[] {
    const events: BreakEvent[] = []

    if (
      state.high > 0 &&
      prevPrice > 0 &&
      !state.highAlerted &&
      prevPrice <= state.high &&
      currentPrice > state.high
    ) {
      const signal = state.trend === 'bearish' ? 'CHoCH' : 'BOS'
      const event: BreakEvent = {
        structure,
        level: 'high',
        signal,
        price: state.high,
        formedTime: state.highTime,
        origin: 'tick'
      }
      if (signal === 'CHoCH') {
        state.trend = 'bullish'
        event.trendAfter = 'bullish'
      }
      events.push(event)
      state.highAlerted = true
    }

    if (
      state.low > 0 &&
      prevPrice > 0 &&
      !state.lowAlerted &&
      prevPrice >= state.low &&
      currentPrice < state.low
    ) {
      const signal = state.trend === 'bullish' ? 'CHoCH' : 'BOS'
      const event: BreakEvent = {
        structure,
        level: 'low',
        signal,
        price: state.low,
        formedTime: state.lowTime,
        origin: 'tick'
      }
      if (signal === 'CHoCH') {
        state.trend = 'bearish'
        event.trendAfter = 'bearish'
      }
      events.push(event)
      state.lowAlerted = true
    }

    return events
  }

  private getTrendAfter(level: LevelKind, type: 'BOS' | 'CHoCH'): Trend | undefined {
    if (type !== 'CHoCH') return undefined
    return level === 'high' ? 'bullish' : 'bearish'
  }
}
