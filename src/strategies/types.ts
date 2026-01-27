/**
 * Strategy Module Types
 * Shared types for all strategies
 */

export type StrategyName = 'classic' | 'retest'

export interface ClassicStrategyConfig {
  description: string
}

export interface RetestStrategyParams {
  /** Minimum pullback from impulse before entry (0.3 = 30%) */
  pullbackPercent: number
  /** Minimum seconds before allowing reversal close */
  minTradeLifetimeSec: number
  /** Minimum stop distance to accept entry (0.8 = 0.8%) */
  minStopDistancePercent: number
  /** Maximum stop distance to accept entry (2.5 = 2.5%) */
  maxStopDistancePercent: number
  /** How long signal stays valid waiting for retest (seconds) */
  signalExpirationSec: number
  /** Use limit orders instead of market for entry */
  useLimitOrders: boolean
}

export interface RetestStrategyConfig {
  description: string
  params: RetestStrategyParams
}

export interface StrategyConfigFile {
  active: StrategyName
  strategies: {
    classic: ClassicStrategyConfig
    retest: RetestStrategyConfig
  }
}

export interface IStrategy {
  name: StrategyName
  start(): Promise<void>
  stop(): Promise<void>
}
