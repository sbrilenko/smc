export type ShutdownReason = NodeJS.Signals | 'unhandledRejection' | 'uncaughtException';
export declare function startHeartbeat(label: string, infoProvider?: () => string, intervalMs?: number): NodeJS.Timeout;
export declare function registerProcessHandlers(label: string, cleanup?: (reason: ShutdownReason) => Promise<void> | void): void;
//# sourceMappingURL=runtime.d.ts.map