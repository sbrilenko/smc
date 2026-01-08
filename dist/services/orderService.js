import { BinanceGateway } from '../integrations/binanceGateway.js';
import { loadMultiUserConfig } from '../config/multiUser.js';
const userProfiles = (() => {
    const config = loadMultiUserConfig();
    const map = new Map();
    config.users.forEach(user => map.set(user.id, user));
    return map;
})();
const wait = (ms) => new Promise(resolve => setTimeout(resolve, ms));
export class OrderService {
    static create(userId) {
        const profile = userProfiles.get(userId);
        if (!profile)
            throw new Error(`Unknown userId: ${userId}`);
        return new OrderService(profile);
    }
    static createWithMode(userId, tradingMode) {
        const profile = userProfiles.get(userId);
        if (!profile)
            throw new Error(`Unknown userId: ${userId}`);
        if (profile.trading === tradingMode) {
            return new OrderService(profile);
        }
        return new OrderService({ ...profile, trading: tradingMode });
    }
    constructor(profile) {
        this.profile = profile;
        this.lastQuoteBalance = null;
        this.lastQuoteDetail = null;
        this.symbolFilterCache = new Map();
        this.leverage = profile.leverage ? Number(profile.leverage) : undefined;
        this.gateway = new BinanceGateway({
            apiKey: profile.binanceKey,
            apiSecret: profile.binanceSecret,
            tradingMode: profile.trading,
            leverage: this.leverage
        });
        this.amountDescriptor = parseAmountDescriptor(profile.amountPerOrder);
    }
    async submitMarketOrder(symbol, side) {
        const { baseAsset, quoteAsset } = resolveSymbol(symbol);
        const price = await this.gateway.getSymbolPrice(symbol);
        const quantity = await this.determineQuantity({ side, price, baseAsset, quoteAsset, symbol });
        const precision = await this.getQuantityPrecision(symbol);
        if (this.profile.trading === 'futures') {
            await this.gateway.ensureFuturesMarginType(symbol, 'ISOLATED');
            if (this.leverage) {
                await this.gateway.ensureFuturesLeverage(symbol, this.leverage);
            }
        }
        const clientOrderId = `${this.profile.id}-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
        const orderResult = await this.executeOrderWithFallback(symbol, side, quantity, price, precision, clientOrderId);
        console.log(`[OrderService] (${this.profile.id}) ${side.toUpperCase()} ${symbol} qty=${quantity.toFixed(6)} status=${orderResult.response.status} orderId=${orderResult.response.orderId}`);
        return orderResult;
    }
    async closePosition(symbol, quantity, side = 'sell') {
        let effectiveQty = quantity;
        if (this.gateway.liveTrading && this.profile.trading === 'spot' && side === 'sell') {
            const { baseAsset } = resolveSymbol(symbol);
            const available = await this.gateway.getAssetBalance(baseAsset);
            const safetyQty = available > 0 ? available * (1 - OrderService.FEE_BUFFER) : available;
            const targetQty = Math.min(quantity, safetyQty);
            if (available < quantity) {
                console.warn(`[OrderService] (${this.profile.id}) requested close qty ${quantity} but only ${available} ${baseAsset} available. Clamping to available balance.`);
            }
            effectiveQty = Math.max(targetQty, 0);
            if (effectiveQty <= 0) {
                throw new Error(`Insufficient ${baseAsset} balance to close ${symbol}`);
            }
        }
        if (!this.gateway.liveTrading) {
            const fallbackPrice = await this.safeGetPrice(symbol);
            const virtualOrder = this.createVirtualOrder(symbol, effectiveQty, fallbackPrice);
            console.log(`[OrderService] (${this.profile.id}) CLOSE ${symbol} side=${side.toUpperCase()} qty=${effectiveQty.toFixed(6)} status=${virtualOrder.status} orderId=${virtualOrder.orderId}`);
            return virtualOrder;
        }
        if (this.profile.trading === 'futures') {
            await this.gateway.ensureFuturesMarginType(symbol, 'ISOLATED');
            if (this.leverage) {
                await this.gateway.ensureFuturesLeverage(symbol, this.leverage);
            }
        }
        try {
            const precision = await this.getQuantityPrecision(symbol);
            const response = await this.gateway.closeMarketOrder(symbol, side.toUpperCase(), effectiveQty, precision);
            console.log(`[OrderService] (${this.profile.id}) CLOSE ${symbol} side=${side.toUpperCase()} qty=${effectiveQty.toFixed(6)} status=${response.status} orderId=${response.orderId}`);
            return response;
        }
        catch (error) {
            const formatted = formatBinanceError(error);
            console.error(`[OrderService] (${this.profile.id}) close ${symbol} failed (${formatted}).`);
            throw new Error(formatted);
        }
    }
    get profileSummary() {
        return {
            id: this.profile.id,
            trading: this.profile.trading,
            amountPerOrder: this.profile.amountPerOrder,
            sl: this.profile.SL,
            tp: this.profile.TP,
            defensiveStrategy: this.profile.defensiveStrategy
        };
    }
    async determineQuantity(params) {
        const filters = await this.getSymbolFilters(params.symbol);
        const descriptor = this.amountDescriptor;
        const useQuoteSizing = params.side === 'buy' || this.profile.trading === 'futures';
        if (useQuoteSizing) {
            const detail = await this.gateway.getAssetBalanceDetail(params.quoteAsset);
            const balance = detail.free;
            this.lastQuoteBalance = { asset: params.quoteAsset, amount: balance };
            this.lastQuoteDetail = { ...detail, asset: params.quoteAsset };
            let notional = descriptor.type === 'percent' ? balance * descriptor.value : descriptor.value;
            notional = Math.min(balance, notional);
            const feeReserve = balance * OrderService.FEE_BUFFER;
            const balanceAfterFee = Math.max(balance - feeReserve, 0);
            notional = Math.min(notional, balanceAfterFee);
            const fallbackMin = this.profile.trading === 'futures' ? 0 : OrderService.MIN_NOTIONAL;
            const effectiveMinNotional = Math.max(filters?.minNotional || 0, fallbackMin);
            if (balance < effectiveMinNotional) {
                notional = balanceAfterFee;
            }
            else if (notional < effectiveMinNotional) {
                notional = Math.min(balanceAfterFee, effectiveMinNotional);
            }
            notional = Math.max(notional, 0);
            const raw = params.price > 0 ? notional / params.price : 0;
            this.logSizing(params.side.toUpperCase(), params.symbol, {
                balance,
                feeReserve,
                plannedNotional: notional,
                price: params.price,
                rawQty: raw
            });
            return this.adjustQuantity({
                symbol: `${params.baseAsset}${params.quoteAsset}`,
                quantity: raw,
                price: params.price,
                filters
            });
        }
        const baseBalance = await this.gateway.getAssetBalance(params.baseAsset);
        const qtyBase = descriptor.type === 'percent' ? baseBalance * descriptor.value : descriptor.value;
        this.logSizing(params.side.toUpperCase(), params.symbol, {
            balance: baseBalance,
            feeReserve: 0,
            plannedNotional: qtyBase * params.price,
            price: params.price,
            rawQty: qtyBase
        });
        return this.adjustQuantity({
            symbol: `${params.baseAsset}${params.quoteAsset}`,
            quantity: qtyBase,
            price: params.price,
            filters
        });
    }
    async adjustQuantity({ symbol, quantity, price, filters }) {
        const resolvedFilters = filters ?? (await this.getSymbolFilters(symbol));
        if (!resolvedFilters)
            return quantity;
        const { minQty, maxQty, stepSize, minNotional } = resolvedFilters;
        let adjusted = Math.min(Math.max(quantity, minQty), maxQty);
        if (stepSize > 0) {
            adjusted = Math.floor(adjusted / stepSize) * stepSize;
        }
        if (price > 0 && minNotional > 0 && adjusted * price < minNotional) {
            const requiredQty = minNotional / price;
            adjusted = Math.max(requiredQty, minQty);
            if (stepSize > 0) {
                adjusted = Math.ceil(adjusted / stepSize) * stepSize;
            }
            if (adjusted > maxQty) {
                adjusted = maxQty;
            }
        }
        if (adjusted <= 0) {
            adjusted = minQty;
        }
        this.logFilterAdjustment(symbol, quantity, adjusted, price, resolvedFilters);
        return adjusted;
    }
    async getSymbolFilters(symbol) {
        if (this.symbolFilterCache.has(symbol)) {
            return this.symbolFilterCache.get(symbol);
        }
        if (!this.gateway.liveTrading)
            return null;
        try {
            const info = await this.gateway.getExchangeInfo(symbol);
            const filters = parseFilters(info?.symbols?.[0]);
            if (filters) {
                this.symbolFilterCache.set(symbol, filters);
            }
            return filters;
        }
        catch (error) {
            console.warn(`Failed to load symbol filters for ${symbol}: ${error}`);
            return null;
        }
    }
    async getQuantityPrecision(symbol) {
        const filters = await this.getSymbolFilters(symbol);
        if (!filters)
            return 8;
        const fromStep = countStepDecimals(filters.stepSize);
        const fromFilter = Number.isFinite(filters.quantityPrecision ?? NaN)
            ? Number(filters.quantityPrecision)
            : undefined;
        const precision = fromFilter !== undefined ? Math.min(fromFilter, fromStep) : fromStep;
        return Math.min(Math.max(precision, 0), 8);
    }
    async getQuoteBalance(symbol) {
        const detail = await this.getQuoteBalanceDetail(symbol);
        return { asset: detail.asset, quote: detail.free };
    }
    async getQuoteBalanceDetail(symbol) {
        const { quoteAsset } = resolveSymbol(symbol);
        const detail = await this.gateway.getAssetBalanceDetail(quoteAsset);
        const normalized = {
            asset: quoteAsset,
            free: detail.free,
            locked: detail.locked ?? 0,
            total: detail.total ?? detail.free
        };
        this.lastQuoteBalance = { asset: quoteAsset, amount: normalized.free };
        this.lastQuoteDetail = { ...normalized };
        return normalized;
    }
    async getBaseAssetBalance(symbol) {
        const { baseAsset } = resolveSymbol(symbol);
        return this.gateway.getAssetBalance(baseAsset);
    }
    async listSpotBalances() {
        if (this.profile.trading !== 'spot')
            return [];
        return this.gateway.listSpotBalances();
    }
    async fetchOrder(symbol, orderId) {
        if (!this.gateway.liveTrading)
            return null;
        if (!orderId || String(orderId).startsWith('virtual'))
            return null;
        try {
            return await this.gateway.getOrder(symbol, orderId);
        }
        catch (error) {
            console.warn(`[OrderService] Failed to fetch order ${orderId} for ${symbol}: ${error.message}`);
            return null;
        }
    }
    async listOpenFuturesPositions() {
        if (this.profile.trading !== 'futures')
            return [];
        return this.gateway.listFuturesPositions();
    }
    logSizing(side, symbol, info) {
        const detail = this.lastQuoteDetail;
        console.log(`[OrderService] (${this.profile.id}) sizing ${side} ${symbol} | balance=${info.balance.toFixed(6)} feeReserve=${info.feeReserve.toFixed(6)} plannedNotional=${info.plannedNotional.toFixed(6)} price=${info.price.toFixed(6)} rawQty=${info.rawQty.toFixed(8)}${detail ? ` | quote free=${detail.free.toFixed(4)} locked=${detail.locked.toFixed(4)} total=${detail.total.toFixed(4)}` : ''}`);
    }
    logFilterAdjustment(symbol, requested, adjusted, price, filters) {
        console.log(`[OrderService] (${this.profile.id}) filters ${symbol} | requested=${requested.toFixed(8)} adjusted=${adjusted.toFixed(8)} minQty=${filters.minQty} maxQty=${filters.maxQty} stepSize=${filters.stepSize} minNotional=${filters.minNotional} price=${price}`);
    }
    computeNetExecutedQty(order, baseAsset) {
        const gross = Number(order.executedQty || 0);
        if (!order.fills || order.fills.length === 0) {
            return gross;
        }
        let net = gross;
        for (const fill of order.fills) {
            if (fill.commissionAsset === baseAsset) {
                net -= Number(fill.commission || 0);
            }
        }
        return Math.max(net, 0);
    }
    netQuantityFromOrder(order, symbol) {
        const { baseAsset } = resolveSymbol(symbol);
        return this.computeNetExecutedQty(order, baseAsset);
    }
    isLiveTrading() {
        return this.gateway.liveTrading;
    }
    async executeOrderWithFallback(symbol, side, quantity, price, precision, clientOrderId) {
        if (!this.gateway.liveTrading) {
            const virtual = this.createVirtualOrder(symbol, quantity, price);
            return { response: virtual, isVirtual: true, error: null };
        }
        try {
            const real = await this.gateway.placeMarketOrder(symbol, side.toUpperCase(), quantity, precision, clientOrderId);
            return { response: real, isVirtual: false, error: null };
        }
        catch (error) {
            const formatted = formatBinanceError(error);
            console.error(`[OrderService] (${this.profile.id}) ${side.toUpperCase()} ${symbol} failed (${formatted}). Checking exchange status...`);
            const verified = await this.tryFetchOrderByClientId(symbol, clientOrderId);
            if (verified) {
                console.warn(`[OrderService] (${this.profile.id}) ${symbol} ${side.toUpperCase()} executed despite error (${formatted}).`);
                return {
                    response: {
                        orderId: verified.orderId.toString(),
                        symbol: verified.symbol,
                        status: verified.status || 'FILLED',
                        executedQty: verified.executedQty || '0',
                        cummulativeQuoteQty: verified.cummulativeQuoteQty || '0',
                        price: verified.price || '0'
                    },
                    isVirtual: false,
                    error: null
                };
            }
            const virtual = this.createVirtualOrder(symbol, quantity, price);
            return { response: virtual, isVirtual: true, error: formatted };
        }
    }
    async tryFetchOrderByClientId(symbol, clientOrderId) {
        if (!clientOrderId || !this.gateway.liveTrading)
            return null;
        try {
            return await this.gateway.getOrder(symbol, clientOrderId);
        }
        catch (error) {
            console.warn(`[OrderService] (${this.profile.id}) lookup failed for ${symbol} clientOrderId=${clientOrderId}: ${error.message}`);
            return null;
        }
    }
    createVirtualOrder(symbol, quantity, price) {
        const notional = price * quantity;
        return {
            orderId: `virtual-${Date.now()}`,
            symbol,
            status: 'FILLED',
            executedQty: quantity.toFixed(8),
            cummulativeQuoteQty: notional.toFixed(8),
            price: price.toFixed(8),
            fills: []
        };
    }
    async safeGetPrice(symbol) {
        try {
            return await this.gateway.getSymbolPrice(symbol);
        }
        catch {
            return 0;
        }
    }
    async ensureOrderExecution(symbol, order) {
        if (!this.gateway.liveTrading ||
            !order.orderId ||
            String(order.orderId).startsWith('virtual') ||
            Number(order.executedQty || 0) > 0) {
            return order;
        }
        let current = order;
        for (const delayMs of [300, 600]) {
            await wait(delayMs);
            const confirmed = await this.fetchOrder(symbol, order.orderId);
            if (confirmed) {
                current = {
                    ...current,
                    status: confirmed.status || current.status,
                    executedQty: confirmed.executedQty || current.executedQty,
                    cummulativeQuoteQty: confirmed.cummulativeQuoteQty || current.cummulativeQuoteQty,
                    price: confirmed.price || current.price,
                    orderId: confirmed.orderId?.toString() || current.orderId
                };
            }
            if (Number(current.executedQty || 0) > 0 ||
                (current.status || '').toUpperCase() === 'REJECTED') {
                break;
            }
        }
        return current;
    }
}
OrderService.MIN_NOTIONAL = 50; // USDT/equivalent
OrderService.FEE_BUFFER = 0.001; // 0.1% safety margin for commissions
function parseAmountDescriptor(source) {
    const trimmed = source.trim();
    if (trimmed.endsWith('%')) {
        const numeric = Number(trimmed.replace('%', ''));
        return { type: 'percent', value: numeric / 100 };
    }
    return { type: 'absolute', value: Number(trimmed) };
}
function resolveSymbol(symbol) {
    const quotes = ['USDT', 'BUSD', 'USDC', 'BTC', 'ETH'];
    for (const quote of quotes) {
        if (symbol.endsWith(quote)) {
            return {
                baseAsset: symbol.slice(0, symbol.length - quote.length),
                quoteAsset: quote
            };
        }
    }
    return {
        baseAsset: symbol.slice(0, 3),
        quoteAsset: symbol.slice(3)
    };
}
function formatBinanceError(error) {
    const status = error?.response?.status;
    const code = error?.response?.data?.code;
    const msg = error?.response?.data?.msg || error?.message;
    const details = error?.response?.data?.message || error?.response?.data?.error;
    const parts = [];
    if (status)
        parts.push(`HTTP ${status}`);
    if (code)
        parts.push(`code ${code}`);
    if (msg)
        parts.push(msg);
    if (details)
        parts.push(details);
    if (parts.length === 0) {
        return error?.message || 'Unknown error';
    }
    return parts.join(' | ');
}
function parseFilters(symbolInfo) {
    const filters = symbolInfo?.filters;
    if (!filters || filters.length === 0)
        return null;
    const lotSize = filters.find((f) => f.filterType === 'LOT_SIZE') ||
        filters.find((f) => f.filterType === 'MARKET_LOT_SIZE');
    if (!lotSize)
        return null;
    const minNotionalFilter = filters.find((f) => f.filterType === 'MIN_NOTIONAL') ||
        filters.find((f) => f.filterType === 'NOTIONAL');
    const minQty = Number(lotSize.minQty ?? lotSize.minQtyFloor ?? 0);
    const maxQty = Number(lotSize.maxQty ?? lotSize.maxQtyCeil ?? Number.MAX_SAFE_INTEGER) ||
        Number.MAX_SAFE_INTEGER;
    const stepSize = Number(lotSize.stepSize ?? lotSize.step ?? 0);
    const minNotional = minNotionalFilter
        ? Number(minNotionalFilter.minNotional ??
            minNotionalFilter.notional ??
            minNotionalFilter.minNotionalFloor ??
            0)
        : 0;
    const quantityPrecision = symbolInfo?.quantityPrecision ?? symbolInfo?.baseAssetPrecision;
    return {
        minQty: Number.isFinite(minQty) ? minQty : 0,
        maxQty: Number.isFinite(maxQty) ? maxQty : Number.MAX_SAFE_INTEGER,
        stepSize: Number.isFinite(stepSize) ? stepSize : 0,
        minNotional: Number.isFinite(minNotional) ? minNotional : 0,
        quantityPrecision: Number.isFinite(quantityPrecision) ? Number(quantityPrecision) : undefined
    };
}
function countStepDecimals(stepSize) {
    if (!Number.isFinite(stepSize) || stepSize <= 0) {
        return 8;
    }
    const stepText = stepSize.toString();
    if (stepText.includes('e-')) {
        const [, exp] = stepText.split('e-');
        return Math.max(0, parseInt(exp, 10));
    }
    const decimals = stepText.split('.')[1];
    return decimals ? decimals.length : 0;
}
//# sourceMappingURL=orderService.js.map