/**
 * Order Blocks логика
 * Строки 478-546 из оригинального индикатора
 */
import { Candle } from '../types/index.js';
import { OrderBlock, OrderBlockData } from '../types/structures.js';
/**
 * Сохранить Order Block
 * Строки 502-525
 * Находит самый сильный high/low между pivot и текущей свечой
 */
export declare function storeOrderBlock(candles: Candle[], parsedHighs: number[], parsedLows: number[], times: number[], pivotIndex: number, currentIndex: number, bias: number, orderBlocks: OrderBlock[]): void;
/**
 * Удалить пробитые Order Blocks
 * Строки 478-500
 */
export declare function deleteOrderBlocks(orderBlocks: OrderBlock[], closePrice: number, highPrice: number, lowPrice: number, isMitigation: 'close' | 'highlow'): OrderBlock[];
/**
 * Конвертировать OrderBlock в OrderBlockData для вывода
 */
export declare function convertToOrderBlockData(ob: OrderBlock): OrderBlockData;
//# sourceMappingURL=orderBlocks.d.ts.map