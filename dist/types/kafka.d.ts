export interface CandleSnapshotMessage {
    symbol: string;
    interval: string;
    limit: number;
    timestamp: number;
    candles: Array<{
        time: number;
        open: number;
        high: number;
        low: number;
        close: number;
        volume: number;
    }>;
}
export interface ConfirmedStructureMessage {
    id: string;
    symbol: string;
    interval: string;
    structure: 'swing' | 'internal';
    level: 'high' | 'low';
    signal: 'BOS' | 'CHoCH';
    price: number;
    formedTime: number;
    detectedAt: number;
}
export interface RecheckTaskMessage extends ConfirmedStructureMessage {
    originPrice: number;
    currentSpot: number;
}
export interface OrderDecisionMessage {
    taskId: string;
    symbol: string;
    interval: string;
    direction: 'buy' | 'sell' | 'none';
    eventPrice: number;
    recheckPrice: number;
    signal: 'BOS' | 'CHoCH';
    level: 'high' | 'low';
    decidedAt: number;
}
export interface ProtectionActionMessage {
    userId: string;
    positionId: string;
    symbol: string;
    action: 'OPEN' | 'CLOSE' | 'ADJUST';
    side: 'LONG' | 'SHORT';
    reason?: string;
    payload?: Record<string, any>;
    timestamp: number;
}
//# sourceMappingURL=kafka.d.ts.map