import { Producer, Consumer, RecordMetadata } from 'kafkajs';
interface ProduceOptions {
    topic: string;
    messages: {
        key?: string;
        value: string;
    }[];
}
export declare class KafkaService {
    private static instance;
    private kafka;
    private producer;
    private connecting;
    private static readonly MAX_PRODUCE_RETRIES;
    private constructor();
    static isEnabled(): boolean;
    static getInstance(): KafkaService | null;
    getProducer(): Promise<Producer>;
    private resetProducer;
    produce(options: ProduceOptions): Promise<RecordMetadata[]>;
    createConsumer(groupId: string): Consumer;
    disconnect(): Promise<void>;
}
export {};
//# sourceMappingURL=kafkaService.d.ts.map