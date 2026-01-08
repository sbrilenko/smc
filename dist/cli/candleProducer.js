#!/usr/bin/env node
import { BinanceClient } from '../data/binance.js';
import { KafkaService } from '../integrations/kafkaService.js';
import { kafkaConfig } from '../config/kafka.js';
import { registerProcessHandlers, startHeartbeat } from '../utils/runtime.js';
let kafkaInstance = null;
let heartbeatHandle = null;
let scheduleHandle = null;
registerProcessHandlers('candle-producer', async () => {
    if (heartbeatHandle)
        clearInterval(heartbeatHandle);
    if (scheduleHandle)
        clearInterval(scheduleHandle);
    if (kafkaInstance) {
        await kafkaInstance.disconnect();
    }
});
function parseArgs() {
    const args = process.argv.slice(2);
    let symbol = 'BTCUSDT';
    let interval = '15m';
    let limit = 5000;
    let checkInterval = 60;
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
            limit = parseInt(args[i + 1], 10);
            i++;
        }
        else if ((args[i] === '-c' || args[i] === '--check') && args[i + 1]) {
            checkInterval = parseInt(args[i + 1], 10);
            i++;
        }
    }
    return { symbol, interval, limit, checkInterval };
}
async function publishSnapshot(kafka, symbol, interval, limit, candles) {
    const payload = {
        symbol,
        interval,
        limit,
        timestamp: Date.now(),
        candles: candles.map(c => ({
            time: c.time,
            open: c.open,
            high: c.high,
            low: c.low,
            close: c.close,
            volume: c.volume
        }))
    };
    await kafka.produce({
        topic: kafkaConfig.candleTopic,
        messages: [
            {
                key: `${symbol}-${interval}`,
                value: JSON.stringify(payload)
            }
        ]
    });
    console.log(`[${new Date().toISOString().slice(11, 19)}] Published ${candles.length} candles for ${symbol} ${interval}`);
}
async function main() {
    if (!KafkaService.isEnabled()) {
        console.error('Kafka is not configured (set KAFKA_BROKERS).');
        process.exit(1);
    }
    const { symbol, interval, limit, checkInterval } = parseArgs();
    console.log('────────────────────────────────────────────');
    console.log('  SMC Candle Producer');
    console.log('────────────────────────────────────────────');
    console.log(`Symbol: ${symbol}`);
    console.log(`Interval: ${interval}`);
    console.log(`Candles: ${limit}`);
    console.log(`Check interval: every ${checkInterval}s`);
    console.log(`Kafka topic: ${kafkaConfig.candleTopic}`);
    kafkaInstance = KafkaService.getInstance();
    const kafka = kafkaInstance;
    const binance = new BinanceClient();
    let cachedCandles = [];
    heartbeatHandle = startHeartbeat(`${symbol}-${interval}-producer`, () => `topic=${kafkaConfig.candleTopic}`, 60000);
    const loadInitialCandles = async () => {
        console.log(`[${new Date().toISOString().slice(11, 19)}] Loading ${limit} historical candles for ${symbol} ${interval}...`);
        cachedCandles = await binance.getKlinesMultiple(symbol, interval, limit);
        console.log(`  Loaded ${cachedCandles.length} candles. Publishing snapshot to ${kafkaConfig.candleTopic}...`);
        await publishSnapshot(kafka, symbol, interval, limit, cachedCandles);
    };
    const updateCandles = async () => {
        if (cachedCandles.length === 0)
            return false;
        const latestCandles = await binance.getKlines(symbol, interval, 3);
        if (!latestCandles.length)
            return false;
        const lastCached = cachedCandles[cachedCandles.length - 1];
        const newCandles = latestCandles.filter(c => c.time > lastCached.time);
        let changed = false;
        if (newCandles.length > 0) {
            cachedCandles.push(...newCandles);
            while (cachedCandles.length > limit)
                cachedCandles.shift();
            changed = true;
            console.log(`[${new Date().toISOString().slice(11, 19)}] Added ${newCandles.length} new candle${newCandles.length === 1 ? '' : 's'} for ${symbol}`);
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
                    changed = true;
                    console.log(`[${new Date().toISOString().slice(11, 19)}] Updated live ${symbol} ${interval} candle`);
                }
            }
        }
        return changed;
    };
    const produceCandles = async () => {
        try {
            if (cachedCandles.length === 0) {
                await loadInitialCandles();
                return;
            }
            const changed = await updateCandles();
            if (!changed) {
                console.log(`[${new Date().toISOString().slice(11, 19)}] No changes for ${symbol} ${interval}, Kafka publish skipped`);
                return;
            }
            await publishSnapshot(kafka, symbol, interval, limit, cachedCandles);
        }
        catch (error) {
            console.error(`Error producing candles: ${error.message}`);
        }
    };
    await loadInitialCandles();
    scheduleHandle = setInterval(produceCandles, checkInterval * 1000);
}
main().catch(err => {
    console.error(`Candle producer failed: ${err.message}`);
    process.exit(1);
});
//# sourceMappingURL=candleProducer.js.map