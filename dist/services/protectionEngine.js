const TRAIL_LOCK_RATIO = Number(process.env.DEFENSIVE_TRAIL_RATIO || '0.5');
const TRAIL_MIN_GAP_PERCENT = Number(process.env.DEFENSIVE_TRAIL_GAP || '0.001');
export const StrategyEngine = {
    evaluate(input) {
        const runtime = { ...input.snapshot.runtime };
        if (input.side === 'LONG') {
            runtime.peakPrice = Math.max(runtime.peakPrice ?? input.entryPrice, input.currentPrice);
        }
        else {
            runtime.troughPrice = Math.min(runtime.troughPrice ?? input.entryPrice, input.currentPrice);
        }
        const takeProfit = this.computeTakeProfit(input.entryPrice, input.snapshot.config, input.side);
        let stopLoss = this.computeStopLoss(input.entryPrice, input.snapshot.config, input.side);
        const breakEven = input.snapshot.config.breakEven;
        let breakEvenFloor;
        if (breakEven?.enabled) {
            if (!runtime.breakEvenActivated) {
                const triggerReached = input.side === 'LONG'
                    ? input.currentPrice >= input.entryPrice * (1 + breakEven.profitPercent)
                    : input.currentPrice <= input.entryPrice * (1 - breakEven.profitPercent);
                if (triggerReached) {
                    runtime.breakEvenActivated = true;
                }
            }
            if (runtime.breakEvenActivated) {
                if (breakEven.plusAbsolute !== undefined) {
                    breakEvenFloor =
                        input.side === 'LONG'
                            ? input.entryPrice + breakEven.plusAbsolute
                            : input.entryPrice - breakEven.plusAbsolute;
                }
                else {
                    const plus = Math.max(0, breakEven.plusPercent || 0);
                    const multiplier = input.side === 'LONG' ? 1 + plus : 1 - plus;
                    breakEvenFloor = input.entryPrice * multiplier;
                }
                if (breakEvenFloor !== undefined) {
                    stopLoss =
                        input.side === 'LONG'
                            ? Math.max(stopLoss, breakEvenFloor)
                            : Math.min(stopLoss, breakEvenFloor);
                }
                const trailRatio = Math.max(0, TRAIL_LOCK_RATIO);
                if (trailRatio > 0) {
                    const profitDelta = (input.currentPrice - input.entryPrice) * (input.side === 'LONG' ? 1 : -1);
                    if (profitDelta > 0) {
                        const locked = profitDelta * trailRatio;
                        const candidate = input.side === 'LONG'
                            ? input.entryPrice + locked
                            : input.entryPrice - locked;
                        const minGap = Math.max(0, input.entryPrice * Math.max(TRAIL_MIN_GAP_PERCENT, 0));
                        if (input.side === 'LONG') {
                            const ceiling = input.currentPrice - minGap;
                            const adjusted = Math.min(candidate, ceiling);
                            if (Number.isFinite(adjusted)) {
                                const floor = breakEvenFloor ?? stopLoss;
                                stopLoss = Math.max(floor ?? stopLoss, adjusted);
                            }
                        }
                        else {
                            const floorCandidate = input.currentPrice + minGap;
                            const adjusted = Math.max(candidate, floorCandidate);
                            if (Number.isFinite(adjusted)) {
                                const ceilingFloor = breakEvenFloor ?? stopLoss;
                                stopLoss = Math.min(ceilingFloor ?? stopLoss, adjusted);
                            }
                        }
                    }
                }
            }
        }
        if (runtime.trailStop !== undefined) {
            if (input.side === 'LONG') {
                stopLoss = Math.max(stopLoss, runtime.trailStop);
            }
            else {
                stopLoss = Math.min(stopLoss, runtime.trailStop);
            }
        }
        runtime.trailStop = stopLoss;
        if (input.side === 'LONG') {
            if (input.currentPrice >= takeProfit) {
                return {
                    action: 'close',
                    reason: 'TAKE_PROFIT',
                    takeProfit,
                    stopLoss,
                    snapshot: { ...input.snapshot, runtime }
                };
            }
            if (input.currentPrice <= stopLoss) {
                return {
                    action: 'close',
                    reason: 'STOP_LOSS',
                    takeProfit,
                    stopLoss,
                    snapshot: { ...input.snapshot, runtime }
                };
            }
        }
        else {
            if (input.currentPrice <= takeProfit) {
                return {
                    action: 'close',
                    reason: 'TAKE_PROFIT',
                    takeProfit,
                    stopLoss,
                    snapshot: { ...input.snapshot, runtime }
                };
            }
            if (input.currentPrice >= stopLoss) {
                return {
                    action: 'close',
                    reason: 'STOP_LOSS',
                    takeProfit,
                    stopLoss,
                    snapshot: { ...input.snapshot, runtime }
                };
            }
        }
        return {
            action: 'none',
            takeProfit,
            stopLoss,
            snapshot: { ...input.snapshot, runtime }
        };
    },
    computeTakeProfit(entryPrice, config, side) {
        if (config.takeProfitPercent <= 0)
            return side === 'LONG' ? Number.POSITIVE_INFINITY : Number.NEGATIVE_INFINITY;
        const multiplier = side === 'LONG' ? 1 + config.takeProfitPercent : 1 - config.takeProfitPercent;
        return entryPrice * multiplier;
    },
    computeStopLoss(entryPrice, config, side) {
        if (config.stopLossPercent <= 0)
            return entryPrice;
        const multiplier = side === 'LONG' ? 1 - config.stopLossPercent : 1 + config.stopLossPercent;
        return entryPrice * multiplier;
    }
};
//# sourceMappingURL=protectionEngine.js.map