export interface KafkaConfig {
    enabled: boolean;
    brokers: string[];
    clientId: string;
    candleTopic: string;
    recheckTopic: string;
    orderTopic: string;
    confirmedTopic: string;
    protectionTopic: string;
}
export declare const kafkaConfig: KafkaConfig;
//# sourceMappingURL=kafka.d.ts.map