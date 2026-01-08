import { UserTradingProfile } from '../config/multiUser.js';
interface GuardParams {
    profile: UserTradingProfile;
    quoteBalance: number;
    price?: number | null;
    minProfitUsd?: number;
    referencePercent?: number;
    tradingMode?: 'spot' | 'futures';
}
interface GuardResult {
    skip: boolean;
    reason?: string;
    potentialProfit?: number;
    grossProfit?: number;
    feeCost?: number;
    netProfit?: number;
}
export declare function evaluateMinProfitGuard(params: GuardParams): GuardResult;
export {};
//# sourceMappingURL=minProfitGuard.d.ts.map