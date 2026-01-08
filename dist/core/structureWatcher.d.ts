import { AnalysisResult } from '../types/structures.js';
type Trend = 'bullish' | 'bearish';
type StructureKind = 'swing' | 'internal';
type LevelKind = 'high' | 'low';
type EventOrigin = 'tick' | 'analysis';
export interface LevelSnapshot {
    high: number;
    highTime: number;
    low: number;
    lowTime: number;
    trend: Trend;
}
export interface StructureSnapshot {
    swing: LevelSnapshot;
    internal: LevelSnapshot;
}
export interface BreakEvent {
    structure: StructureKind;
    level: LevelKind;
    signal: 'BOS' | 'CHoCH';
    price: number;
    formedTime: number;
    trendAfter?: Trend;
    origin: EventOrigin;
}
export declare class StructureWatcher {
    private swing;
    private internal;
    private initialized;
    private pendingPoints;
    private seenStructurePoints;
    applyAnalysisResult(result: AnalysisResult): BreakEvent[];
    detectTickBreaks(prevPrice: number, currentPrice: number): BreakEvent[];
    getSnapshot(): StructureSnapshot;
    private snapshot;
    private assignLevel;
    private collectPoints;
    private flushConfirmedEvents;
    private checkSide;
    private getTrendAfter;
}
export {};
//# sourceMappingURL=structureWatcher.d.ts.map