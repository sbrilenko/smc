import WebSocket from 'ws';
export class BinanceKlineStream {
    constructor(options) {
        this.ws = null;
        this.reconnectTimeout = null;
        this.closedManually = false;
        this.options = options;
        this.connect();
    }
    buildUrl() {
        const streams = this.options.symbols.map(symbol => `${symbol.toLowerCase()}@kline_${this.options.interval}`);
        return `wss://stream.binance.com:9443/stream?streams=${streams.join('/')}`;
    }
    connect() {
        if (this.ws) {
            this.ws.removeAllListeners();
            this.ws = null;
        }
        const url = this.buildUrl();
        this.closedManually = false;
        this.ws = new WebSocket(url);
        this.ws.on('open', () => {
            console.log(`[stream] Connected to Binance (${this.options.symbols.join(', ')} | ${this.options.interval})`);
        });
        this.ws.on('message', (raw) => {
            try {
                const payload = JSON.parse(raw.toString());
                const symbol = payload?.data?.s?.toUpperCase();
                if (!symbol || !payload?.data?.k)
                    return;
                this.options.onKline(symbol, payload.data.k);
            }
            catch (error) {
                const message = error instanceof Error ? error.message : String(error);
                console.error(`[stream] Failed to parse message: ${message}`);
            }
        });
        this.ws.on('ping', () => {
            this.ws?.pong();
        });
        this.ws.on('close', () => {
            this.ws = null;
            if (this.closedManually) {
                return;
            }
            const delay = this.options.reconnectDelayMs ?? 3000;
            console.warn(`[stream] Connection closed. Reconnecting in ${delay}ms...`);
            if (this.reconnectTimeout) {
                clearTimeout(this.reconnectTimeout);
            }
            this.reconnectTimeout = setTimeout(() => this.connect(), delay);
        });
        this.ws.on('error', (error) => {
            console.error(`[stream] WebSocket error: ${error.message}`);
            try {
                this.ws?.close();
            }
            catch {
                // ignore
            }
        });
    }
    close() {
        this.closedManually = true;
        if (this.reconnectTimeout) {
            clearTimeout(this.reconnectTimeout);
            this.reconnectTimeout = null;
        }
        if (this.ws) {
            this.ws.close();
            this.ws.removeAllListeners();
            this.ws = null;
        }
    }
}
//# sourceMappingURL=binanceStream.js.map