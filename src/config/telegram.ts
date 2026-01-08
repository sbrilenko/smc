import dotenv from 'dotenv'

dotenv.config()

export interface TelegramConfig {
  enabled: boolean
  token: string
  parseMode?: 'MarkdownV2' | 'HTML' | 'Markdown'
}

const token = process.env.BOT_TOKEN?.trim() || ''

export const telegramConfig: TelegramConfig = {
  enabled: Boolean(token),
  token,
  parseMode: undefined
}
