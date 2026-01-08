import dotenv from 'dotenv';
dotenv.config();
const token = process.env.BOT_TOKEN?.trim() || '';
export const telegramConfig = {
    enabled: Boolean(token),
    token,
    parseMode: undefined
};
//# sourceMappingURL=telegram.js.map