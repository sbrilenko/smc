import axios from 'axios';
import crypto from 'crypto';
export class BinanceGateway {
    constructor(options) {
        this.virtualBalance = 1000; // USDT equivalent for demo mode
        this.appliedLeverage = new Map();
        this.marginMode = new Map();
        this.exchangeInfoCache = new Map();
        this.apiKey = options.apiKey?.trim();
        this.apiSecret = options.apiSecret?.trim();
        this.tradingMode = options.tradingMode;
        this.leverage = options.leverage;
        this.baseUrl =
            process.env.BINANCE_REST_URL ||
                (this.tradingMode === 'futures' ? 'https://fapi.binance.com' : 'https://api.binance.com');
        this.client = axios.create({
            baseURL: this.baseUrl,
            headers: this.apiKey
                ? {
                    'X-MBX-APIKEY': this.apiKey
                }
                : undefined
        });
    }
    get liveTrading() {
        return Boolean(this.apiKey && this.apiSecret);
    }
    sign(query) {
        if (!this.apiSecret)
            return '';
        return crypto.createHmac('sha256', this.apiSecret).update(query).digest('hex');
    }
    async signedRequest(method, endpoint, params = {}) {
        if (!this.liveTrading) {
            throw new Error('Attempted signed request without API credentials');
        }
        const timestamp = Date.now();
        const query = new URLSearchParams({
            ...Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)])),
            timestamp: String(timestamp)
        }).toString();
        const signature = this.sign(query);
        const url = `${endpoint}?${query}&signature=${signature}`;
        const response = await this.client.request({ method, url });
        return response.data;
    }
    async getSymbolPrice(symbol) {
        const endpoint = this.tradingMode === 'futures' ? '/fapi/v1/ticker/price' : '/api/v3/ticker/price';
        const { data } = await this.client.get(endpoint, {
            params: { symbol }
        });
        return Number(data.price);
    }
    async getAssetBalance(asset) {
        const detail = await this.getAssetBalanceDetail(asset);
        return detail.free;
    }
    async getAssetBalanceDetail(asset) {
        if (!this.liveTrading) {
            return { free: this.virtualBalance, locked: 0, total: this.virtualBalance };
        }
        if (this.tradingMode === 'futures') {
            const account = await this.signedRequest('GET', '/fapi/v2/account');
            const entry = account.assets.find(a => a.asset === asset);
            if (!entry)
                return { free: 0, locked: 0, total: 0 };
            const available = entry.availableBalance !== undefined ? Number(entry.availableBalance) : NaN;
            const free = Number.isFinite(available) ? available : Number(entry.walletBalance);
            const total = Number(entry.walletBalance);
            return { free, locked: Math.max(total - free, 0), total };
        }
        const account = await this.signedRequest('GET', '/api/v3/account');
        const entry = account.balances.find(b => b.asset === asset);
        if (!entry)
            return { free: 0, locked: 0, total: 0 };
        const free = Number(entry.free || 0);
        const locked = Number(entry.locked || 0);
        return { free, locked, total: free + locked };
    }
    async placeMarketOrder(symbol, side, quantity, precision = 8, clientOrderId) {
        if (!this.liveTrading) {
            return {
                orderId: `virtual-${Date.now()}`,
                symbol,
                status: 'FILLED',
                executedQty: quantity.toFixed(8),
                cummulativeQuoteQty: '0',
                price: '0'
            };
        }
        const formattedQty = this.formatQuantity(quantity, precision);
        const payload = {
            symbol,
            side,
            type: 'MARKET',
            quantity: formattedQty,
            newOrderRespType: 'FULL',
            ...(clientOrderId ? { newClientOrderId: clientOrderId } : {})
        };
        const endpoint = this.tradingMode === 'futures' ? '/fapi/v1/order' : '/api/v3/order';
        try {
            return await this.signedRequest('POST', endpoint, payload);
        }
        catch (error) {
            const code = error?.response?.data?.code;
            if (code === -1111 && precision > 0) {
                console.warn(`Precision error for ${symbol} (${formattedQty}), retrying with precision ${precision - 1}`);
                return this.placeMarketOrder(symbol, side, quantity, precision - 1, clientOrderId);
            }
            throw error;
        }
    }
    async closeMarketOrder(symbol, side, quantity, precision = 8) {
        return this.placeMarketOrder(symbol, side, quantity, precision);
    }
    formatQuantity(quantity, precision) {
        const safePrecision = Math.min(Math.max(0, precision), BinanceGateway.MAX_PRECISION);
        let text = quantity.toFixed(safePrecision);
        if (text.includes('.')) {
            text = text.replace(/\.?0+$/, '');
        }
        if (text === '' || text === '-0') {
            text = '0';
        }
        return text;
    }
    async ensureFuturesLeverage(symbol, leverage) {
        if (this.tradingMode !== 'futures' ||
            !this.liveTrading ||
            !leverage ||
            this.appliedLeverage.get(symbol) === leverage) {
            return;
        }
        try {
            await this.signedRequest('POST', '/fapi/v1/leverage', {
                symbol,
                leverage: Math.max(1, Math.min(125, Math.floor(leverage)))
            });
            this.appliedLeverage.set(symbol, leverage);
        }
        catch (error) {
            console.warn(`Failed to set futures leverage for ${symbol}: ${error.message}`);
        }
    }
    async ensureFuturesMarginType(symbol, marginType = 'ISOLATED') {
        if (this.tradingMode !== 'futures' ||
            !this.liveTrading ||
            this.marginMode.get(symbol) === marginType) {
            return;
        }
        try {
            await this.signedRequest('POST', '/fapi/v1/marginType', {
                symbol,
                marginType
            });
            this.marginMode.set(symbol, marginType);
        }
        catch (error) {
            const code = error?.response?.data?.code;
            if (code === -4046) {
                // margin type already set
                this.marginMode.set(symbol, marginType);
                return;
            }
            console.warn(`Failed to set futures margin type for ${symbol}: ${error.message}`);
        }
    }
    async getExchangeInfo(symbol) {
        if (this.exchangeInfoCache.has(symbol)) {
            return { symbols: [this.exchangeInfoCache.get(symbol)] };
        }
        const endpoint = this.tradingMode === 'futures' ? '/fapi/v1/exchangeInfo' : '/api/v3/exchangeInfo';
        try {
            const { data } = await this.client.get(endpoint, {
                params: { symbol }
            });
            const symbolInfo = data.symbols?.[0];
            if (symbolInfo) {
                this.exchangeInfoCache.set(symbol, symbolInfo);
                return { symbols: [symbolInfo] };
            }
            return data;
        }
        catch (error) {
            console.warn(`Failed to fetch exchange info for ${symbol}: ${error?.message || error}`);
            return null;
        }
    }
    async getOrder(symbol, orderId, options) {
        if (!this.liveTrading) {
            throw new Error('Attempted order lookup without API credentials');
        }
        const endpoint = this.tradingMode === 'futures' ? '/fapi/v1/order' : '/api/v3/order';
        const params = { symbol };
        if (options?.isClientOrderId) {
            params.origClientOrderId = orderId;
        }
        else {
            params.orderId = orderId;
        }
        return this.signedRequest('GET', endpoint, params);
    }
    async listFuturesPositions() {
        if (this.tradingMode !== 'futures' || !this.liveTrading)
            return [];
        try {
            return await this.signedRequest('GET', '/fapi/v2/positionRisk');
        }
        catch (error) {
            console.warn(`Failed to fetch futures positions: ${error.message}`);
            return [];
        }
    }
    async listSpotBalances() {
        if (this.tradingMode !== 'spot' || !this.liveTrading)
            return [];
        try {
            const account = await this.signedRequest('GET', '/api/v3/account');
            return account?.balances ?? [];
        }
        catch (error) {
            console.warn(`Failed to fetch spot balances: ${error.message}`);
            return [];
        }
    }
}
BinanceGateway.MAX_PRECISION = 8;
//# sourceMappingURL=binanceGateway.js.map