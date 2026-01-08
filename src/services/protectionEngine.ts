export type PositionSide = 'LONG' | 'SHORT'

export interface StrategyConfig {
  takeProfitPercent: number // expressed as decimal (0.03 = 3%)
  stopLossPercent: number // decimal
  breakEven?: {
    enabled: boolean
    /** Шаг безубытка как decimal (0.006 = 0.6%) */
    stepPercent: number
    /** Отступ в процентах от уровня */
    plusPercent?: number
    /** Отступ в абсолютном значении */
    plusAbsolute?: number
    /** @deprecated используйте stepPercent */
    profitPercent?: number
  }
}

export interface StrategyRuntime {
  peakPrice?: number
  troughPrice?: number
  /** Текущий достигнутый шаг безубытка (1, 2, 3...) */
  breakEvenStep?: number
  /** @deprecated используйте breakEvenStep */
  breakEvenActivated?: boolean
  virtualFill?: boolean
  trailStop?: number
}

export interface StrategySnapshot {
  config: StrategyConfig
  runtime: StrategyRuntime
}

export interface EvaluateInput {
  side: PositionSide
  entryPrice: number
  currentPrice: number
  snapshot: StrategySnapshot
}

export type EvaluateResult =
  | {
      action: 'none'
      takeProfit: number
      stopLoss: number
      snapshot: StrategySnapshot
    }
  | {
      action: 'close'
      reason: 'TAKE_PROFIT' | 'STOP_LOSS'
      takeProfit: number
      stopLoss: number
      snapshot: StrategySnapshot
    }

export const StrategyEngine = {
  evaluate(input: EvaluateInput): EvaluateResult {
    const runtime: StrategyRuntime = { ...input.snapshot.runtime }
    if (input.side === 'LONG') {
      runtime.peakPrice = Math.max(runtime.peakPrice ?? input.entryPrice, input.currentPrice)
    } else {
      runtime.troughPrice = Math.min(runtime.troughPrice ?? input.entryPrice, input.currentPrice)
    }

    const takeProfit = this.computeTakeProfit(input.entryPrice, input.snapshot.config, input.side)
    let stopLoss = this.computeStopLoss(input.entryPrice, input.snapshot.config, input.side)

    const breakEven = input.snapshot.config.breakEven
    const breakEvenEnabled = breakEven?.enabled ?? false

    if (breakEvenEnabled && breakEven) {
      // Поддержка старого формата (profitPercent) и нового (stepPercent)
      const stepPercent = breakEven.stepPercent ?? breakEven.profitPercent ?? 0.006

      if (stepPercent > 0) {
        // Рассчитываем текущую прибыль в процентах
        const profitPercent =
          input.side === 'LONG'
            ? (input.currentPrice - input.entryPrice) / input.entryPrice
            : (input.entryPrice - input.currentPrice) / input.entryPrice

        // Рассчитываем достигнутый шаг (1, 2, 3...)
        const achievedStep = Math.floor(profitPercent / stepPercent)
        const currentStep = runtime.breakEvenStep ?? 0

        // Обновляем шаг только если достигли нового уровня
        if (achievedStep > currentStep) {
          runtime.breakEvenStep = achievedStep
        }

        const activeStep = runtime.breakEvenStep ?? 0

        // Если достигнут хотя бы первый шаг - рассчитываем стоп
        if (activeStep >= 1) {
          // Стоп на предыдущий уровень + plus
          // Шаг 1 (+0.6%) → стоп на 0% + plus
          // Шаг 2 (+1.2%) → стоп на 0.6% + plus
          // Шаг 3 (+1.8%) → стоп на 1.2% + plus
          const stopLevel = (activeStep - 1) * stepPercent

          let breakEvenStop: number
          if (breakEven.plusAbsolute !== undefined) {
            breakEvenStop =
              input.side === 'LONG'
                ? input.entryPrice * (1 + stopLevel) + breakEven.plusAbsolute
                : input.entryPrice * (1 - stopLevel) - breakEven.plusAbsolute
          } else {
            const plus = Math.max(0, breakEven.plusPercent ?? 0)
            breakEvenStop =
              input.side === 'LONG'
                ? input.entryPrice * (1 + stopLevel + plus)
                : input.entryPrice * (1 - stopLevel - plus)
          }

          // Стоп только подтягивается вверх (LONG) или вниз (SHORT), никогда не откатывается
          if (input.side === 'LONG') {
            stopLoss = Math.max(stopLoss, breakEvenStop)
          } else {
            stopLoss = Math.min(stopLoss, breakEvenStop)
          }
        }
      }
    }

    // Сохраняем trailStop чтобы стоп не откатывался
    if (runtime.trailStop !== undefined) {
      if (input.side === 'LONG') {
        stopLoss = Math.max(stopLoss, runtime.trailStop)
      } else {
        stopLoss = Math.min(stopLoss, runtime.trailStop)
      }
    }
    runtime.trailStop = stopLoss

    // Проверка закрытия по TP (только если безубыток выключен)
    if (!breakEvenEnabled) {
      if (input.side === 'LONG') {
        if (input.currentPrice >= takeProfit) {
          return {
            action: 'close',
            reason: 'TAKE_PROFIT',
            takeProfit,
            stopLoss,
            snapshot: { ...input.snapshot, runtime }
          }
        }
      } else {
        if (input.currentPrice <= takeProfit) {
          return {
            action: 'close',
            reason: 'TAKE_PROFIT',
            takeProfit,
            stopLoss,
            snapshot: { ...input.snapshot, runtime }
          }
        }
      }
    }

    // Проверка закрытия по SL (всегда)
    if (input.side === 'LONG') {
      if (input.currentPrice <= stopLoss) {
        return {
          action: 'close',
          reason: 'STOP_LOSS',
          takeProfit,
          stopLoss,
          snapshot: { ...input.snapshot, runtime }
        }
      }
    } else {
      if (input.currentPrice >= stopLoss) {
        return {
          action: 'close',
          reason: 'STOP_LOSS',
          takeProfit,
          stopLoss,
          snapshot: { ...input.snapshot, runtime }
        }
      }
    }

    return {
      action: 'none',
      takeProfit,
      stopLoss,
      snapshot: { ...input.snapshot, runtime }
    }
  },

  computeTakeProfit(entryPrice: number, config: StrategyConfig, side: PositionSide) {
    if (config.takeProfitPercent <= 0) return side === 'LONG' ? Number.POSITIVE_INFINITY : Number.NEGATIVE_INFINITY
    const multiplier =
      side === 'LONG' ? 1 + config.takeProfitPercent : 1 - config.takeProfitPercent
    return entryPrice * multiplier
  },

  computeStopLoss(entryPrice: number, config: StrategyConfig, side: PositionSide) {
    if (config.stopLossPercent <= 0) return entryPrice
    const multiplier = side === 'LONG' ? 1 - config.stopLossPercent : 1 + config.stopLossPercent
    return entryPrice * multiplier
  }
}
