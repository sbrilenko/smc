interface SendOptions {
    disableNotification?: boolean;
    parseMode?: 'MarkdownV2' | 'HTML' | 'Markdown';
    chatIds?: string[];
}
export declare class TelegramService {
    static isEnabled(): boolean;
    static sendMessage(text: string, options?: SendOptions): Promise<void>;
}
export {};
//# sourceMappingURL=telegramService.d.ts.map