type OrderSide = 'BUY' | 'SELL';
export interface BinanceGatewayOptions {
    apiKey?: string;
    apiSecret?: string;
    tradingMode: 'spot' | 'futures';
    leverage?: number;
}
export interface BinanceOrderFill {
    price: string;
    qty: string;
    commission: string;
    commissionAsset: string;
}
export interface BinanceOrderResponse {
    orderId: string;
    symbol: string;
    status: string;
    executedQty: string;
    cummulativeQuoteQty: string;
    price: string;
    clientOrderId?: string;
    transactTime?: number;
    fills?: BinanceOrderFill[];
}
interface BinanceExchangeInfoSymbol {
    symbol: string;
    status: string;
    baseAsset: string;
    quoteAsset: string;
    filters: Array<Record<string, any> & {
        filterType: string;
    }>;
}
interface BinanceExchangeInfoResponse {
    symbols: BinanceExchangeInfoSymbol[];
}
export interface BinanceOrderQueryResponse {
    symbol: string;
    orderId: number;
    status: string;
    price: string;
    origQty: string;
    executedQty: string;
    cummulativeQuoteQty: string;
    side: OrderSide;
    type: string;
    updateTime: number;
}
export interface BinanceFuturesPosition {
    symbol: string;
    positionAmt: string;
    entryPrice: string;
    markPrice: string;
    unRealizedProfit: string;
    isolatedMargin: string;
    leverage: string;
}
export declare class BinanceGateway {
    private readonly client;
    private readonly apiKey?;
    private readonly apiSecret?;
    private readonly baseUrl;
    private readonly tradingMode;
    private readonly virtualBalance;
    private readonly leverage?;
    private appliedLeverage;
    private marginMode;
    private exchangeInfoCache;
    private static readonly MAX_PRECISION;
    constructor(options: BinanceGatewayOptions);
    get liveTrading(): boolean;
    private sign;
    private signedRequest;
    getSymbolPrice(symbol: string): Promise<number>;
    getAssetBalance(asset: string): Promise<number>;
    getAssetBalanceDetail(asset: string): Promise<{
        free: number;
        locked: number;
        total: number;
    }>;
    placeMarketOrder(symbol: string, side: OrderSide, quantity: number, precision?: number, clientOrderId?: string): Promise<BinanceOrderResponse>;
    closeMarketOrder(symbol: string, side: OrderSide, quantity: number, precision?: number): Promise<BinanceOrderResponse>;
    private formatQuantity;
    ensureFuturesLeverage(symbol: string, leverage: number): Promise<void>;
    ensureFuturesMarginType(symbol: string, marginType?: 'ISOLATED' | 'CROSSED'): Promise<void>;
    getExchangeInfo(symbol: string): Promise<BinanceExchangeInfoResponse | null>;
    getOrder(symbol: string, orderId: string | number, options?: {
        isClientOrderId?: boolean;
    }): Promise<BinanceOrderQueryResponse>;
    listFuturesPositions(): Promise<BinanceFuturesPosition[]>;
    listSpotBalances(): Promise<Array<{
        asset: string;
        free: string;
    }>>;
}
export {};
//# sourceMappingURL=binanceGateway.d.ts.map