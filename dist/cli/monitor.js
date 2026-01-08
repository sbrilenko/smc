#!/usr/bin/env node
/**
 * Price Monitor - отслеживает пробития уровней в реальном времени
 * Отслеживает как SWING так и INTERNAL структуры
 *
 * Использование:
 * npm run monitor -- -s BTCUSDT -i 15m -l 5000 -c 30 -r 60
 */
import chalk from 'chalk';
import { BinanceClient } from '../data/binance.js';
import { SmartMoneyAnalyzer } from '../core/analyzer.js';
import { StructureWatcher } from '../core/structureWatcher.js';
// Парсинг аргументов командной строки
function parseArgs() {
    const args = process.argv.slice(2);
    let symbol = 'BTCUSDT';
    let interval = '15m';
    let limit = 5000;
    let checkInterval = 60000; // 1 минута по умолчанию
    let refreshInterval = 60000; // 1 минута - обновление анализа (чаще для internal)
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
        else if ((args[i] === '-c' || args[i] === '--check') && args[i + 1]) {
            checkInterval = parseInt(args[i + 1]) * 1000;
            i++;
        }
        else if ((args[i] === '-r' || args[i] === '--refresh') && args[i + 1]) {
            refreshInterval = parseInt(args[i + 1]) * 1000;
            i++;
        }
        else if (args[i] === '--internal-filter') {
            useInternalFilter = true;
        }
    }
    return { symbol, interval, limit, checkInterval, refreshInterval, useInternalFilter };
}
/**
 * Получить и проанализировать данные
 */
async function runAnalysis(binanceClient, symbol, interval, limit, useInternalFilter) {
    const candles = await binanceClient.getKlinesMultiple(symbol, interval, limit);
    const analyzer = new SmartMoneyAnalyzer({
        symbol,
        interval,
        limit,
        swingsLength: 50,
        internalFilterConfluence: useInternalFilter
    });
    analyzer.setData(candles);
    const result = analyzer.analyze();
    const lastClose = candles[candles.length - 1]?.close || 0;
    return {
        result,
        lastClose
    };
}
function formatDate(time) {
    if (!time)
        return 'N/A';
    return new Date(time).toISOString().slice(0, 16).replace('T', ' ');
}
async function main() {
    const { symbol, interval, limit, checkInterval, refreshInterval, useInternalFilter } = parseArgs();
    console.log(chalk.cyan('═'.repeat(70)));
    console.log(chalk.cyan.bold('  SMC MONITOR - Swing & Internal Structure Breaks'));
    console.log(chalk.cyan('═'.repeat(70)));
    console.log('');
    console.log(chalk.yellow('Symbol:') + ` ${symbol}`);
    console.log(chalk.yellow('Interval:') + ` ${interval}`);
    console.log(chalk.yellow('Candles:') + ` ${limit}`);
    console.log(chalk.yellow('Price check:') + ` every ${checkInterval / 1000}s`);
    console.log(chalk.yellow('Analysis refresh:') + ` every ${refreshInterval / 1000}s`);
    console.log(chalk.yellow('Internal filter:') + ` ${useInternalFilter ? 'ON' : 'OFF'}`);
    console.log('');
    const binanceClient = new BinanceClient();
    const structureWatcher = new StructureWatcher();
    let structureState = structureWatcher.getSnapshot();
    const formatBreakEvents = (events) => {
        const lines = [];
        for (const event of events) {
            const isSwing = event.structure === 'swing';
            const icon = isSwing ? '🔔' : '⚡';
            const arrow = event.level === 'high' ? '↑' : '↓';
            const levelLabel = event.level === 'high' ? 'High' : 'Low';
            const formed = formatDate(event.formedTime);
            const sourceLabel = event.origin === 'analysis' ? 'CONFIRMED' : 'LIVE';
            const color = isSwing
                ? (event.level === 'high' ? chalk.green : chalk.red)
                : (event.level === 'high' ? chalk.cyan : chalk.yellow);
            lines.push(color.bold(`  ${icon} ${event.structure.toUpperCase()} ${event.signal} ${arrow}: Broke ${levelLabel} @ ${event.price.toFixed(2)}`) +
                color(` | Formed: ${formed} | ${sourceLabel}`));
            if (event.trendAfter) {
                if (event.structure === 'swing') {
                    const trendLine = event.trendAfter === 'bullish'
                        ? chalk.green.bold('     📈 SWING TREND CHANGE: Now BULLISH')
                        : chalk.red.bold('     📉 SWING TREND CHANGE: Now BEARISH');
                    lines.push(trendLine);
                }
                else {
                    const trendLine = event.trendAfter === 'bullish'
                        ? chalk.cyan('     → Internal trend: BULLISH')
                        : chalk.yellow('     → Internal trend: BEARISH');
                    lines.push(trendLine);
                }
            }
        }
        return lines;
    };
    // Первичный анализ
    console.log(chalk.cyan('Running initial SMC analysis...'));
    const initial = await runAnalysis(binanceClient, symbol, interval, limit, useInternalFilter);
    const initialEvents = structureWatcher.applyAnalysisResult(initial.result);
    structureState = structureWatcher.getSnapshot();
    const initialLines = formatBreakEvents(initialEvents);
    if (initialLines.length) {
        for (const line of initialLines) {
            console.log(line);
        }
        console.log('');
    }
    const showCurrentState = () => {
        console.log('');
        console.log(chalk.blue.bold('═══ CURRENT STRUCTURE ═══'));
        // SWING structure
        const swingTrendColor = structureState.swing.trend === 'bullish' ? chalk.green : chalk.red;
        const swingArrow = structureState.swing.trend === 'bullish' ? '↑' : '↓';
        console.log('');
        console.log(chalk.magenta.bold('SWING (size=50):'));
        console.log(`  Trend: ${swingTrendColor.bold(structureState.swing.trend.toUpperCase() + ' ' + swingArrow)}`);
        if (structureState.swing.high > 0) {
            const highLabel = structureState.swing.trend === 'bearish' ? 'CHoCH if broken ↑' : 'BOS if broken ↑';
            console.log(`  ${chalk.cyan('High:')} ${structureState.swing.high.toFixed(2)} (${highLabel})`);
            console.log(`        ${chalk.gray('Formed: ' + formatDate(structureState.swing.highTime))}`);
        }
        if (structureState.swing.low > 0) {
            const lowLabel = structureState.swing.trend === 'bullish' ? 'CHoCH if broken ↓' : 'BOS if broken ↓';
            console.log(`  ${chalk.yellow('Low:')}  ${structureState.swing.low.toFixed(2)} (${lowLabel})`);
            console.log(`        ${chalk.gray('Formed: ' + formatDate(structureState.swing.lowTime))}`);
        }
        // INTERNAL structure
        const intTrendColor = structureState.internal.trend === 'bullish' ? chalk.green : chalk.red;
        const intArrow = structureState.internal.trend === 'bullish' ? '↑' : '↓';
        console.log('');
        console.log(chalk.blue.bold('INTERNAL (size=5):'));
        console.log(`  Trend: ${intTrendColor.bold(structureState.internal.trend.toUpperCase() + ' ' + intArrow)}`);
        if (structureState.internal.high > 0) {
            const highLabel = structureState.internal.trend === 'bearish' ? 'CHoCH if broken ↑' : 'BOS if broken ↑';
            console.log(`  ${chalk.cyan('High:')} ${structureState.internal.high.toFixed(2)} (${highLabel})`);
            console.log(`        ${chalk.gray('Formed: ' + formatDate(structureState.internal.highTime))}`);
        }
        if (structureState.internal.low > 0) {
            const lowLabel = structureState.internal.trend === 'bullish' ? 'CHoCH if broken ↓' : 'BOS if broken ↓';
            console.log(`  ${chalk.yellow('Low:')}  ${structureState.internal.low.toFixed(2)} (${lowLabel})`);
            console.log(`        ${chalk.gray('Formed: ' + formatDate(structureState.internal.lowTime))}`);
        }
        console.log('');
    };
    showCurrentState();
    console.log(chalk.cyan('═'.repeat(70)));
    console.log(chalk.green.bold('  MONITORING STARTED - Press Ctrl+C to stop'));
    console.log(chalk.cyan('═'.repeat(70)));
    console.log('');
    let prevPrice = initial.lastClose || 0;
    const initialPrice = await binanceClient.getCurrentPrice(symbol);
    if (prevPrice <= 0)
        prevPrice = initialPrice;
    console.log(chalk.white(`Initial price: ${initialPrice.toFixed(2)}`));
    console.log('');
    // Проверка цены
    const checkPrice = async () => {
        try {
            const currentPrice = await binanceClient.getCurrentPrice(symbol);
            const priceChange = prevPrice > 0 ? currentPrice - prevPrice : 0;
            const priceChangePercent = prevPrice > 0 ? (priceChange / prevPrice) * 100 : 0;
            const timestamp = new Date().toISOString().slice(11, 19);
            const priceColor = priceChange >= 0 ? chalk.green : chalk.red;
            const arrow = priceChange >= 0 ? '↑' : '↓';
            const breakthroughs = [];
            const tickEvents = structureWatcher.detectTickBreaks(prevPrice, currentPrice);
            breakthroughs.push(...formatBreakEvents(tickEvents));
            structureState = structureWatcher.getSnapshot();
            console.log(`[${chalk.gray(timestamp)}] ` +
                `${chalk.white(symbol)} ` +
                `${priceColor(currentPrice.toFixed(2))} ` +
                `${priceColor(arrow)} ` +
                `${priceColor((priceChange >= 0 ? '+' : '') + priceChange.toFixed(2))} ` +
                `${priceColor('(' + (priceChangePercent >= 0 ? '+' : '') + priceChangePercent.toFixed(3) + '%)')}`);
            if (breakthroughs.length > 0) {
                for (const msg of breakthroughs) {
                    console.log(msg);
                }
                console.log('');
            }
            // Показать расстояние до уровней
            let info = '  ';
            // Internal levels (closer, more important for short-term)
            if (structureState.internal.high > 0 && structureState.internal.high !== structureState.swing.high) {
                const dist = ((structureState.internal.high - currentPrice) / currentPrice * 100).toFixed(2);
                const label = structureState.internal.trend === 'bearish' ? 'iCHoCH' : 'iBOS';
                info += chalk.cyan(`INT↑${structureState.internal.high.toFixed(0)}(+${dist}%→${label}) `);
            }
            if (structureState.internal.low > 0 && structureState.internal.low !== structureState.swing.low) {
                const dist = ((currentPrice - structureState.internal.low) / currentPrice * 100).toFixed(2);
                const label = structureState.internal.trend === 'bullish' ? 'iCHoCH' : 'iBOS';
                info += chalk.yellow(`INT↓${structureState.internal.low.toFixed(0)}(-${dist}%→${label}) `);
            }
            // Swing levels
            if (structureState.swing.high > 0) {
                const dist = ((structureState.swing.high - currentPrice) / currentPrice * 100).toFixed(2);
                const label = structureState.swing.trend === 'bearish' ? 'CHoCH' : 'BOS';
                info += chalk.magenta(`SW↑${structureState.swing.high.toFixed(0)}(+${dist}%→${label}) `);
            }
            if (structureState.swing.low > 0) {
                const dist = ((currentPrice - structureState.swing.low) / currentPrice * 100).toFixed(2);
                const label = structureState.swing.trend === 'bullish' ? 'CHoCH' : 'BOS';
                info += chalk.magenta(`SW↓${structureState.swing.low.toFixed(0)}(-${dist}%→${label})`);
            }
            if (info.trim()) {
                console.log(chalk.gray(info));
            }
            prevPrice = currentPrice;
        }
        catch (error) {
            console.log(chalk.red(`Error fetching price: ${error.message}`));
        }
    };
    // Периодическое обновление анализа
    const refreshAnalysis = async () => {
        try {
            console.log(chalk.cyan('\n[Refreshing SMC analysis...]'));
            const refreshed = await runAnalysis(binanceClient, symbol, interval, limit, useInternalFilter);
            const confirmedEvents = structureWatcher.applyAnalysisResult(refreshed.result);
            structureState = structureWatcher.getSnapshot();
            const lines = formatBreakEvents(confirmedEvents);
            if (lines.length > 0) {
                for (const line of lines) {
                    console.log(line);
                }
                console.log('');
            }
            showCurrentState();
        }
        catch (error) {
            console.log(chalk.red(`Error refreshing analysis: ${error.message}`));
        }
    };
    // Первая проверка сразу
    await checkPrice();
    // Запустить интервалы
    setInterval(checkPrice, checkInterval);
    setInterval(refreshAnalysis, refreshInterval);
}
main().catch((error) => {
    console.error(chalk.red(`Fatal error: ${error.message}`));
    process.exit(1);
});
//# sourceMappingURL=monitor.js.map