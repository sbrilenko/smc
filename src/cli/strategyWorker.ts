#!/usr/bin/env node

/**
 * Strategy Worker - Wrapper Entry Point
 *
 * Reads strategy.config.json and launches the appropriate strategy:
 * - "classic" -> Original protectionWorker.ts (unchanged)
 * - "retest"  -> New RetestStrategy module
 *
 * Usage:
 *   npx tsx src/cli/strategyWorker.ts
 *
 * To switch strategies, edit strategy.config.json:
 *   { "active": "classic" }  or  { "active": "retest" }
 */

import { getActiveStrategy, loadStrategyConfig } from '../strategies/strategyConfig.js'
import { registerProcessHandlers } from '../utils/runtime.js'

async function main() {
  const strategyName = getActiveStrategy()
  const config = loadStrategyConfig()

  console.log('═'.repeat(50))
  console.log(`Strategy Worker`)
  console.log(`Active strategy: ${strategyName}`)
  console.log('═'.repeat(50))

  if (strategyName === 'classic') {
    // Launch original protection worker
    console.log('[StrategyWorker] Loading classic protectionWorker...')
    await import('./protectionWorker.js')
    // protectionWorker handles its own lifecycle
  } else if (strategyName === 'retest') {
    // Launch retest strategy
    console.log('[StrategyWorker] Loading retest strategy...')
    console.log('[StrategyWorker] Params:', JSON.stringify(config.strategies.retest.params, null, 2))

    const { RetestStrategy } = await import('../strategies/retest/retestStrategy.js')
    const strategy = new RetestStrategy()

    registerProcessHandlers('strategy-worker', async () => {
      console.log('[StrategyWorker] Stopping retest strategy...')
      await strategy.stop()
    })

    await strategy.start()
  } else {
    console.error(`[StrategyWorker] Unknown strategy: ${strategyName}`)
    console.error('[StrategyWorker] Available strategies: classic, retest')
    process.exit(1)
  }
}

main().catch(err => {
  console.error(`[StrategyWorker] Fatal error: ${err.message}`)
  process.exit(1)
})
