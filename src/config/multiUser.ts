import fs from 'fs'
import path from 'path'

export interface BreakEvenConfig {
  enabled: boolean
  /** Шаг безубытка (например "0.6%") - при каждом достижении шага стоп подтягивается */
  step: string
  /** Явные пороги: ["0.3%", "0.6%", "1%", "1.2%", "1.5%"] - если задан, step игнорируется */
  steps?: string[]
  /** Отступ от уровня (например "0.05%" или "0.05" как абсолютное значение) */
  plus?: string
  /** @deprecated используйте step */
  profit?: string
}

export interface UserTradingProfile {
  id: string
  telegramId: string
  active: boolean
  binanceKey: string
  binanceSecret: string
  trading: 'spot' | 'futures'
  leverage?: string
  amountPerOrder: string
  SL: string
  TP: string
  defensiveStrategy: boolean
  breakEven?: BreakEvenConfig
  feeRate?: string
}

export interface MultiUserConfig {
  users: UserTradingProfile[]
}

interface CachedConfig {
  mtimeMs: number
  data: MultiUserConfig
}

let cachedConfig: CachedConfig | null = null

function multiUserConfigPath() {
  return path.resolve(process.cwd(), 'multi-user.config.json')
}

export function loadMultiUserConfig(): MultiUserConfig {
  const filePath = multiUserConfigPath()
  const stats = fs.statSync(filePath)
  if (cachedConfig && cachedConfig.mtimeMs === stats.mtimeMs) {
    return cachedConfig.data
  }

  const raw = fs.readFileSync(filePath, 'utf-8')
  const parsed = JSON.parse(raw) as MultiUserConfig
  cachedConfig = {
    mtimeMs: stats.mtimeMs,
    data: parsed
  }
  return parsed
}

export function getActiveTelegramRecipients(): string[] {
  try {
    const config = loadMultiUserConfig()
    const recipients = new Set<string>()
    for (const user of config.users) {
      if (!user.active) continue
      const chatId = (user.telegramId || '').trim()
      if (chatId.length > 0) {
        recipients.add(chatId)
      }
    }
    return Array.from(recipients)
  } catch (error: any) {
    console.warn(
      `[telegram] Failed to read multi-user config for recipients: ${error?.message || error}`
    )
    return []
  }
}
