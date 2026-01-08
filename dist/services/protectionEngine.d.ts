export type PositionSide = 'LONG' | 'SHORT';
export interface StrategyConfig {
    takeProfitPercent: number;
    stopLossPercent: number;
    breakEven?: {
        enabled: boolean;
        profitPercent: number;
        plusPercent?: number;
        plusAbsolute?: number;
    };
}
export interface StrategyRuntime {
    peakPrice?: number;
    troughPrice?: number;
    breakEvenActivated?: boolean;
    virtualFill?: boolean;
    trailStop?: number;
}
export interface StrategySnapshot {
    config: StrategyConfig;
    runtime: StrategyRuntime;
}
export interface EvaluateInput {
    side: PositionSide;
    entryPrice: number;
    currentPrice: number;
    snapshot: StrategySnapshot;
}
export type EvaluateResult = {
    action: 'none';
    takeProfit: number;
    stopLoss: number;
    snapshot: StrategySnapshot;
} | {
    action: 'close';
    reason: 'TAKE_PROFIT' | 'STOP_LOSS';
    takeProfit: number;
    stopLoss: number;
    snapshot: StrategySnapshot;
};
export declare const StrategyEngine: {
    evaluate(input: EvaluateInput): EvaluateResult;
    computeTakeProfit(entryPrice: number, config: StrategyConfig, side: PositionSide): number;
    computeStopLoss(entryPrice: number, config: StrategyConfig, side: PositionSide): number;
};
//# sourceMappingURL=protectionEngine.d.ts.map