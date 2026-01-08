/**
 * Binance API клиент для получения klines данных
 */
import { Candle } from '../types/index.js';
export declare class BinanceClient {
    private apiUrl;
    constructor(apiUrl?: string);
    /**
     * Получить klines (свечи) с Binance
     * @param symbol Торговая пара (e.g., BTCUSDT)
     * @param interval Таймфрейм (e.g., 15m, 1h)
     * @param limit Количество свечей (1-1000)
     * @param startTime Время начала (опционально)
     * @param endTime Время окончания (опционально)
     * @returns Массив свечей
     */
    getKlines(symbol: string, interval: string, limit?: number, startTime?: number, endTime?: number): Promise<Candle[]>;
    /**
     * Получить несколько порций klines (для большого лимита)
     * Разбивает запрос на несколько если нужно более 1000 свечей
     */
    getKlinesMultiple(symbol: string, interval: string, limit: number): Promise<Candle[]>;
    /**
     * Проверить валидность торговой пары
     */
    validateSymbol(symbol: string): Promise<boolean>;
    /**
     * Получить текущую цену символа
     * @param symbol Торговая пара (e.g., BTCUSDT)
     * @returns Текущая цена
     */
    getCurrentPrice(symbol: string): Promise<number>;
}
//# sourceMappingURL=binance.d.ts.map