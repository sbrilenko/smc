#!/usr/bin/env node
/**
 * CLI интерфейс для Smart Money Concepts Analyzer
 */
import { program } from 'commander';
import chalk from 'chalk';
import { BinanceClient } from '../data/binance.js';
import { SmartMoneyAnalyzer } from '../core/analyzer.js';
import { DEFAULT_CONFIG } from '../types/index.js';
/**
 * Форматировать результат для вывода
 */
function formatResult(result, outputFormat) {
    switch (outputFormat) {
        case 'json':
            return JSON.stringify(result, null, 2);
        case 'summary':
            return formatSummary(result);
        case 'pretty':
        default:
            return formatPretty(result);
    }
}
/**
 * Красивый формат вывода
 */
function formatPretty(result) {
    const lines = [];
    lines.push(chalk.cyan('='.repeat(60)));
    lines.push(chalk.cyan.bold('Smart Money Concepts Analysis'));
    lines.push(chalk.cyan('='.repeat(60)));
    lines.push('');
    // Основная информация
    lines.push(chalk.yellow('Symbol:') + ` ${result.symbol}`);
    lines.push(chalk.yellow('Interval:') + ` ${result.interval}`);
    lines.push(chalk.yellow('Candles:') + ` ${result.candleCount}`);
    lines.push(chalk.yellow('Timestamp:') + ` ${new Date(result.timestamp).toISOString()}`);
    lines.push('');
    // Текущий тренд
    lines.push(chalk.blue.bold('CURRENT TREND'));
    lines.push(chalk.yellow('Internal:') +
        (result.currentTrend.internal === 'bullish'
            ? chalk.green(' BULLISH ↑')
            : chalk.red(' BEARISH ↓')));
    lines.push(chalk.yellow('Swing:') +
        (result.currentTrend.swing === 'bullish'
            ? chalk.green(' BULLISH ↑')
            : chalk.red(' BEARISH ↓')));
    lines.push('');
    // Structures
    lines.push(chalk.blue.bold('STRUCTURES'));
    lines.push(chalk.yellow('Swing Bullish BOS:') + ` ${result.structures.swing.bullishBOS.length}`);
    lines.push(chalk.yellow('Swing Bearish BOS:') + ` ${result.structures.swing.bearishBOS.length}`);
    lines.push(chalk.yellow('Swing Bullish CHoCH:') + ` ${result.structures.swing.bullishCHoCH.length}`);
    lines.push(chalk.yellow('Swing Bearish CHoCH:') + ` ${result.structures.swing.bearishCHoCH.length}`);
    lines.push('');
    lines.push(chalk.yellow('Internal Bullish BOS:') + ` ${result.structures.internal.bullishBOS.length}`);
    lines.push(chalk.yellow('Internal Bearish BOS:') + ` ${result.structures.internal.bearishBOS.length}`);
    lines.push(chalk.yellow('Internal Bullish CHoCH:') + ` ${result.structures.internal.bullishCHoCH.length}`);
    lines.push(chalk.yellow('Internal Bearish CHoCH:') + ` ${result.structures.internal.bearishCHoCH.length}`);
    lines.push('');
    // Order Blocks
    lines.push(chalk.blue.bold('ORDER BLOCKS'));
    lines.push(chalk.yellow('Internal:') + ` ${result.orderBlocks.internal.length}`);
    lines.push(chalk.yellow('Swing:') + ` ${result.orderBlocks.swing.length}`);
    lines.push('');
    // Fair Value Gaps
    lines.push(chalk.blue.bold('FAIR VALUE GAPS'));
    lines.push(chalk.green('Bullish:') + ` ${result.fairValueGaps.bullish.length}`);
    lines.push(chalk.red('Bearish:') + ` ${result.fairValueGaps.bearish.length}`);
    lines.push('');
    // Equal Levels
    lines.push(chalk.blue.bold('EQUAL LEVELS'));
    lines.push(chalk.yellow('Highs:') + ` ${result.equalLevels.highs.length}`);
    lines.push(chalk.yellow('Lows:') + ` ${result.equalLevels.lows.length}`);
    lines.push('');
    // Текущая цена (вычисляем один раз для всех секций)
    const currentPrice = result.lastCandle?.close || 0;
    // Strong/Weak Levels
    if (result.strongWeakLevels) {
        lines.push(chalk.blue.bold('STRONG/WEAK LEVELS'));
        const formatDateTime = (time) => {
            if (!time)
                return 'N/A';
            const date = new Date(time);
            const isoStr = date.toISOString();
            return isoStr.slice(0, 10) + ' ' + isoStr.slice(11, 19) + ' (UTC)';
        };
        const formatDistance = (currentPrice, levelPrice) => {
            const diff = levelPrice - currentPrice;
            const percentNum = (diff / currentPrice) * 100;
            const percent = percentNum.toFixed(2);
            return `${diff > 0 ? '+' : ''}${diff.toFixed(2)} (${percentNum > 0 ? '+' : ''}${percent}%)`;
        };
        if (currentPrice) {
            lines.push(chalk.green.bold(`Current Price: ${currentPrice.toFixed(2)} ↓`));
            lines.push('');
        }
        lines.push(chalk.yellow('Strong High:') + ` ${result.strongWeakLevels.strongHigh.toFixed(2)} @ ${formatDateTime(result.strongWeakLevels.strongHighTime)}`);
        if (currentPrice) {
            lines.push(chalk.gray(`  Distance: ${formatDistance(currentPrice, result.strongWeakLevels.strongHigh)}`));
        }
        lines.push(chalk.yellow('Weak High:') + ` ${result.strongWeakLevels.weakHigh.toFixed(2)} @ ${formatDateTime(result.strongWeakLevels.weakHighTime)}`);
        if (currentPrice) {
            lines.push(chalk.gray(`  Distance: ${formatDistance(currentPrice, result.strongWeakLevels.weakHigh)}`));
        }
        lines.push(chalk.yellow('Strong Low:') + ` ${result.strongWeakLevels.strongLow.toFixed(2)} @ ${formatDateTime(result.strongWeakLevels.strongLowTime)}`);
        if (currentPrice) {
            lines.push(chalk.gray(`  Distance: ${formatDistance(currentPrice, result.strongWeakLevels.strongLow)}`));
        }
        lines.push(chalk.yellow('Weak Low:') + ` ${result.strongWeakLevels.weakLow.toFixed(2)} @ ${formatDateTime(result.strongWeakLevels.weakLowTime)}`);
        if (currentPrice) {
            lines.push(chalk.gray(`  Distance: ${formatDistance(currentPrice, result.strongWeakLevels.weakLow)}`));
        }
        lines.push('');
    }
    // Recent structures with distances
    if (result.allStructures && currentPrice) {
        const allStructures = [
            ...result.allStructures.swing.map(s => ({ ...s, label: 'SWING' })),
            ...result.allStructures.internal.map(s => ({ ...s, label: 'INTERNAL' }))
        ].sort((a, b) => b.time - a.time).slice(0, 10); // Top 10 latest
        if (allStructures.length > 0) {
            lines.push(chalk.blue.bold('RECENT STRUCTURES (Last 10)'));
            for (const struct of allStructures) {
                const diff = struct.price - currentPrice;
                const percentNum = (diff / currentPrice) * 100;
                const percent = percentNum.toFixed(2);
                const sign = diff > 0 ? '+' : '';
                const distance = `${sign}${diff.toFixed(2)} (${percentNum > 0 ? '+' : ''}${percent}%)`;
                const date = new Date(struct.time);
                const isoStr = date.toISOString();
                const dateStr = isoStr.slice(0, 10) + ' ' + isoStr.slice(11, 19);
                const typeColor = struct.type === 'BOS' ? chalk.green : chalk.yellow;
                const labelColor = struct.label === 'SWING' ? chalk.cyan : chalk.gray;
                lines.push(`${labelColor(struct.label.padEnd(8))} ${typeColor(struct.type.padEnd(5))} @ ${chalk.white(struct.price.toFixed(2))} | ${dateStr} | ${chalk.magenta(distance)}`);
            }
            lines.push('');
        }
    }
    // All local pivots (highs and lows)
    if (result.allLocalPivots && currentPrice) {
        const allPivots = [
            ...result.allLocalPivots.highs.map(h => ({ ...h, label: 'HIGH', color: chalk.green })),
            ...result.allLocalPivots.lows.map(l => ({ ...l, label: 'LOW', color: chalk.red }))
        ].sort((a, b) => b.time - a.time); // Sort by time descending (newest first)
        if (allPivots.length > 0) {
            lines.push(chalk.cyan.bold(`ALL LOCAL PIVOTS (${allPivots.length} total)`));
            lines.push(chalk.gray('High/Low | Price      | Distance        | Date'));
            lines.push(chalk.gray('-'.repeat(60)));
            for (const pivot of allPivots) {
                const diff = pivot.price - currentPrice;
                const percentNum = (diff / currentPrice) * 100;
                const percent = percentNum.toFixed(2);
                const sign = diff > 0 ? '+' : '';
                const distance = `${sign}${diff.toFixed(2)} (${percentNum > 0 ? '+' : ''}${percent}%)`;
                const date = new Date(pivot.time);
                const isoStr = date.toISOString();
                const dateStr = isoStr.slice(0, 10) + ' ' + isoStr.slice(11, 16);
                const labelStr = pivot.label === 'HIGH' ? '↑ HIGH' : '↓ LOW';
                const labelColor = pivot.label === 'HIGH' ? chalk.green : chalk.red;
                const distColor = diff > 0 ? chalk.cyan : chalk.yellow;
                lines.push(`${labelColor(labelStr.padEnd(7))} | ${chalk.white(pivot.price.toFixed(2).padStart(10))} | ${distColor(distance.padStart(15))} | ${chalk.gray(dateStr)}`);
            }
            lines.push('');
        }
    }
    lines.push(chalk.cyan('='.repeat(60)));
    return lines.join('\n');
}
/**
 * Краткий формат вывода
 */
function formatSummary(result) {
    return (chalk.cyan(`${result.symbol} ${result.interval}`) +
        ` | ` +
        chalk.yellow(`Trend: ${result.currentTrend.internal === 'bullish' ? '↑' : '↓'}INT ${result.currentTrend.swing === 'bullish' ? '↑' : '↓'}SWING`) +
        ` | ` +
        chalk.blue(`BOS: ${result.structures.swing.bullishBOS.length}↑ ${result.structures.swing.bearishBOS.length}↓`) +
        ` | ` +
        chalk.magenta(`CHoCH: ${result.structures.swing.bullishCHoCH.length}↑ ${result.structures.swing.bearishCHoCH.length}↓`) +
        ` | ` +
        chalk.green(`OB: ${result.orderBlocks.internal.length + result.orderBlocks.swing.length}`) +
        ` | ` +
        chalk.yellow(`FVG: ${result.fairValueGaps.bullish.length + result.fairValueGaps.bearish.length}`));
}
/**
 * Основная функция CLI
 */
async function main() {
    program
        .command('analyze', { isDefault: true })
        .option('-s, --symbol <symbol>', 'Торговая пара (e.g. BTCUSDT)', DEFAULT_CONFIG.symbol)
        .option('-i, --interval <interval>', 'Таймфрейм (e.g. 15m, 1h)', DEFAULT_CONFIG.interval)
        .option('-l, --limit <number>', 'Количество свечей', DEFAULT_CONFIG.limit.toString())
        .option('-o, --output <format>', 'Формат вывода: json, pretty, summary', DEFAULT_CONFIG.output)
        .option('--mode <mode>', 'historical или present', DEFAULT_CONFIG.mode)
        .option('--style <style>', 'colored или monochrome', DEFAULT_CONFIG.style)
        .option('--swing-length <number>', 'Длина для swing структур', DEFAULT_CONFIG.swingsLength.toString())
        .option('--show-internals', 'Показать internal структуры', DEFAULT_CONFIG.showInternals)
        .option('--show-structure', 'Показать swing структуры', DEFAULT_CONFIG.showStructure)
        .option('--show-swing-obs', 'Показать swing order blocks', DEFAULT_CONFIG.showSwingOrderBlocks)
        .option('--show-internal-obs', 'Показать internal order blocks', DEFAULT_CONFIG.showInternalOrderBlocks)
        .option('--internal-obs-size <number>', 'Количество internal OB', DEFAULT_CONFIG.internalOrderBlocksSize.toString())
        .option('--swing-obs-size <number>', 'Количество swing OB', DEFAULT_CONFIG.swingOrderBlocksSize.toString())
        .option('--show-equal-hl', 'Показать equal highs/lows', DEFAULT_CONFIG.showEqualHighsLows)
        .option('--equal-length <number>', 'Бары для подтверждения equal', DEFAULT_CONFIG.equalHighsLowsLength.toString())
        .option('--equal-threshold <number>', 'Порог для equal (0-0.5)', DEFAULT_CONFIG.equalHighsLowsThreshold.toString())
        .option('--show-fvg', 'Показать fair value gaps', DEFAULT_CONFIG.showFairValueGaps)
        .option('--show-zones', 'Показать premium/discount зоны', DEFAULT_CONFIG.showPremiumDiscountZones)
        .option('--chart <path>', 'Сохранить график в HTML файл')
        .action(async (options) => {
        try {
            console.log(chalk.cyan('Fetching data from Binance...'));
            // Получить данные от Binance
            const binanceClient = new BinanceClient();
            const candles = await binanceClient.getKlines(options.symbol, options.interval, parseInt(options.limit));
            if (candles.length === 0) {
                console.error(chalk.red('Error: No candles data received from Binance'));
                process.exit(1);
            }
            console.log(chalk.green(`Received ${candles.length} candles`));
            console.log(chalk.cyan('Running analysis...'));
            // Создать конфигурацию
            const config = {
                symbol: options.symbol,
                interval: options.interval,
                limit: parseInt(options.limit),
                output: options.output,
                mode: options.mode,
                style: options.style,
                swingsLength: parseInt(options.swingLength),
                showInternals: options.showInternals,
                showStructure: options.showStructure,
                showSwingOrderBlocks: options.showSwingObs,
                showInternalOrderBlocks: options.showInternalObs,
                internalOrderBlocksSize: parseInt(options.internalObsSize),
                swingOrderBlocksSize: parseInt(options.swingObsSize),
                showEqualHighsLows: options.showEqualHl,
                equalHighsLowsLength: parseInt(options.equalLength),
                equalHighsLowsThreshold: parseFloat(options.equalThreshold),
                showFairValueGaps: options.showFvg,
                showPremiumDiscountZones: options.showZones
            };
            // Запустить анализ
            const analyzer = new SmartMoneyAnalyzer(config);
            analyzer.setData(candles);
            const result = analyzer.analyze();
            // Сохранить график если требуется
            if (options.chart) {
                const { generateHtmlChart } = await import('../utils/chartGenerator.js');
                const fs = await import('fs/promises');
                const path = await import('path');
                const html = generateHtmlChart(candles, result);
                const filePath = path.resolve(options.chart);
                await fs.writeFile(filePath, html);
                console.log(chalk.green(`✓ Chart saved to: ${filePath}`));
            }
            // Вывести результат
            console.log('');
            console.log(formatResult(result, options.output));
        }
        catch (error) {
            console.error(chalk.red(`Error: ${error.message}`));
            process.exit(1);
        }
    });
    program.version('1.0.0').description('Smart Money Concepts Analyzer - Technical Analysis CLI');
    program.parse(process.argv);
    // Если нет команд - показать помощь
    if (process.argv.length === 2) {
        program.outputHelp();
    }
}
main().catch((error) => {
    console.error(chalk.red(`Fatal error: ${error.message}`));
    process.exit(1);
});
//# sourceMappingURL=index.js.map