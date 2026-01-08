/**
 * Chart Generator - создание SVG графиков с ценой и уровнями
 */
const DEFAULT_CHART_CONFIG = {
    width: 2000,
    height: 1000,
    margin: 80,
    candleWidth: 3
};
/**
 * Генерирует SVG график с ценой, BOS/CHoCH и локальными пиками
 */
export function generateChart(candles, result, config = {}) {
    const chartConfig = { ...DEFAULT_CHART_CONFIG, ...config };
    if (candles.length === 0) {
        return '<svg></svg>';
    }
    // Вычислить диапазон цен
    const prices = candles.flatMap(c => [c.high, c.low, c.close]);
    const minPrice = Math.min(...prices);
    const maxPrice = Math.max(...prices);
    const priceRange = maxPrice - minPrice;
    const pricePadding = priceRange * 0.05;
    const yMin = minPrice - pricePadding;
    const yMax = maxPrice + pricePadding;
    const yRange = yMax - yMin;
    // Размеры графика
    const plotWidth = chartConfig.width - chartConfig.margin * 2;
    const plotHeight = chartConfig.height - chartConfig.margin * 2;
    // Функции для преобразования координат
    const xToSvg = (index) => chartConfig.margin + (index / candles.length) * plotWidth;
    const yToSvg = (price) => chartConfig.height - chartConfig.margin - ((price - yMin) / yRange) * plotHeight;
    let svg = `<svg width="${chartConfig.width}" height="${chartConfig.height}" xmlns="http://www.w3.org/2000/svg">\n`;
    // Background
    svg += `  <rect width="${chartConfig.width}" height="${chartConfig.height}" fill="#0a0e27"/>\n`;
    // Grid lines
    svg += `  <g stroke="#1a1f3a" stroke-width="1">\n`;
    for (let i = 0; i <= 10; i++) {
        const y = chartConfig.margin + (i / 10) * plotHeight;
        const price = yMax - (i / 10) * yRange;
        svg += `    <line x1="${chartConfig.margin}" y1="${y}" x2="${chartConfig.width - chartConfig.margin}" y2="${y}" opacity="0.3"/>\n`;
        svg += `    <text x="${chartConfig.margin - 10}" y="${y + 4}" font-size="12" fill="#888" text-anchor="end">${price.toFixed(0)}</text>\n`;
    }
    svg += `  </g>\n`;
    // Draw BOS/CHoCH horizontal lines (как в оригинальном PineScript)
    // Линии от точки пивота до текущего бара на уровне цены
    const lastCandleIndex = candles.length - 1;
    const x2 = xToSvg(lastCandleIndex);
    svg += `  <g opacity="0.8">\n`;
    // Swing BOS - Bullish (зелёный, solid)
    for (const bos of result.structures.swing.bullishBOS) {
        const y = yToSvg(bos.price);
        const x1 = xToSvg(bos.barIndex);
        const labelX = (x1 + x2) / 2;
        svg += `    <line x1="${x1}" y1="${y}" x2="${x2}" y2="${y}" stroke="#089981" stroke-width="1.5"/>\n`;
        svg += `    <text x="${labelX}" y="${y - 5}" font-size="10" fill="#089981" text-anchor="middle">BOS</text>\n`;
    }
    // Swing BOS - Bearish (красный, solid)
    for (const bos of result.structures.swing.bearishBOS) {
        const y = yToSvg(bos.price);
        const x1 = xToSvg(bos.barIndex);
        const labelX = (x1 + x2) / 2;
        svg += `    <line x1="${x1}" y1="${y}" x2="${x2}" y2="${y}" stroke="#F23645" stroke-width="1.5"/>\n`;
        svg += `    <text x="${labelX}" y="${y + 12}" font-size="10" fill="#F23645" text-anchor="middle">BOS</text>\n`;
    }
    // Swing CHoCH - Bullish (зелёный, dashed)
    for (const choch of result.structures.swing.bullishCHoCH) {
        const y = yToSvg(choch.price);
        const x1 = xToSvg(choch.barIndex);
        const labelX = (x1 + x2) / 2;
        svg += `    <line x1="${x1}" y1="${y}" x2="${x2}" y2="${y}" stroke="#089981" stroke-width="1.5" stroke-dasharray="5,3"/>\n`;
        svg += `    <text x="${labelX}" y="${y - 5}" font-size="10" fill="#089981" text-anchor="middle">CHoCH</text>\n`;
    }
    // Swing CHoCH - Bearish (красный, dashed)
    for (const choch of result.structures.swing.bearishCHoCH) {
        const y = yToSvg(choch.price);
        const x1 = xToSvg(choch.barIndex);
        const labelX = (x1 + x2) / 2;
        svg += `    <line x1="${x1}" y1="${y}" x2="${x2}" y2="${y}" stroke="#F23645" stroke-width="1.5" stroke-dasharray="5,3"/>\n`;
        svg += `    <text x="${labelX}" y="${y + 12}" font-size="10" fill="#F23645" text-anchor="middle">CHoCH</text>\n`;
    }
    // Internal BOS - Bullish (зелёный, dashed, тоньше)
    for (const bos of result.structures.internal.bullishBOS) {
        const y = yToSvg(bos.price);
        const x1 = xToSvg(bos.barIndex);
        const labelX = (x1 + x2) / 2;
        svg += `    <line x1="${x1}" y1="${y}" x2="${x2}" y2="${y}" stroke="#089981" stroke-width="1" stroke-dasharray="3,2"/>\n`;
        svg += `    <text x="${labelX}" y="${y - 5}" font-size="9" fill="#089981" text-anchor="middle">BOS</text>\n`;
    }
    // Internal BOS - Bearish (красный, dashed, тоньше)
    for (const bos of result.structures.internal.bearishBOS) {
        const y = yToSvg(bos.price);
        const x1 = xToSvg(bos.barIndex);
        const labelX = (x1 + x2) / 2;
        svg += `    <line x1="${x1}" y1="${y}" x2="${x2}" y2="${y}" stroke="#F23645" stroke-width="1" stroke-dasharray="3,2"/>\n`;
        svg += `    <text x="${labelX}" y="${y + 12}" font-size="9" fill="#F23645" text-anchor="middle">BOS</text>\n`;
    }
    // Internal CHoCH - Bullish (зелёный, dotted)
    for (const choch of result.structures.internal.bullishCHoCH) {
        const y = yToSvg(choch.price);
        const x1 = xToSvg(choch.barIndex);
        const labelX = (x1 + x2) / 2;
        svg += `    <line x1="${x1}" y1="${y}" x2="${x2}" y2="${y}" stroke="#089981" stroke-width="1" stroke-dasharray="2,2"/>\n`;
        svg += `    <text x="${labelX}" y="${y - 5}" font-size="9" fill="#089981" text-anchor="middle">CHoCH</text>\n`;
    }
    // Internal CHoCH - Bearish (красный, dotted)
    for (const choch of result.structures.internal.bearishCHoCH) {
        const y = yToSvg(choch.price);
        const x1 = xToSvg(choch.barIndex);
        const labelX = (x1 + x2) / 2;
        svg += `    <line x1="${x1}" y1="${y}" x2="${x2}" y2="${y}" stroke="#F23645" stroke-width="1" stroke-dasharray="2,2"/>\n`;
        svg += `    <text x="${labelX}" y="${y + 12}" font-size="9" fill="#F23645" text-anchor="middle">CHoCH</text>\n`;
    }
    svg += `  </g>\n`;
    // Draw price line (закрытие)
    svg += `  <g fill="none" stroke="#ffffff" stroke-width="2">\n`;
    let pathData = 'M';
    for (let i = 0; i < candles.length; i++) {
        const x = xToSvg(i);
        const y = yToSvg(candles[i].close);
        if (i === 0) {
            pathData += ` ${x},${y}`;
        }
        else {
            pathData += ` L ${x},${y}`;
        }
    }
    svg += `    <path d="${pathData}"/>\n`;
    svg += `  </g>\n`;
    // Draw candles
    svg += `  <g>\n`;
    for (let i = 0; i < candles.length; i++) {
        const candle = candles[i];
        const x = xToSvg(i);
        const openY = yToSvg(candle.open);
        const closeY = yToSvg(candle.close);
        const highY = yToSvg(candle.high);
        const lowY = yToSvg(candle.low);
        const isBullish = candle.close >= candle.open;
        const bodyColor = isBullish ? '#00ff00' : '#ff0000';
        const wickColor = isBullish ? '#00cc00' : '#cc0000';
        // Wick (фитиль)
        svg += `    <line x1="${x}" y1="${highY}" x2="${x}" y2="${lowY}" stroke="${wickColor}" stroke-width="1" opacity="0.8"/>\n`;
        // Body (тело свечи)
        const bodyTop = Math.min(openY, closeY);
        const bodyHeight = Math.abs(closeY - openY) || 1.5;
        svg += `    <rect x="${x - chartConfig.candleWidth}" y="${bodyTop}" width="${chartConfig.candleWidth * 2}" height="${bodyHeight}" fill="${bodyColor}" stroke="${wickColor}" stroke-width="0.5" opacity="0.8"/>\n`;
    }
    svg += `  </g>\n`;
    // Legend
    svg += `  <g font-size="12" fill="#aaa">\n`;
    // Bullish BOS (solid green)
    svg += `    <line x1="${chartConfig.margin + 10}" y1="${chartConfig.height - chartConfig.margin + 25}" x2="${chartConfig.margin + 50}" y2="${chartConfig.height - chartConfig.margin + 25}" stroke="#089981" stroke-width="2"/>\n`;
    svg += `    <text x="${chartConfig.margin + 60}" y="${chartConfig.height - chartConfig.margin + 29}" fill="#089981">Bullish BOS</text>\n`;
    // Bearish BOS (solid red)
    svg += `    <line x1="${chartConfig.margin + 200}" y1="${chartConfig.height - chartConfig.margin + 25}" x2="${chartConfig.margin + 240}" y2="${chartConfig.height - chartConfig.margin + 25}" stroke="#F23645" stroke-width="2"/>\n`;
    svg += `    <text x="${chartConfig.margin + 250}" y="${chartConfig.height - chartConfig.margin + 29}" fill="#F23645">Bearish BOS</text>\n`;
    // Bullish CHoCH (dashed green)
    svg += `    <line x1="${chartConfig.margin + 400}" y1="${chartConfig.height - chartConfig.margin + 25}" x2="${chartConfig.margin + 440}" y2="${chartConfig.height - chartConfig.margin + 25}" stroke="#089981" stroke-width="2" stroke-dasharray="5,3"/>\n`;
    svg += `    <text x="${chartConfig.margin + 450}" y="${chartConfig.height - chartConfig.margin + 29}" fill="#089981">Bullish CHoCH</text>\n`;
    // Bearish CHoCH (dashed red)
    svg += `    <line x1="${chartConfig.margin + 600}" y1="${chartConfig.height - chartConfig.margin + 25}" x2="${chartConfig.margin + 640}" y2="${chartConfig.height - chartConfig.margin + 25}" stroke="#F23645" stroke-width="2" stroke-dasharray="5,3"/>\n`;
    svg += `    <text x="${chartConfig.margin + 650}" y="${chartConfig.height - chartConfig.margin + 29}" fill="#F23645">Bearish CHoCH</text>\n`;
    svg += `  </g>\n`;
    // Title
    svg += `  <text x="${chartConfig.width / 2}" y="30" font-size="20" fill="#ffffff" text-anchor="middle" font-weight="bold">\n`;
    svg += `    ${result.symbol} ${result.interval} - ${result.candleCount} candles\n`;
    svg += `  </text>\n`;
    svg += `</svg>\n`;
    return svg;
}
/**
 * Генерирует HTML страницу с графиком
 */
export function generateHtmlChart(candles, result, filename = 'chart.html') {
    const svg = generateChart(candles, result);
    const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${result.symbol} ${result.interval} Chart</title>
  <style>
    body {
      margin: 0;
      padding: 20px;
      background: #0a0e27;
      font-family: 'Courier New', monospace;
      color: #aaa;
    }
    .container {
      overflow-x: auto;
      display: flex;
      justify-content: center;
    }
    svg {
      background: #0a0e27;
      border: 1px solid #1a1f3a;
      width: 2000px;
      height: 1000px;
      flex-shrink: 0;
    }
    .info {
      margin-top: 20px;
      padding: 15px;
      background: #0f1329;
      border: 1px solid #1a1f3a;
      border-radius: 4px;
    }
    .info-row {
      display: flex;
      gap: 30px;
      margin-bottom: 10px;
    }
    .info-label {
      font-weight: bold;
      color: #fff;
      min-width: 150px;
    }
    .info-value {
      color: #0f9;
    }
  </style>
</head>
<body>
  <h1>${result.symbol} ${result.interval} - Smart Money Concepts Analysis</h1>

  <div class="container">
    ${svg}
  </div>

  <div class="info">
    <h2>Analysis Summary</h2>
    <div class="info-row">
      <div class="info-label">Current Price:</div>
      <div class="info-value">${result.lastCandle?.close.toFixed(2) || 'N/A'}</div>
    </div>
    <div class="info-row">
      <div class="info-label">Strong High:</div>
      <div class="info-value">${result.strongWeakLevels?.strongHigh.toFixed(2) || 'N/A'}</div>
    </div>
    <div class="info-row">
      <div class="info-label">Strong Low:</div>
      <div class="info-value">${result.strongWeakLevels?.strongLow.toFixed(2) || 'N/A'}</div>
    </div>
    <div class="info-row">
      <div class="info-label">Current Trend (Internal):</div>
      <div class="info-value">${result.currentTrend.internal.toUpperCase()}</div>
    </div>
    <div class="info-row">
      <div class="info-label">Current Trend (Swing):</div>
      <div class="info-value">${result.currentTrend.swing.toUpperCase()}</div>
    </div>
    <div class="info-row">
      <div class="info-label">Swing BOS/CHoCH:</div>
      <div class="info-value">${result.structures.swing.bullishBOS.length}/${result.structures.swing.bearishBOS.length} BOS | ${result.structures.swing.bullishCHoCH.length}/${result.structures.swing.bearishCHoCH.length} CHoCH</div>
    </div>
    <div class="info-row">
      <div class="info-label">Local Highs/Lows:</div>
      <div class="info-value">${result.allLocalPivots?.highs.length || 0} highs | ${result.allLocalPivots?.lows.length || 0} lows</div>
    </div>
  </div>
</body>
</html>`;
    return html;
}
//# sourceMappingURL=chartGenerator.js.map