/**
 * Order Blocks логика
 * Строки 478-546 из оригинального индикатора
 */

import { Candle, BULLISH, BEARISH } from '../types/index.js'
import { OrderBlock, OrderBlockData } from '../types/structures.js'
import { getMax, getMin, getMaxIndex, getMinIndex } from '../utils/technical.js'

/**
 * Сохранить Order Block
 * Строки 502-525
 * Находит самый сильный high/low между pivot и текущей свечой
 */
export function storeOrderBlock(
  candles: Candle[],
  parsedHighs: number[],
  parsedLows: number[],
  times: number[],
  pivotIndex: number,
  currentIndex: number,
  bias: number,
  orderBlocks: OrderBlock[]
): void {
  if (pivotIndex >= currentIndex) return

  let selectedIndex = pivotIndex

  if (bias === BEARISH) {
    // Для bearish OB - найти максимум parsed highs
    const slice = parsedHighs.slice(pivotIndex, currentIndex + 1)
    const maxVal = getMax(slice)
    const maxIdx = getMaxIndex(slice)
    selectedIndex = pivotIndex + maxIdx
  } else {
    // Для bullish OB - найти минимум parsed lows
    const slice = parsedLows.slice(pivotIndex, currentIndex + 1)
    const minVal = getMin(slice)
    const minIdx = getMinIndex(slice)
    selectedIndex = pivotIndex + minIdx
  }

  const ob: OrderBlock = {
    barHigh: parsedHighs[selectedIndex],
    barLow: parsedLows[selectedIndex],
    barTime: times[selectedIndex],
    bias
  }

  // Лимит на 100 блоков (строка 523)
  if (orderBlocks.length >= 100) {
    orderBlocks.pop()
  }

  orderBlocks.unshift(ob)
}

/**
 * Удалить пробитые Order Blocks
 * Строки 478-500
 */
export function deleteOrderBlocks(
  orderBlocks: OrderBlock[],
  closePrice: number,
  highPrice: number,
  lowPrice: number,
  isMitigation: 'close' | 'highlow'
): OrderBlock[] {
  const remaining: OrderBlock[] = []

  for (const ob of orderBlocks) {
    let isCrossed = false

    if (ob.bias === BEARISH) {
      // Для bearish OB - пройти выше barHigh означает пробой
      const mitigationValue = isMitigation === 'close' ? closePrice : highPrice
      if (mitigationValue > ob.barHigh) {
        isCrossed = true
      }
    } else {
      // Для bullish OB - пройти ниже barLow означает пробой
      const mitigationValue = isMitigation === 'close' ? closePrice : lowPrice
      if (mitigationValue < ob.barLow) {
        isCrossed = true
      }
    }

    if (!isCrossed) {
      remaining.push(ob)
    }
  }

  return remaining
}

/**
 * Конвертировать OrderBlock в OrderBlockData для вывода
 */
export function convertToOrderBlockData(ob: OrderBlock): OrderBlockData {
  return {
    barHigh: ob.barHigh,
    barLow: ob.barLow,
    barTime: ob.barTime,
    bias: ob.bias === BEARISH ? 'bearish' : 'bullish',
    midPrice: (ob.barHigh + ob.barLow) / 2
  }
}

