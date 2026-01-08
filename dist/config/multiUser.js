import fs from 'fs';
import path from 'path';
let cachedConfig = null;
function multiUserConfigPath() {
    return path.resolve(process.cwd(), 'multi-user.config.json');
}
export function loadMultiUserConfig() {
    const filePath = multiUserConfigPath();
    const stats = fs.statSync(filePath);
    if (cachedConfig && cachedConfig.mtimeMs === stats.mtimeMs) {
        return cachedConfig.data;
    }
    const raw = fs.readFileSync(filePath, 'utf-8');
    const parsed = JSON.parse(raw);
    cachedConfig = {
        mtimeMs: stats.mtimeMs,
        data: parsed
    };
    return parsed;
}
export function getActiveTelegramRecipients() {
    try {
        const config = loadMultiUserConfig();
        const recipients = new Set();
        for (const user of config.users) {
            if (!user.active)
                continue;
            const chatId = (user.telegramId || '').trim();
            if (chatId.length > 0) {
                recipients.add(chatId);
            }
        }
        return Array.from(recipients);
    }
    catch (error) {
        console.warn(`[telegram] Failed to read multi-user config for recipients: ${error?.message || error}`);
        return [];
    }
}
//# sourceMappingURL=multiUser.js.map