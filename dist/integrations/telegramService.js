import axios from 'axios';
import { telegramConfig } from '../config/telegram.js';
import { getActiveTelegramRecipients } from '../config/multiUser.js';
export class TelegramService {
    static isEnabled() {
        return telegramConfig.enabled;
    }
    static async sendMessage(text, options = {}) {
        if (!TelegramService.isEnabled())
            return;
        const baseUrl = `https://api.telegram.org/bot${telegramConfig.token}`;
        const payload = {
            text,
            parse_mode: options.parseMode || telegramConfig.parseMode,
            disable_notification: options.disableNotification ?? false
        };
        const recipients = options.chatIds && options.chatIds.length > 0
            ? options.chatIds
            : getActiveTelegramRecipients();
        if (recipients.length === 0) {
            console.warn('[telegram] No active telegram recipients found, skipping broadcast.');
            return;
        }
        await Promise.all(recipients.map(async (chatId) => {
            try {
                await axios.post(`${baseUrl}/sendMessage`, {
                    chat_id: chatId,
                    ...payload
                });
            }
            catch (error) {
                const msg = error?.response?.data?.description || error?.message || 'Unknown error';
                console.error(`Telegram send failed for chat ${chatId}: ${msg}`);
            }
        }));
    }
}
//# sourceMappingURL=telegramService.js.map