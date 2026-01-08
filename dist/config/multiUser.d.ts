export interface BreakEvenConfig {
    enabled: boolean;
    profit: string;
    plus?: string;
}
export interface UserTradingProfile {
    id: string;
    telegramId: string;
    active: boolean;
    binanceKey: string;
    binanceSecret: string;
    trading: 'spot' | 'futures';
    leverage?: string;
    amountPerOrder: string;
    SL: string;
    TP: string;
    defensiveStrategy: boolean;
    breakEven?: BreakEvenConfig;
    feeRate?: string;
}
export interface MultiUserConfig {
    users: UserTradingProfile[];
}
export declare function loadMultiUserConfig(): MultiUserConfig;
export declare function getActiveTelegramRecipients(): string[];
//# sourceMappingURL=multiUser.d.ts.map