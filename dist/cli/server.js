#!/usr/bin/env node
/**
 * SMC Monitor Web Server - отдает данные через HTTP/WebSocket
 * Можно открыть через ngrok для публичного доступа
 *
 * Использование:
 * npm run server -- -s BTCUSDT -i 15m -l 5000 -p 3000
 *
 * Затем:
 * ngrok http 3000
 */
import http from 'http';
import { BinanceClient } from '../data/binance.js';
import { SmartMoneyAnalyzer } from '../core/analyzer.js';
import { StructureWatcher } from '../core/structureWatcher.js';
import { KafkaService } from '../integrations/kafkaService.js';
import { kafkaConfig } from '../config/kafka.js';
import { TelegramService } from '../integrations/telegramService.js';
function notifyTelegram(message) {
    if (!TelegramService.isEnabled())
        return;
    TelegramService.sendMessage(message).catch(err => console.error(`Telegram notify failed: ${err.message}`));
}
// Парсинг аргументов
function parseArgs() {
    const args = process.argv.slice(2);
    let symbol = 'BTCUSDT';
    let interval = '15m';
    let limit = 5000;
    let port = 3000;
    let checkInterval = 5000; // интервал проверки цены (5 сек)
    let useInternalFilter = false;
    for (let i = 0; i < args.length; i++) {
        if ((args[i] === '-s' || args[i] === '--symbol') && args[i + 1]) {
            symbol = args[i + 1].toUpperCase();
            i++;
        }
        else if ((args[i] === '-i' || args[i] === '--interval') && args[i + 1]) {
            interval = args[i + 1];
            i++;
        }
        else if ((args[i] === '-l' || args[i] === '--limit') && args[i + 1]) {
            limit = parseInt(args[i + 1]);
            i++;
        }
        else if ((args[i] === '-p' || args[i] === '--port') && args[i + 1]) {
            port = parseInt(args[i + 1]);
            i++;
        }
        else if ((args[i] === '-c' || args[i] === '--check') && args[i + 1]) {
            checkInterval = parseInt(args[i + 1]) * 1000;
            i++;
        }
        else if (args[i] === '--internal-filter') {
            useInternalFilter = true;
        }
    }
    return { symbol, interval, limit, port, checkInterval, useInternalFilter };
}
function formatDate(time) {
    if (!time)
        return 'N/A';
    return new Date(time).toISOString().slice(0, 19).replace('T', ' ');
}
function formatNumber(num) {
    if (num >= 1e9)
        return (num / 1e9).toFixed(2) + 'B';
    if (num >= 1e6)
        return (num / 1e6).toFixed(2) + 'M';
    if (num >= 1e3)
        return (num / 1e3).toFixed(2) + 'K';
    return num.toFixed(2);
}
function prepareRecentCandles(candles, swingHigh, swingLow, intHigh, intLow, count = 50) {
    // Берем последние N свечей
    const recent = candles.slice(-count);
    const threshold = 0.003; // 0.3% - порог близости к уровню
    return recent.map(c => {
        const nearSwingHigh = swingHigh > 0 && Math.abs(c.high - swingHigh) / swingHigh < threshold;
        const nearSwingLow = swingLow > 0 && Math.abs(c.low - swingLow) / swingLow < threshold;
        const nearIntHigh = intHigh > 0 && Math.abs(c.high - intHigh) / intHigh < threshold;
        const nearIntLow = intLow > 0 && Math.abs(c.low - intLow) / intLow < threshold;
        return {
            time: formatDate(c.time),
            open: c.open,
            high: c.high,
            low: c.low,
            close: c.close,
            volume: c.volume,
            isBullish: c.close >= c.open,
            nearSwingHigh,
            nearSwingLow,
            nearIntHigh,
            nearIntLow
        };
    }).reverse(); // Новые сверху
}
function calculateCandleStats(candles) {
    if (candles.length === 0) {
        return {
            total: 0,
            firstCandleTime: 'N/A',
            lastCandleTime: 'N/A',
            periodDays: 0,
            highestHigh: 0,
            highestHighTime: 'N/A',
            lowestLow: 0,
            lowestLowTime: 'N/A',
            avgVolume: 0,
            totalVolume: 0,
            priceRange: 0,
            priceRangePercent: 0
        };
    }
    let highestHigh = -Infinity;
    let highestHighTime = 0;
    let lowestLow = Infinity;
    let lowestLowTime = 0;
    let totalVolume = 0;
    for (const candle of candles) {
        if (candle.high > highestHigh) {
            highestHigh = candle.high;
            highestHighTime = candle.time;
        }
        if (candle.low < lowestLow) {
            lowestLow = candle.low;
            lowestLowTime = candle.time;
        }
        totalVolume += candle.volume;
    }
    const firstCandle = candles[0];
    const lastCandle = candles[candles.length - 1];
    const periodMs = lastCandle.time - firstCandle.time;
    const periodDays = periodMs / (1000 * 60 * 60 * 24);
    const priceRange = highestHigh - lowestLow;
    const priceRangePercent = (priceRange / lowestLow) * 100;
    return {
        total: candles.length,
        firstCandleTime: formatDate(firstCandle.time),
        lastCandleTime: formatDate(lastCandle.time),
        periodDays: Math.round(periodDays * 10) / 10,
        highestHigh,
        highestHighTime: formatDate(highestHighTime),
        lowestLow,
        lowestLowTime: formatDate(lowestLowTime),
        avgVolume: totalVolume / candles.length,
        totalVolume,
        priceRange,
        priceRangePercent
    };
}
function renderCandleRow(c) {
    let rowClass = '';
    if (c.nearSwingHigh)
        rowClass = 'highlight-swing-high';
    else if (c.nearSwingLow)
        rowClass = 'highlight-swing-low';
    else if (c.nearIntHigh)
        rowClass = 'highlight-int-high';
    else if (c.nearIntLow)
        rowClass = 'highlight-int-low';
    const priceClass = c.isBullish ? 'bullish' : 'bearish';
    const highClass = (c.nearSwingHigh || c.nearIntHigh) ? 'near-level' : '';
    const lowClass = (c.nearSwingLow || c.nearIntLow) ? 'near-level' : '';
    return `<tr class="${rowClass}">
    <td>${c.time.slice(5, 16)}</td>
    <td class="${priceClass}">${c.open.toFixed(2)}</td>
    <td class="${priceClass} ${highClass}">${c.high.toFixed(2)}</td>
    <td class="${priceClass} ${lowClass}">${c.low.toFixed(2)}</td>
    <td class="${priceClass}">${c.close.toFixed(2)}</td>
    <td>${formatNumber(c.volume)}</td>
  </tr>`;
}
// HTML страница с автообновлением
function getHtmlPage(data) {
    const swingTrendColor = data.swing.trend === 'bullish' ? '#22c55e' : '#ef4444';
    const intTrendColor = data.internal.trend === 'bullish' ? '#22c55e' : '#ef4444';
    const priceColor = data.priceChange >= 0 ? '#22c55e' : '#ef4444';
    return `<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="refresh" content="10">
  <title>SMC Monitor - ${data.symbol}</title>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body {
      font-family: 'Segoe UI', system-ui, sans-serif;
      background: #0f0f0f;
      color: #fff;
      min-height: 100vh;
      padding: 20px;
    }
    .container { max-width: 800px; margin: 0 auto; }
    .header {
      text-align: center;
      padding: 20px;
      background: linear-gradient(135deg, #1a1a2e 0%, #16213e 100%);
      border-radius: 16px;
      margin-bottom: 20px;
    }
    .symbol { font-size: 2em; font-weight: bold; color: #f0b90b; }
    .price { font-size: 3em; font-weight: bold; color: ${priceColor}; margin: 10px 0; }
    .change { font-size: 1.2em; color: ${priceColor}; }
    .card {
      background: #1a1a2e;
      border-radius: 12px;
      padding: 20px;
      margin-bottom: 15px;
    }
    .card-title {
      font-size: 1.3em;
      font-weight: bold;
      margin-bottom: 15px;
      padding-bottom: 10px;
      border-bottom: 1px solid #333;
    }
    .swing-title { color: #a855f7; }
    .internal-title { color: #3b82f6; }
    .trend {
      display: inline-block;
      padding: 5px 15px;
      border-radius: 20px;
      font-weight: bold;
      margin-bottom: 15px;
    }
    .bullish { background: rgba(34, 197, 94, 0.2); color: #22c55e; }
    .bearish { background: rgba(239, 68, 68, 0.2); color: #ef4444; }
    .level {
      display: flex;
      justify-content: space-between;
      padding: 10px 0;
      border-bottom: 1px solid #2a2a3e;
    }
    .level:last-child { border-bottom: none; }
    .level-label { color: #888; }
    .level-value { font-weight: bold; }
    .level-signal {
      font-size: 0.85em;
      padding: 2px 8px;
      border-radius: 4px;
      margin-left: 10px;
    }
    .choch { background: rgba(251, 191, 36, 0.2); color: #fbbf24; }
    .bos { background: rgba(96, 165, 250, 0.2); color: #60a5fa; }
    .distance { color: #888; font-size: 0.9em; }
    .alerts {
      background: #1a1a2e;
      border-radius: 12px;
      padding: 20px;
      margin-bottom: 15px;
    }
    .alert {
      padding: 10px;
      margin: 5px 0;
      border-radius: 8px;
      background: rgba(251, 191, 36, 0.1);
      border-left: 3px solid #fbbf24;
    }
    .footer {
      text-align: center;
      color: #666;
      padding: 20px;
      font-size: 0.9em;
    }
    .up { color: #22c55e; }
    .down { color: #ef4444; }

    /* Toggle/Accordion styles */
    .toggle-card {
      background: #1a1a2e;
      border-radius: 12px;
      margin-bottom: 15px;
      overflow: hidden;
    }
    .toggle-header {
      padding: 15px 20px;
      cursor: pointer;
      display: flex;
      justify-content: space-between;
      align-items: center;
      background: linear-gradient(135deg, #1e3a5f 0%, #1a1a2e 100%);
      transition: background 0.3s;
    }
    .toggle-header:hover {
      background: linear-gradient(135deg, #234b77 0%, #1f1f35 100%);
    }
    .toggle-title {
      font-size: 1.1em;
      font-weight: bold;
      color: #60a5fa;
    }
    .toggle-subtitle {
      font-size: 0.85em;
      color: #888;
      margin-top: 3px;
    }
    .toggle-icon {
      font-size: 1.5em;
      color: #60a5fa;
      transition: transform 0.3s;
    }
    .toggle-content {
      max-height: 0;
      overflow: hidden;
      transition: max-height 0.3s ease-out;
      background: #151525;
    }
    .toggle-content.open {
      max-height: 600px;
    }
    .toggle-inner {
      padding: 20px;
    }
    .stats-grid {
      display: grid;
      grid-template-columns: repeat(2, 1fr);
      gap: 15px;
    }
    @media (max-width: 500px) {
      .stats-grid { grid-template-columns: 1fr; }
    }
    .stat-item {
      background: #1a1a2e;
      padding: 12px;
      border-radius: 8px;
    }
    .stat-label {
      font-size: 0.8em;
      color: #888;
      margin-bottom: 5px;
    }
    .stat-value {
      font-size: 1.1em;
      font-weight: bold;
      color: #fff;
    }
    .stat-value.highlight {
      color: #f0b90b;
    }
    .stat-value.up { color: #22c55e; }
    .stat-value.down { color: #ef4444; }
    .stat-subtext {
      font-size: 0.75em;
      color: #666;
      margin-top: 3px;
    }

    /* Candles table */
    .candles-section {
      margin-top: 15px;
      border-top: 1px solid #333;
      padding-top: 15px;
    }
    .candles-title {
      font-size: 1em;
      color: #60a5fa;
      margin-bottom: 10px;
    }
    .candles-table {
      width: 100%;
      font-size: 0.8em;
      max-height: 300px;
      overflow-y: auto;
      display: block;
    }
    .candles-table table {
      width: 100%;
      border-collapse: collapse;
    }
    .candles-table th {
      background: #1a1a2e;
      padding: 8px 5px;
      text-align: right;
      color: #888;
      font-weight: normal;
      position: sticky;
      top: 0;
    }
    .candles-table th:first-child { text-align: left; }
    .candles-table td {
      padding: 6px 5px;
      text-align: right;
      border-bottom: 1px solid #1a1a2e;
    }
    .candles-table td:first-child { text-align: left; color: #888; }
    .candles-table tr:hover { background: rgba(96, 165, 250, 0.1); }
    .candles-table .bullish { color: #22c55e; }
    .candles-table .bearish { color: #ef4444; }
    .candles-table .highlight-swing-high { background: rgba(168, 85, 247, 0.3) !important; }
    .candles-table .highlight-swing-low { background: rgba(168, 85, 247, 0.2) !important; }
    .candles-table .highlight-int-high { background: rgba(59, 130, 246, 0.3) !important; }
    .candles-table .highlight-int-low { background: rgba(59, 130, 246, 0.2) !important; }
    .candles-table .near-level {
      font-weight: bold;
      text-shadow: 0 0 5px currentColor;
    }
    .legend {
      display: flex;
      gap: 15px;
      flex-wrap: wrap;
      margin-bottom: 10px;
      font-size: 0.75em;
    }
    .legend-item {
      display: flex;
      align-items: center;
      gap: 5px;
    }
    .legend-color {
      width: 12px;
      height: 12px;
      border-radius: 2px;
    }
  </style>
</head>
<body>
  <div class="container">
    <div class="header">
      <div class="symbol">${data.symbol}</div>
      <div class="price">${data.currentPrice.toFixed(2)}</div>
      <div class="change">
        ${data.priceChange >= 0 ? '+' : ''}${data.priceChange.toFixed(2)}
        (${data.priceChangePercent >= 0 ? '+' : ''}${data.priceChangePercent.toFixed(3)}%)
      </div>
    </div>

    <!-- Toggle: Candle Data -->
    <div class="toggle-card">
      <div class="toggle-header" onclick="toggleSection('candleData')">
        <div>
          <div class="toggle-title">📊 Candle Data</div>
          <div class="toggle-subtitle">${data.symbol} | ${data.interval} | ${data.candleStats.total} candles | ${data.candleStats.periodDays} days</div>
        </div>
        <span class="toggle-icon" id="candleData-icon">▼</span>
      </div>
      <div class="toggle-content" id="candleData-content">
        <div class="toggle-inner">
          <div class="stats-grid">
            <div class="stat-item">
              <div class="stat-label">Total Candles</div>
              <div class="stat-value highlight">${data.candleStats.total}</div>
              <div class="stat-subtext">Interval: ${data.interval}</div>
            </div>
            <div class="stat-item">
              <div class="stat-label">Period</div>
              <div class="stat-value">${data.candleStats.periodDays} days</div>
              <div class="stat-subtext">~${Math.round(data.candleStats.periodDays / 30 * 10) / 10} months</div>
            </div>
            <div class="stat-item">
              <div class="stat-label">First Candle</div>
              <div class="stat-value">${data.candleStats.firstCandleTime}</div>
            </div>
            <div class="stat-item">
              <div class="stat-label">Last Candle</div>
              <div class="stat-value">${data.candleStats.lastCandleTime}</div>
            </div>
            <div class="stat-item">
              <div class="stat-label">Highest High</div>
              <div class="stat-value up">${data.candleStats.highestHigh.toFixed(2)}</div>
              <div class="stat-subtext">${data.candleStats.highestHighTime}</div>
            </div>
            <div class="stat-item">
              <div class="stat-label">Lowest Low</div>
              <div class="stat-value down">${data.candleStats.lowestLow.toFixed(2)}</div>
              <div class="stat-subtext">${data.candleStats.lowestLowTime}</div>
            </div>
            <div class="stat-item">
              <div class="stat-label">Price Range</div>
              <div class="stat-value">${data.candleStats.priceRange.toFixed(2)}</div>
              <div class="stat-subtext">${data.candleStats.priceRangePercent.toFixed(2)}% movement</div>
            </div>
            <div class="stat-item">
              <div class="stat-label">Avg Volume</div>
              <div class="stat-value">${formatNumber(data.candleStats.avgVolume)}</div>
              <div class="stat-subtext">Total: ${formatNumber(data.candleStats.totalVolume)}</div>
            </div>
          </div>

          <!-- Recent Candles Table -->
          <div class="candles-section">
            <div class="candles-title">🕯️ Recent ${data.recentCandles.length} Candles (highlighted = near breakout level)</div>
            <div class="legend">
              <div class="legend-item"><div class="legend-color" style="background: rgba(168, 85, 247, 0.4)"></div> Near Swing Level</div>
              <div class="legend-item"><div class="legend-color" style="background: rgba(59, 130, 246, 0.4)"></div> Near Internal Level</div>
              <div class="legend-item"><span style="color: #22c55e">●</span> Bullish</div>
              <div class="legend-item"><span style="color: #ef4444">●</span> Bearish</div>
            </div>
            <div class="candles-table">
              <table>
                <thead>
                  <tr>
                    <th>Time</th>
                    <th>Open</th>
                    <th>High</th>
                    <th>Low</th>
                    <th>Close</th>
                    <th>Volume</th>
                  </tr>
                </thead>
                <tbody>
                  ${data.recentCandles.map(c => renderCandleRow(c)).join('')}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    </div>

    <div class="card">
      <div class="card-title swing-title">SWING Structure (size=50)</div>
      <div class="trend ${data.swing.trend}">${data.swing.trend.toUpperCase()} ${data.swing.trend === 'bullish' ? '↑' : '↓'}</div>

      <div class="level">
        <div>
          <span class="level-label">High:</span>
          <span class="level-value">${data.swing.high.toFixed(2)}</span>
          <span class="level-signal ${data.swing.highSignal.toLowerCase()}">${data.swing.highSignal}</span>
        </div>
        <div class="distance up">+${data.swing.distanceToHigh.toFixed(2)}%</div>
      </div>

      <div class="level">
        <div>
          <span class="level-label">Low:</span>
          <span class="level-value">${data.swing.low.toFixed(2)}</span>
          <span class="level-signal ${data.swing.lowSignal.toLowerCase()}">${data.swing.lowSignal}</span>
        </div>
        <div class="distance down">-${data.swing.distanceToLow.toFixed(2)}%</div>
      </div>
    </div>

    <div class="card">
      <div class="card-title internal-title">INTERNAL Structure (size=5)</div>
      <div class="trend ${data.internal.trend}">${data.internal.trend.toUpperCase()} ${data.internal.trend === 'bullish' ? '↑' : '↓'}</div>

      <div class="level">
        <div>
          <span class="level-label">High:</span>
          <span class="level-value">${data.internal.high.toFixed(2)}</span>
          <span class="level-signal ${data.internal.highSignal.toLowerCase()}">${data.internal.highSignal}</span>
        </div>
        <div class="distance up">+${data.internal.distanceToHigh.toFixed(2)}%</div>
      </div>

      <div class="level">
        <div>
          <span class="level-label">Low:</span>
          <span class="level-value">${data.internal.low.toFixed(2)}</span>
          <span class="level-signal ${data.internal.lowSignal.toLowerCase()}">${data.internal.lowSignal}</span>
        </div>
        <div class="distance down">-${data.internal.distanceToLow.toFixed(2)}%</div>
      </div>
    </div>

    ${data.alerts.length > 0 ? `
    <div class="alerts">
      <div class="card-title" style="color: #fbbf24;">Recent Alerts</div>
      ${data.alerts.map(a => `<div class="alert">${a}</div>`).join('')}
    </div>
    ` : ''}

    <div class="footer">
      Last update: ${data.lastUpdate}<br>
      Auto-refresh every 10 seconds | Interval: ${data.interval}
    </div>
  </div>

  <script>
    function toggleSection(id) {
      const content = document.getElementById(id + '-content');
      const icon = document.getElementById(id + '-icon');
      if (content.classList.contains('open')) {
        content.classList.remove('open');
        icon.style.transform = 'rotate(0deg)';
      } else {
        content.classList.add('open');
        icon.style.transform = 'rotate(180deg)';
      }
    }
    // Auto-open on load
    toggleSection('candleData');
  </script>
</body>
</html>`;
}
async function main() {
    const { symbol, interval, limit, port, checkInterval, useInternalFilter } = parseArgs();
    console.log('═'.repeat(60));
    console.log('  SMC Monitor Web Server (Optimized)');
    console.log('═'.repeat(60));
    console.log(`Symbol: ${symbol}`);
    console.log(`Interval: ${interval}`);
    console.log(`Candles: ${limit} (loaded once at start)`);
    console.log(`Port: ${port}`);
    console.log(`Price check: every ${checkInterval / 1000}s`);
    console.log(`Candle data extends automatically with each price check`);
    console.log(`Internal filter (confluence): ${useInternalFilter ? 'ON' : 'OFF'}`);
    const kafkaService = KafkaService.getInstance();
    if (kafkaService) {
        console.log(`Kafka: confirmed -> ${kafkaConfig.confirmedTopic}, recheck -> ${kafkaConfig.recheckTopic}`);
    }
    else {
        console.log('Kafka: disabled (set KAFKA_BROKERS to enable)');
    }
    console.log('');
    const binanceClient = new BinanceClient();
    // === КЕШИРОВАННЫЕ ДАННЫЕ ===
    let cachedCandles = [];
    let cachedCandleStats = null;
    let cachedRecentCandles = [];
    // Уровни из анализа
    const structureWatcher = new StructureWatcher();
    let structureSnapshot = structureWatcher.getSnapshot();
    // Состояние
    let currentData = null;
    let prevPrice = 0;
    let currentPrice = 0;
    const alerts = [];
    const seenEqualLevels = new Set();
    let equalLevelsInitialized = false;
    const recentConfirmedEvents = new Map();
    const DEDUPE_WINDOW_MS = 30 * 60 * 1000; // 30 minutes
    const shouldDedupeEvent = (event) => {
        const key = `${symbol}-${interval}-${event.structure}-${event.level}-${event.signal}-${event.price.toFixed(4)}`;
        const now = Date.now();
        // clean stale entries
        for (const [cacheKey, seenAt] of recentConfirmedEvents) {
            if (now - seenAt > DEDUPE_WINDOW_MS) {
                recentConfirmedEvents.delete(cacheKey);
            }
        }
        const lastSeen = recentConfirmedEvents.get(key);
        if (lastSeen && now - lastSeen < DEDUPE_WINDOW_MS) {
            return true;
        }
        recentConfirmedEvents.set(key, now);
        return false;
    };
    const publishConfirmedEvent = (event, spot) => {
        if (!kafkaService || event.origin !== 'analysis')
            return;
        if (shouldDedupeEvent(event)) {
            console.log(`[dedupe] Skipping duplicate ${event.structure.toUpperCase()} ${event.signal} @ ${event.price.toFixed(2)}`);
            return;
        }
        const payload = {
            id: `${symbol}-${interval}-${event.structure}-${event.level}-${event.signal}-${event.price}-${event.formedTime}`,
            symbol,
            interval,
            structure: event.structure,
            level: event.level,
            signal: event.signal,
            price: event.price,
            formedTime: event.formedTime || 0,
            detectedAt: Date.now()
        };
        kafkaService
            .produce({
            topic: kafkaConfig.confirmedTopic,
            messages: [{ key: payload.symbol, value: JSON.stringify(payload) }]
        })
            .catch(err => console.error(`Kafka confirmed publish failed: ${err.message}`));
        const recheckPayload = {
            ...payload,
            originPrice: event.price,
            currentSpot: spot
        };
        kafkaService
            .produce({
            topic: kafkaConfig.recheckTopic,
            messages: [{ key: payload.symbol, value: JSON.stringify(recheckPayload) }]
        })
            .catch(err => console.error(`Kafka recheck publish failed: ${err.message}`));
        const queueLog = `  ⇢ Queued RECHECK task (${kafkaConfig.recheckTopic}) for ${payload.symbol} ${payload.signal} @ ${payload.price.toFixed(2)} (will verify in 3s)`;
        console.log(queueLog);
        const queueMessage = `[${new Date().toISOString().slice(11, 19)}] [${symbol} ${interval}] ${queueLog.trim()}`;
        notifyTelegram(queueMessage);
    };
    const emitBreakEvents = (events) => {
        if (events.length === 0)
            return;
        for (const event of events) {
            const isSwing = event.structure === 'swing';
            const prefix = isSwing ? 'SWING' : 'INT';
            const icon = isSwing ? '🔔' : '⚡';
            const arrow = event.level === 'high' ? '↑' : '↓';
            const sourceLabel = event.origin === 'analysis' ? 'CONFIRMED' : 'LIVE';
            const isAnomalous = event.origin === 'analysis' &&
                currentPrice > 0 &&
                Math.abs(event.price - currentPrice) / currentPrice > 0.2;
            if (isAnomalous) {
                console.log(`  ⚠ ANOMALY: ${prefix} ${event.signal} ${arrow} @ ${event.price.toFixed(2)} | spot ${currentPrice.toFixed(2)}`);
                console.log(`     raw event: ${JSON.stringify(event)}`);
                continue;
            }
            const timestamp = event.origin === 'analysis' && event.formedTime
                ? formatDate(event.formedTime)
                : formatDate(Date.now());
            const alertMsg = `${prefix} ${event.signal} ${arrow} @ ${event.price.toFixed(2)} [${sourceLabel}]`;
            alerts.unshift(`[${timestamp}] ${alertMsg}`);
            console.log(`  ${icon} ${alertMsg}`);
            if (event.trendAfter) {
                const trendIcon = event.trendAfter === 'bullish' ? '📈' : '📉';
                console.log(`     ${trendIcon} ${prefix} TREND CHANGE: Now ${event.trendAfter.toUpperCase()}`);
            }
            if (event.origin === 'analysis') {
                const notificationLines = [`[${timestamp}] [${symbol} ${interval}] ${alertMsg}`];
                if (event.trendAfter) {
                    notificationLines.push(`[${symbol} ${interval}]       ${prefix} TREND CHANGE: Now ${event.trendAfter.toUpperCase()}`);
                }
                notifyTelegram(notificationLines.join('\n'));
                publishConfirmedEvent(event, currentPrice);
            }
        }
        while (alerts.length > 10)
            alerts.pop();
    };
    const emitEqualLevelAlerts = (levels) => {
        if (!levels)
            return;
        const publish = (level, label) => {
            if (!level)
                return;
            const id = `${label}-${level.level}-${level.time1}-${level.time2}`;
            if (seenEqualLevels.has(id))
                return;
            seenEqualLevels.add(id);
            if (!equalLevelsInitialized)
                return;
            const timestamp = formatDate(Math.max(level.time1 || 0, level.time2 || 0));
            const alertMsg = `${label} @ ${level.level.toFixed(2)}`;
            alerts.unshift(`[${timestamp}] ${alertMsg}`);
            console.log(`  ≡ ${alertMsg}`);
        };
        for (const eqh of levels.highs || [])
            publish(eqh, 'EQH');
        for (const eql of levels.lows || [])
            publish(eql, 'EQL');
        equalLevelsInitialized = true;
        while (alerts.length > 10)
            alerts.pop();
    };
    let isLoadingCandles = false;
    let isUpdatingCandles = false;
    const analyzeCachedCandles = () => {
        if (cachedCandles.length === 0)
            return [];
        cachedCandleStats = calculateCandleStats(cachedCandles);
        const analyzer = new SmartMoneyAnalyzer({
            symbol,
            interval,
            limit,
            swingsLength: 50,
            internalFilterConfluence: useInternalFilter
        });
        analyzer.setData(cachedCandles);
        const result = analyzer.analyze();
        emitEqualLevelAlerts(result.equalLevels);
        const confirmedEvents = structureWatcher.applyAnalysisResult(result);
        structureSnapshot = structureWatcher.getSnapshot();
        cachedRecentCandles = prepareRecentCandles(cachedCandles, structureSnapshot.swing.high, structureSnapshot.swing.low, structureSnapshot.internal.high, structureSnapshot.internal.low, 50);
        return confirmedEvents;
    };
    // === ЗАГРУЗКА СВЕЧЕЙ И АНАЛИЗ (редко) ===
    const loadCandlesAndAnalyze = async () => {
        if (isLoadingCandles)
            return;
        isLoadingCandles = true;
        try {
            console.log(`[${new Date().toISOString().slice(11, 19)}] Loading ${limit} candles...`);
            cachedCandles = await binanceClient.getKlinesMultiple(symbol, interval, limit);
            console.log(`  Loaded ${cachedCandles.length} candles, running SMC analysis...`);
            const analysisEvents = analyzeCachedCandles();
            emitBreakEvents(analysisEvents);
            console.log(`  Swing: ${structureSnapshot.swing.trend} | High: ${structureSnapshot.swing.high.toFixed(2)} | Low: ${structureSnapshot.swing.low.toFixed(2)}`);
            console.log(`  Internal: ${structureSnapshot.internal.trend} | High: ${structureSnapshot.internal.high.toFixed(2)} | Low: ${structureSnapshot.internal.low.toFixed(2)}`);
        }
        catch (error) {
            console.error(`Error loading candles: ${error.message}`);
        }
        finally {
            isLoadingCandles = false;
        }
    };
    const updateCandlesWithLatest = async () => {
        if (isLoadingCandles || isUpdatingCandles || cachedCandles.length === 0)
            return;
        isUpdatingCandles = true;
        try {
            const lastCached = cachedCandles[cachedCandles.length - 1];
            const latestCandles = await binanceClient.getKlines(symbol, interval, 3);
            if (!latestCandles.length)
                return;
            const newCandles = latestCandles.filter(c => c.time > lastCached.time);
            let dataChanged = false;
            if (newCandles.length > 0) {
                cachedCandles.push(...newCandles);
                while (cachedCandles.length > limit)
                    cachedCandles.shift();
                dataChanged = true;
            }
            else {
                const latest = latestCandles[latestCandles.length - 1];
                if (latest && latest.time === lastCached.time) {
                    if (latest.open !== lastCached.open ||
                        latest.high !== lastCached.high ||
                        latest.low !== lastCached.low ||
                        latest.close !== lastCached.close ||
                        latest.volume !== lastCached.volume) {
                        cachedCandles[cachedCandles.length - 1] = latest;
                        dataChanged = true;
                    }
                }
            }
            if (dataChanged) {
                const analysisEvents = analyzeCachedCandles();
                emitBreakEvents(analysisEvents);
                if (newCandles.length > 0) {
                    console.log(`  [+] Added ${newCandles.length} new candle${newCandles.length === 1 ? '' : 's'} (total: ${cachedCandles.length})`);
                }
            }
        }
        catch (error) {
            console.error(`Error updating candles: ${error.message}`);
        }
        finally {
            isUpdatingCandles = false;
        }
    };
    // === ПРОВЕРКА ЦЕНЫ (часто) ===
    const checkPrice = async () => {
        try {
            await updateCandlesWithLatest();
            currentPrice = await binanceClient.getCurrentPrice(symbol);
            const priceChange = prevPrice > 0 ? currentPrice - prevPrice : 0;
            const priceChangePercent = prevPrice > 0 ? (priceChange / prevPrice) * 100 : 0;
            const timestamp = new Date().toISOString().slice(11, 19);
            const tickEvents = structureWatcher.detectTickBreaks(prevPrice, currentPrice);
            emitBreakEvents(tickEvents);
            structureSnapshot = structureWatcher.getSnapshot();
            const swing = structureSnapshot.swing;
            const internal = structureSnapshot.internal;
            // Update currentData for web display
            currentData = {
                symbol,
                interval,
                limit,
                currentPrice,
                priceChange,
                priceChangePercent,
                timestamp: new Date().toISOString(),
                candleStats: cachedCandleStats,
                recentCandles: cachedRecentCandles,
                swing: {
                    high: swing.high,
                    highTime: swing.highTime,
                    low: swing.low,
                    lowTime: swing.lowTime,
                    trend: swing.trend,
                    highSignal: swing.trend === 'bearish' ? 'CHoCH' : 'BOS',
                    lowSignal: swing.trend === 'bullish' ? 'CHoCH' : 'BOS',
                    distanceToHigh: swing.high > 0 ? ((swing.high - currentPrice) / currentPrice) * 100 : 0,
                    distanceToLow: swing.low > 0 ? ((currentPrice - swing.low) / currentPrice) * 100 : 0
                },
                internal: {
                    high: internal.high,
                    highTime: internal.highTime,
                    low: internal.low,
                    lowTime: internal.lowTime,
                    trend: internal.trend,
                    highSignal: internal.trend === 'bearish' ? 'CHoCH' : 'BOS',
                    lowSignal: internal.trend === 'bullish' ? 'CHoCH' : 'BOS',
                    distanceToHigh: internal.high > 0 ? ((internal.high - currentPrice) / currentPrice) * 100 : 0,
                    distanceToLow: internal.low > 0 ? ((currentPrice - internal.low) / currentPrice) * 100 : 0
                },
                alerts,
                lastUpdate: formatDate(Date.now())
            };
            // Log price
            const arrow = priceChange >= 0 ? '↑' : '↓';
            console.log(`[${timestamp}] ${currentPrice.toFixed(2)} ${arrow} | SW↑${swing.high.toFixed(0)} SW↓${swing.low.toFixed(0)} | INT↑${internal.high.toFixed(0)} INT↓${internal.low.toFixed(0)}`);
            prevPrice = currentPrice;
        }
        catch (error) {
            console.error(`Error checking price: ${error.message}`);
        }
    };
    // === STARTUP ===
    // 1. Загрузить свечи и проанализировать
    await loadCandlesAndAnalyze();
    // 2. Первая проверка цены
    await checkPrice();
    // 3. Запустить периодические проверки
    setInterval(checkPrice, checkInterval);
    // HTTP сервер
    const server = http.createServer((req, res) => {
        const url = req.url || '/';
        if (url === '/api/data' || url === '/api/data/') {
            // JSON API
            res.writeHead(200, {
                'Content-Type': 'application/json',
                'Access-Control-Allow-Origin': '*'
            });
            res.end(JSON.stringify(currentData, null, 2));
        }
        else {
            // HTML страница
            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
            if (currentData) {
                res.end(getHtmlPage(currentData));
            }
            else {
                res.end('<html><body><h1>Loading...</h1><meta http-equiv="refresh" content="2"></body></html>');
            }
        }
    });
    server.listen(port, () => {
        console.log('');
        console.log('═'.repeat(60));
        console.log(`  Server running at http://localhost:${port}`);
        console.log(`  JSON API: http://localhost:${port}/api/data`);
        console.log('');
        console.log('  To expose via ngrok:');
        console.log(`  ngrok http ${port}`);
        console.log('═'.repeat(60));
    });
}
main().catch((error) => {
    console.error(`Fatal error: ${error.message}`);
    process.exit(1);
});
//# sourceMappingURL=server.js.map