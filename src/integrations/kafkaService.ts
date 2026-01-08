import { Kafka, Producer, Consumer, RecordMetadata, Partitioners } from 'kafkajs'
import { kafkaConfig } from '../config/kafka.js'

interface ProduceOptions {
  topic: string
  messages: { key?: string; value: string }[]
}

export class KafkaService {
  private static instance: KafkaService | null = null
  private kafka: Kafka
  private producer: Producer | null = null
  private connecting: Promise<void> | null = null
  private static readonly MAX_PRODUCE_RETRIES = 3

  private constructor() {
    this.kafka = new Kafka({
      clientId: kafkaConfig.clientId,
      brokers: kafkaConfig.brokers
    })
  }

  static isEnabled(): boolean {
    return kafkaConfig.enabled && kafkaConfig.brokers.length > 0
  }

  static getInstance(): KafkaService | null {
    if (!KafkaService.isEnabled()) return null
    if (!KafkaService.instance) {
      KafkaService.instance = new KafkaService()
    }
    return KafkaService.instance
  }

  async getProducer(): Promise<Producer> {
    if (this.producer && !this.connecting) {
      return this.producer
    }

    if (!this.producer && !this.connecting) {
      this.producer = this.kafka.producer({
        createPartitioner: Partitioners.LegacyPartitioner
      })
      this.connecting = this.producer
        .connect()
        .catch(err => {
          // Connection failed, ensure we clean up so that next attempt can recreate
          this.producer = null
          throw err
        })
        .finally(() => {
          this.connecting = null
        })
    }

    if (this.connecting) {
      await this.connecting
    }

    if (!this.producer) {
      throw new Error('Kafka producer unavailable after connect attempt')
    }

    return this.producer
  }

  private async resetProducer() {
    if (this.producer) {
      try {
        await this.producer.disconnect()
      } catch (err) {
        console.warn(`Kafka producer disconnect error: ${(err as Error).message}`)
      }
    }
    this.producer = null
    this.connecting = null
  }

  async produce(options: ProduceOptions): Promise<RecordMetadata[]> {
    for (let attempt = 1; attempt <= KafkaService.MAX_PRODUCE_RETRIES; attempt++) {
      try {
        const producer = await this.getProducer()
        return await producer.send(options)
      } catch (error: any) {
        const msg = error?.message || ''
        const isDisconnected =
          msg.includes('producer is disconnected') || msg.includes('disconnected before a response')
        const shouldRetry = isDisconnected || Boolean(error?.retriable)

        if (shouldRetry && attempt < KafkaService.MAX_PRODUCE_RETRIES) {
          const waitMs = 300 * attempt
          if (isDisconnected) {
            console.warn('Kafka producer disconnected, reconnecting...')
            await this.resetProducer()
          } else {
            console.warn(`Kafka producer send failed (retryable): ${msg || error}. Retrying...`)
          }
          await new Promise(resolve => setTimeout(resolve, waitMs))
          continue
        }

        throw error
      }
    }

    throw new Error('Kafka producer retry loop exhausted')
  }

  createConsumer(groupId: string): Consumer {
    return this.kafka.consumer({ groupId })
  }

  async disconnect() {
    if (this.connecting) {
      await this.connecting
    }
    await this.resetProducer()
  }
}
