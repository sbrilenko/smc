/**
 * Strategy Config Loader
 * Reads strategy.config.json and provides typed access
 */

import fs from 'fs'
import path from 'path'
import { StrategyConfigFile, StrategyName, RetestStrategyParams } from './types.js'

let cachedConfig: StrategyConfigFile | null = null
let cachedMtime: number = 0

function configPath(): string {
  return path.resolve(process.cwd(), 'strategy.config.json')
}

export function loadStrategyConfig(): StrategyConfigFile {
  const filePath = configPath()

  if (!fs.existsSync(filePath)) {
    console.warn('[Strategy] strategy.config.json not found, using classic')
    return {
      active: 'classic',
      strategies: {
        classic: { description: 'Default classic strategy' },
        retest: {
          description: 'Retest strategy',
          params: getDefaultRetestParams()
        }
      }
    }
  }

  const stats = fs.statSync(filePath)
  if (cachedConfig && cachedMtime === stats.mtimeMs) {
    return cachedConfig
  }

  const raw = fs.readFileSync(filePath, 'utf-8')
  const parsed = JSON.parse(raw) as StrategyConfigFile
  cachedConfig = parsed
  cachedMtime = stats.mtimeMs
  return parsed
}

export function getActiveStrategy(): StrategyName {
  const config = loadStrategyConfig()
  return config.active
}

export function getRetestParams(): RetestStrategyParams {
  const config = loadStrategyConfig()
  return config.strategies.retest?.params ?? getDefaultRetestParams()
}

export function getDefaultRetestParams(): RetestStrategyParams {
  return {
    pullbackPercent: 0.3,
    minTradeLifetimeSec: 30,
    minStopDistancePercent: 0.8,
    maxStopDistancePercent: 2.5,
    signalExpirationSec: 300,
    useLimitOrders: false
  }
}

export function isRetestStrategy(): boolean {
  return getActiveStrategy() === 'retest'
}

export function isClassicStrategy(): boolean {
  return getActiveStrategy() === 'classic'
}
