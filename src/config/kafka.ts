import dotenv from 'dotenv'

dotenv.config()

export interface KafkaConfig {
  enabled: boolean
  brokers: string[]
  clientId: string
  candleTopic: string
  recheckTopic: string
  orderTopic: string
  confirmedTopic: string
  protectionTopic: string
}

const brokersEnv = process.env.KAFKA_BROKERS || ''

export const kafkaConfig: KafkaConfig = {
  enabled: brokersEnv.trim().length > 0,
  brokers: brokersEnv
    .split(',')
    .map(part => part.trim())
    .filter(Boolean),
  clientId: process.env.KAFKA_CLIENT_ID || 'smc-cli',
  candleTopic: process.env.KAFKA_CANDLE_TOPIC || 'smc.candles',
  recheckTopic: process.env.KAFKA_RECHECK_TOPIC || 'smc.recheck',
  orderTopic: process.env.KAFKA_ORDER_TOPIC || 'smc.orders',
  confirmedTopic: process.env.KAFKA_CONFIRMED_TOPIC || 'smc.confirmed',
  protectionTopic: process.env.KAFKA_PROTECTION_TOPIC || 'smc.protection'
}
