export type PositionSide = 'LONG' | 'SHORT'

export interface StrategyConfig {
  takeProfitPercent: number // expressed as decimal (0.03 = 3%)
  stopLossPercent: number // decimal
  breakEven?: {
    enabled: boolean
    /** Шаг безубытка как decimal (0.006 = 0.6%) - используется если steps не задан */
    stepPercent: number
    /** Явные пороги: [0.003, 0.006, 0.01, 0.012, 0.015] = 0.3%, 0.6%, 1%, 1.2%, 1.5% */
    steps?: number[]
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
  lastExitSyncAttempt?: number
  lastExitOrderCheck?: number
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
      const customSteps = breakEven.steps

      if (stepPercent > 0 || (customSteps && customSteps.length > 0)) {
        // Рассчитываем текущую прибыль в процентах
        const referencePrice =
          input.side === 'LONG'
            ? runtime.peakPrice ?? input.currentPrice
            : runtime.troughPrice ?? input.currentPrice
        const profitPercent =
          input.side === 'LONG'
            ? (referencePrice - input.entryPrice) / input.entryPrice
            : (input.entryPrice - referencePrice) / input.entryPrice

        // Если заданы явные пороги - используем их, иначе формула
        const getThreshold = (step: number): number => {
          if (customSteps && customSteps.length > 0) {
            // Явные пороги: [0.003, 0.006, 0.01, 0.012, 0.015, ...]
            if (step <= customSteps.length) {
              return customSteps[step - 1]
            }
            // За пределами массива: последний + шаг 0.3%
            const lastStep = customSteps[customSteps.length - 1]
            return lastStep + (step - customSteps.length) * 0.003
          }
          // Формула: 0.6%, 1%, 1.2%, 1.5%, 1.8%...
          if (step === 1) return stepPercent
          if (step === 2) return stepPercent + stepPercent * (2 / 3)
          if (step === 3) return stepPercent * 2
          return stepPercent * 2 + (step - 3) * (stepPercent / 2)
        }

        // Находим максимальный достигнутый шаг
        let achievedStep = 0
        for (let s = 1; s <= 100; s++) {
          if (profitPercent >= getThreshold(s)) {
            achievedStep = s
          } else {
            break
          }
        }

        const currentStep = runtime.breakEvenStep ?? 0

        // Обновляем шаг только если достигли нового уровня
        if (achievedStep > currentStep) {
          runtime.breakEvenStep = achievedStep
        }

        const activeStep = runtime.breakEvenStep ?? 0

        // Если достигнут хотя бы первый шаг - рассчитываем стоп
        if (activeStep >= 1) {
          // Стоп равен достигнутому уровню + plus
          // Шаг 1 (профит ≥ 0.6%) → стоп на 0.6% + plus
          // Шаг 2 (профит ≥ 1.0%) → стоп на 1.0% + plus
          // Шаг 3 (профит ≥ 1.2%) → стоп на 1.2% + plus
          // Шаг 4 (профит ≥ 1.5%) → стоп на 1.5% + plus
          const stopLevel = getThreshold(activeStep)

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
