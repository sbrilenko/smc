export interface BinanceStreamOptions {
    symbols: string[];
    interval: string;
    onKline: (symbol: string, payload: any) => void;
    reconnectDelayMs?: number;
}
export declare class BinanceKlineStream {
    private options;
    private ws;
    private reconnectTimeout;
    private closedManually;
    constructor(options: BinanceStreamOptions);
    private buildUrl;
    private connect;
    close(): void;
}
//# sourceMappingURL=binanceStream.d.ts.map