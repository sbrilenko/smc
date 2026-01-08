/**
 * Binance API клиент для получения klines данных
 */
import axios from 'axios';
export class BinanceClient {
    constructor(apiUrl = 'https://api.binance.com') {
        this.apiUrl = apiUrl;
    }
    /**
     * Получить klines (свечи) с Binance
     * @param symbol Торговая пара (e.g., BTCUSDT)
     * @param interval Таймфрейм (e.g., 15m, 1h)
     * @param limit Количество свечей (1-1000)
     * @param startTime Время начала (опционально)
     * @param endTime Время окончания (опционально)
     * @returns Массив свечей
     */
    async getKlines(symbol, interval, limit = 500, startTime, endTime) {
        try {
            const params = {
                symbol: symbol.toUpperCase(),
                interval,
                limit: Math.min(limit, 1000) // Binance максимум 1000
            };
            if (startTime)
                params.startTime = startTime;
            if (endTime)
                params.endTime = endTime;
            const response = await axios.get(`${this.apiUrl}/api/v3/klines`, {
                params
            });
            return response.data.map((kline) => ({
                time: kline[0],
                open: parseFloat(kline[1]),
                high: parseFloat(kline[2]),
                low: parseFloat(kline[3]),
                close: parseFloat(kline[4]),
                volume: parseFloat(kline[7])
            }));
        }
        catch (error) {
            throw new Error(`Failed to fetch klines from Binance: ${error.response?.data?.msg || error.message}`);
        }
    }
    /**
     * Получить несколько порций klines (для большого лимита)
     * Разбивает запрос на несколько если нужно более 1000 свечей
     */
    async getKlinesMultiple(symbol, interval, limit) {
        const allCandles = [];
        const maxPerRequest = 1000;
        if (limit <= maxPerRequest) {
            return this.getKlines(symbol, interval, limit);
        }
        let remaining = limit;
        let endTime = undefined;
        while (remaining > 0) {
            const batchSize = Math.min(remaining, maxPerRequest);
            const batch = await this.getKlines(symbol, interval, batchSize, undefined, endTime);
            if (batch.length === 0)
                break;
            allCandles.unshift(...batch);
            remaining -= batch.length;
            endTime = batch[0].time - 1000; // Вычесть 1мс из самой ранней свечи
        }
        return allCandles;
    }
    /**
     * Проверить валидность торговой пары
     */
    async validateSymbol(symbol) {
        try {
            const response = await axios.get(`${this.apiUrl}/api/v3/exchangeInfo`, {
                params: { symbols: [symbol.toUpperCase()] }
            });
            return response.data.symbols.length > 0;
        }
        catch {
            return false;
        }
    }
    /**
     * Получить текущую цену символа
     * @param symbol Торговая пара (e.g., BTCUSDT)
     * @returns Текущая цена
     */
    async getCurrentPrice(symbol) {
        try {
            const response = await axios.get(`${this.apiUrl}/api/v3/ticker/price`, {
                params: { symbol: symbol.toUpperCase() }
            });
            return parseFloat(response.data.price);
        }
        catch (error) {
            throw new Error(`Failed to fetch price from Binance: ${error.response?.data?.msg || error.message}`);
        }
    }
}
//# sourceMappingURL=binance.js.map