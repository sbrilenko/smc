#!/usr/bin/env node
import { KafkaService } from '../integrations/kafkaService.js';
import { kafkaConfig } from '../config/kafka.js';
import { BinanceClient } from '../data/binance.js';
import { TelegramService } from '../integrations/telegramService.js';
import { registerProcessHandlers, startHeartbeat } from '../utils/runtime.js';
const WAIT_MS = 3000;
let consumerHandle = null;
let kafkaInstance = null;
let heartbeatHandle = null;
function notifyTelegram(message) {
    if (!TelegramService.isEnabled())
        return;
    TelegramService.sendMessage(message).catch(err => console.error(`Telegram notify failed: ${err.message}`));
}
registerProcessHandlers('recheck-worker', async () => {
    if (heartbeatHandle)
        clearInterval(heartbeatHandle);
    if (consumerHandle) {
        try {
            await consumerHandle.disconnect();
        }
        catch (error) {
            console.error(`Failed to disconnect recheck consumer: ${error.message}`);
        }
    }
    if (kafkaInstance) {
        await kafkaInstance.disconnect();
    }
});
async function main() {
    if (!KafkaService.isEnabled()) {
        console.error('Kafka is not configured (set KAFKA_BROKERS).');
        process.exit(1);
    }
    console.log('────────────────────────────────────────────');
    console.log('  SMC Recheck Worker');
    console.log('────────────────────────────────────────────');
    console.log(`Recheck topic: ${kafkaConfig.recheckTopic}`);
    console.log(`Order topic:   ${kafkaConfig.orderTopic}`);
    kafkaInstance = KafkaService.getInstance();
    consumerHandle = kafkaInstance.createConsumer('smc-recheck-worker');
    const producer = await kafkaInstance.getProducer();
    const binance = new BinanceClient();
    heartbeatHandle = startHeartbeat('recheck-worker', () => `topic=${kafkaConfig.recheckTopic}`, 60000);
    await consumerHandle.connect();
    await consumerHandle.subscribe({ topic: kafkaConfig.recheckTopic, fromBeginning: false });
    await consumerHandle.run({
        eachMessage: async ({ message }) => {
            if (!message.value)
                return;
            let task;
            try {
                task = JSON.parse(message.value.toString());
            }
            catch (error) {
                console.error(`Failed to parse recheck message: ${error}`);
                return;
            }
            const taskLog = `[${new Date().toISOString().slice(11, 19)}] Recheck task: ${task.symbol} ${task.interval} ${task.signal} @ ${task.price.toFixed(2)} (waiting 3s...)`;
            console.log(taskLog);
            notifyTelegram(taskLog);
            await new Promise(resolve => setTimeout(resolve, WAIT_MS));
            try {
                const spot = await binance.getCurrentPrice(task.symbol);
                const direction = decideOrder(task, spot);
                const decision = {
                    taskId: task.id,
                    symbol: task.symbol,
                    interval: task.interval,
                    direction,
                    eventPrice: task.price,
                    recheckPrice: spot,
                    signal: task.signal,
                    level: task.level,
                    decidedAt: Date.now()
                };
                await producer.send({
                    topic: kafkaConfig.orderTopic,
                    messages: [{ key: task.symbol, value: JSON.stringify(decision) }]
                });
                const stamp = new Date().toISOString().slice(11, 19);
                const diff = spot - task.price;
                const diffPercent = (diff / task.price) * 100;
                const resultLog = `[${stamp}] Recheck result for ${task.symbol} ${task.interval}: event ${task.signal} @ ${task.price.toFixed(2)}, spot ${spot.toFixed(2)} (${diff >= 0 ? '+' : ''}${diff.toFixed(2)} / ${diffPercent >= 0 ? '+' : ''}${diffPercent.toFixed(3)}%) => ${direction.toUpperCase()}`;
                console.log(resultLog);
                notifyTelegram(resultLog);
                if (direction !== 'none') {
                    const orderLog = `     ⚙ ORDER REQUIRED (${kafkaConfig.orderTopic}): ${direction.toUpperCase()} ${task.symbol} (event ${task.signal} @ ${task.price.toFixed(2)}, recheck ${spot.toFixed(2)})`;
                    console.log(orderLog);
                    notifyTelegram(orderLog);
                }
                else {
                    const noOrderLog = '     No order: condition not satisfied';
                    console.log(noOrderLog);
                    notifyTelegram(noOrderLog);
                }
            }
            catch (error) {
                console.error(`Recheck failed: ${error.message}`);
            }
        }
    });
}
function decideOrder(task, spot) {
    const momentumReference = task.currentSpot ?? task.price;
    if (task.level === 'high') {
        const passesBreak = spot > task.price;
        const rising = spot >= momentumReference;
        return passesBreak && rising ? 'buy' : 'none';
    }
    if (task.level === 'low') {
        const passesBreak = spot < task.price;
        const falling = spot <= momentumReference;
        return passesBreak && falling ? 'sell' : 'none';
    }
    return 'none';
}
main().catch(err => {
    console.error(`Recheck worker failed: ${err.message}`);
    process.exit(1);
});
//# sourceMappingURL=recheckWorker.js.map