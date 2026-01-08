import { BinanceOrderResponse, BinanceOrderQueryResponse, BinanceFuturesPosition } from '../integrations/binanceGateway.js';
type OrderSide = 'buy' | 'sell';
interface OrderResult {
    response: BinanceOrderResponse;
    isVirtual: boolean;
    error: string | null;
}
export declare class OrderService {
    private profile;
    private gateway;
    private amountDescriptor;
    private lastQuoteBalance;
    private lastQuoteDetail;
    private static readonly MIN_NOTIONAL;
    private static readonly FEE_BUFFER;
    private leverage?;
    private symbolFilterCache;
    static create(userId: string): OrderService;
    static createWithMode(userId: string, tradingMode: 'spot' | 'futures'): OrderService;
    private constructor();
    submitMarketOrder(symbol: string, side: OrderSide): Promise<OrderResult>;
    closePosition(symbol: string, quantity: number, side?: OrderSide): Promise<BinanceOrderResponse>;
    get profileSummary(): {
        id: string;
        trading: "spot" | "futures";
        amountPerOrder: string;
        sl: string;
        tp: string;
        defensiveStrategy: boolean;
    };
    private determineQuantity;
    private adjustQuantity;
    private getSymbolFilters;
    private getQuantityPrecision;
    getQuoteBalance(symbol: string): Promise<{
        asset: string;
        quote: number;
    }>;
    getQuoteBalanceDetail(symbol: string): Promise<{
        asset: string;
        free: number;
        locked: number;
        total: number;
    }>;
    getBaseAssetBalance(symbol: string): Promise<number>;
    listSpotBalances(): Promise<{
        asset: string;
        free: string;
    }[]>;
    fetchOrder(symbol: string, orderId: string | number): Promise<BinanceOrderQueryResponse | null>;
    listOpenFuturesPositions(): Promise<BinanceFuturesPosition[]>;
    private logSizing;
    private logFilterAdjustment;
    private computeNetExecutedQty;
    netQuantityFromOrder(order: BinanceOrderResponse, symbol: string): number;
    isLiveTrading(): boolean;
    private executeOrderWithFallback;
    private tryFetchOrderByClientId;
    private createVirtualOrder;
    private safeGetPrice;
    ensureOrderExecution(symbol: string, order: BinanceOrderResponse): Promise<BinanceOrderResponse>;
}
export {};
//# sourceMappingURL=orderService.d.ts.map