#!/usr/bin/env node

import { spawn, ChildProcess } from 'child_process'
import fs from 'fs'
import path from 'path'
import { registerProcessHandlers, startHeartbeat } from '../utils/runtime.js'
import {
  generatePools,
  PoolConfigEntry,
  poolsDiffer,
  diffSymbols,
  getSymbolsFromPools
} from '../utils/poolGenerator.js'
import { TelegramService } from '../integrations/telegramService.js'
import { startDailyReport } from '../services/dailyReport.js'

interface ServerProfile {
  name?: string
  symbol?: string
  symbols?: string[]
  interval?: string
  limit?: number
  port?: number
  check?: number
  internalFilter?: boolean
  extraArgs?: string[]
  restartOnExit?: boolean
  producer?: boolean
  script?: string
}

interface ConfigFile {
  servers: ServerProfile[]
}

interface RunnerBinary {
  command: string
  baseArgs: string[]
}

const DEFAULT_LIMIT = 5000
const DEFAULT_INTERVAL = '15m'
const DEFAULT_CHECK = 60

function parseArgs() {
  const args = process.argv.slice(2)
  let configPath = 'multi-server.config.json'
  let workerCount = 0
  let autoRefreshMs = 0 // 0 = disabled
  let poolTop = 30
  let poolPerPool = 10
  let poolMinPrice = 0.01
  let poolStartPort = 3200
  let poolInterval = '15m'

  for (let i = 0; i < args.length; i++) {
    if ((args[i] === '-c' || args[i] === '--config') && args[i + 1]) {
      configPath = args[i + 1]
      i++
    } else if ((args[i] === '-w' || args[i] === '--workers') && args[i + 1]) {
      workerCount = Math.max(0, parseInt(args[i + 1], 10))
      i++
    } else if ((args[i] === '-r' || args[i] === '--auto-refresh') && args[i + 1]) {
      const val = args[i + 1]
      if (val.endsWith('h')) {
        autoRefreshMs = parseFloat(val) * 60 * 60 * 1000
      } else if (val.endsWith('m')) {
        autoRefreshMs = parseFloat(val) * 60 * 1000
      } else {
        autoRefreshMs = parseInt(val, 10) * 1000 // seconds by default
      }
      i++
    } else if (args[i] === '--top' && args[i + 1]) {
      poolTop = parseInt(args[i + 1], 10)
      i++
    } else if (args[i] === '--pool' && args[i + 1]) {
      poolPerPool = parseInt(args[i + 1], 10)
      i++
    } else if (args[i] === '--min-price' && args[i + 1]) {
      poolMinPrice = parseFloat(args[i + 1])
      i++
    } else if (args[i] === '--start-port' && args[i + 1]) {
      poolStartPort = parseInt(args[i + 1], 10)
      i++
    } else if ((args[i] === '-i' || args[i] === '--interval') && args[i + 1]) {
      poolInterval = args[i + 1]
      i++
    }
  }

  return {
    configPath,
    workerCount,
    autoRefreshMs,
    poolTop,
    poolPerPool,
    poolMinPrice,
    poolStartPort,
    poolInterval
  }
}

function loadConfig(filePath: string): ConfigFile {
  const absolutePath = path.isAbsolute(filePath) ? filePath : path.join(process.cwd(), filePath)
  if (!fs.existsSync(absolutePath)) {
    throw new Error(`Config file not found: ${absolutePath}`)
  }

  const content = fs.readFileSync(absolutePath, 'utf8')
  const parsed = JSON.parse(content)
  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.servers)) {
    throw new Error('Config file must contain { "servers": [ ... ] }')
  }

  return parsed as ConfigFile
}

function resolveTsxBinary(): RunnerBinary {
  const binName = process.platform === 'win32' ? 'tsx.cmd' : 'tsx'
  const tsxPath = path.join(process.cwd(), 'node_modules', '.bin', binName)
  if (fs.existsSync(tsxPath)) {
    return { command: tsxPath, baseArgs: [] }
  }

  return { command: 'npx', baseArgs: ['tsx'] }
}

function buildServerArgs(profile: ServerProfile, index: number): string[] {
  const args: string[] = []
  const limit = profile.limit ?? DEFAULT_LIMIT
  const interval = profile.interval ?? DEFAULT_INTERVAL
  const check = profile.check ?? DEFAULT_CHECK
  const port = profile.port ?? 3000 + index

  if (profile.symbols && profile.symbols.length > 0) {
    args.push('--symbols', profile.symbols.join(','))
  } else if (profile.symbol) {
    args.push('-s', profile.symbol)
  } else {
    throw new Error(`Server profile #${index} must define either "symbol" or "symbols"`)
  }
  args.push('-i', interval)
  args.push('-l', String(limit))
  args.push('-p', String(port))
  args.push('-c', String(check))

  if (profile.internalFilter) {
    args.push('--internal-filter')
  }

  if (profile.extraArgs?.length) {
    args.push(...profile.extraArgs)
  }

  return args
}

function prefixStream(stream: NodeJS.ReadableStream, label: string, isError = false) {
  let buffer = ''
  stream.on('data', chunk => {
    buffer += chunk.toString()
    const lines = buffer.split(/\r?\n/)
    buffer = lines.pop() || ''
    for (const line of lines) {
      if (line.length === 0) continue
      const prefix = isError ? `${label} !` : `${label}`
      console.log(`[${prefix}] ${line}`)
    }
  })

  stream.on('close', () => {
    if (buffer.length > 0) {
      const prefix = isError ? `${label} !` : `${label}`
      console.log(`[${prefix}] ${buffer}`)
    }
  })
}

function notifyTelegram(message: string) {
  if (!TelegramService.isEnabled()) return
  TelegramService.sendMessage(message).catch(err =>
    console.error(`[manager] Telegram notify failed: ${err.message}`)
  )
}

function formatRefreshInterval(ms: number): string {
  if (ms >= 3600000) return `${(ms / 3600000).toFixed(1)}h`
  if (ms >= 60000) return `${(ms / 60000).toFixed(0)}m`
  return `${(ms / 1000).toFixed(0)}s`
}

async function main() {
  const {
    configPath,
    workerCount,
    autoRefreshMs,
    poolTop,
    poolPerPool,
    poolMinPrice,
    poolStartPort,
    poolInterval
  } = parseArgs()

  const poolGenOptions = {
    top: poolTop,
    perPool: poolPerPool,
    minPrice: poolMinPrice,
    startPort: poolStartPort,
    interval: poolInterval
  }

  const runner = resolveTsxBinary()
  let heartbeat: NodeJS.Timeout | null = null
  let refreshHandle: NodeJS.Timeout | null = null

  // Check if config exists, if not - generate it
  const absoluteConfigPath = path.isAbsolute(configPath)
    ? configPath
    : path.join(process.cwd(), configPath)

  let config: ConfigFile
  if (!fs.existsSync(absoluteConfigPath)) {
    console.log(`Config not found, generating pools (top=${poolTop}, perPool=${poolPerPool})...`)
    const result = await generatePools(poolGenOptions)
    config = { servers: result.pools as ServerProfile[] }
    fs.writeFileSync(absoluteConfigPath, JSON.stringify(config, null, 2))
    console.log(`Generated ${config.servers.length} pools, saved to ${configPath}`)
  } else {
    config = loadConfig(configPath)
  }

  if (config.servers.length === 0) {
    console.log('No servers defined in config.')
    return
  }

  // Collect all symbols from config
  const collectSymbols = (cfg: ConfigFile) => {
    const all: string[] = []
    cfg.servers.forEach(profile => {
      if (profile.symbols) all.push(...profile.symbols)
      else if (profile.symbol) all.push(profile.symbol)
    })
    return [...new Set(all)]
  }

  let uniqueSymbols = collectSymbols(config)

  console.log('────────────────────────────────────────────')
  console.log('  Multi SMC Server Manager')
  console.log('────────────────────────────────────────────')
  console.log(`Config: ${configPath}`)
  console.log(`Pools: ${config.servers.length}, Symbols: ${uniqueSymbols.length}`)
  if (autoRefreshMs > 0) {
    console.log(`Auto-refresh: every ${formatRefreshInterval(autoRefreshMs)}`)
  }
  console.log('────────────────────────────────────────────')
  uniqueSymbols.forEach((s, i) => console.log(`  ${i + 1}. ${s}`))
  console.log('────────────────────────────────────────────')
  console.log(`Using runner: ${runner.command} ${runner.baseArgs.join(' ')}`.trim())
  console.log(`Launching ${config.servers.length} server(s) + ${workerCount} worker(s)...`)

  // Notify Telegram on startup
  const startupMsg = [
    '🚀 SMC Bot started!',
    `Symbols: ${uniqueSymbols.length}`,
    autoRefreshMs > 0 ? `Auto-refresh: ${formatRefreshInterval(autoRefreshMs)}` : '',
    '',
    `📋 List: ${uniqueSymbols.join(', ')}`,
    '',
    `Filters: USDT pairs, tickSize >= ${poolMinPrice}, no stablecoins`
  ].filter(line => line !== undefined && line !== '').join('\n')
  notifyTelegram(startupMsg)

  const children = new Map<
    ChildProcess,
    { label: string; restart?: boolean; script: string; args: string[]; type: 'pool' | 'worker' }
  >()

  heartbeat = startHeartbeat(
    'multi-server',
    () => `children=${children.size}`,
    60000
  )

  registerProcessHandlers('multi-server', async () => {
    if (heartbeat) clearInterval(heartbeat)
    if (refreshHandle) clearInterval(refreshHandle)
    console.log('\nStopping all services...')
    for (const child of children.keys()) {
      child.kill('SIGINT')
    }
  })

  const startProcess = (
    label: string,
    script: string,
    args: string[],
    restart?: boolean,
    type: 'pool' | 'worker' = 'worker'
  ) => {
    const entry = path.isAbsolute(script) ? script : path.join(process.cwd(), script)
    console.log(`[manager] starting ${label} (${script})`)
    const child = spawn(runner.command, [...runner.baseArgs, entry, ...args], {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: process.env,
      shell: process.platform === 'win32'
    })
    children.set(child, { label, restart, script, args, type })

    prefixStream(child.stdout!, label)
    prefixStream(child.stderr!, label, true)

    child.on('exit', code => {
      children.delete(child)
      console.log(`[manager] ${label} exited with code ${code ?? 0}`)
      if (restart) {
        console.log(`[manager] restarting ${label} in 3s...`)
        setTimeout(() => startProcess(label, script, args, restart), 3000)
      }
    })

    child.on('error', err => {
      console.error(`[manager] Failed to start ${label}: ${err.message}`)
    })
  }

  config.servers.forEach((profile, index) => {
    const isPool = Array.isArray(profile.symbols) && profile.symbols.length > 1
    const baseLabel =
      profile.name ||
      (isPool
        ? `${profile.symbols!.slice(0, 2).join('+')}${profile.symbols!.length > 2 ? '+…' : ''}-${
            profile.interval || DEFAULT_INTERVAL
          }`
        : `${profile.symbol || 'UNKNOWN'}-${profile.interval || DEFAULT_INTERVAL}`)
    const serverArgs = buildServerArgs(profile, index)
    const script =
      profile.script ||
      (isPool ? 'src/cli/poolServer.ts' : 'src/cli/server.ts')

    startProcess(baseLabel, script, serverArgs, profile.restartOnExit, 'pool')

    if (profile.producer && profile.symbol) {
      startProcess(
        `${baseLabel}-producer`,
        'src/cli/candleProducer.ts',
        [
          '-s',
          profile.symbol,
          '-i',
          profile.interval || DEFAULT_INTERVAL,
          '-l',
          String(profile.limit ?? DEFAULT_LIMIT),
          '-c',
          String(profile.check ?? DEFAULT_CHECK)
        ],
        false,
        'pool'
      )
    }
  })

  for (let i = 0; i < workerCount; i++) {
    startProcess(`recheck-worker-${i + 1}`, 'src/cli/recheckWorker.ts', [], true)
  }

  // Use strategyWorker which reads strategy.config.json and chooses classic/retest
  startProcess('strategy-worker', 'src/cli/strategyWorker.ts', [], true)

  // Start daily report service (works independently of strategy)
  startDailyReport()

  // Auto-refresh logic
  if (autoRefreshMs > 0) {
    const stopPoolServers = (): Promise<void> => {
      return new Promise(resolve => {
        const poolChildren = [...children.entries()].filter(([, meta]) => meta.type === 'pool')
        if (poolChildren.length === 0) {
          resolve()
          return
        }

        let remaining = poolChildren.length
        const onExit = () => {
          remaining--
          if (remaining <= 0) resolve()
        }

        for (const [child, meta] of poolChildren) {
          // Disable restart temporarily
          children.set(child, { ...meta, restart: false })
          child.once('exit', onExit)
          child.kill('SIGINT')
        }

        // Timeout fallback
        setTimeout(() => resolve(), 10000)
      })
    }

    const startPoolServers = (cfg: ConfigFile) => {
      cfg.servers.forEach((profile, index) => {
        const isPool = Array.isArray(profile.symbols) && profile.symbols.length > 1
        const baseLabel =
          profile.name ||
          (isPool
            ? `${profile.symbols!.slice(0, 2).join('+')}${profile.symbols!.length > 2 ? '+…' : ''}-${
                profile.interval || DEFAULT_INTERVAL
              }`
            : `${profile.symbol || 'UNKNOWN'}-${profile.interval || DEFAULT_INTERVAL}`)
        const serverArgs = buildServerArgs(profile, index)
        const script =
          profile.script || (isPool ? 'src/cli/poolServer.ts' : 'src/cli/server.ts')

        startProcess(baseLabel, script, serverArgs, profile.restartOnExit, 'pool')
      })
    }

    const doRefresh = async () => {
      console.log('[manager] Auto-refresh: checking for pool updates...')
      try {
        const result = await generatePools(poolGenOptions)

        const oldPools = config.servers as PoolConfigEntry[]
        const newPools = result.pools

        if (!poolsDiffer(oldPools, newPools)) {
          console.log('[manager] Auto-refresh: no changes detected')
          return
        }

        const { added, removed } = diffSymbols(oldPools, newPools)
        console.log('[manager] Auto-refresh: pools changed!')
        console.log(`  Added: ${added.length > 0 ? added.join(', ') : 'none'}`)
        console.log(`  Removed: ${removed.length > 0 ? removed.join(', ') : 'none'}`)

        // Save new config
        const configContent = JSON.stringify({ servers: newPools }, null, 2)
        fs.writeFileSync(path.resolve(process.cwd(), configPath), configContent)

        // Notify Telegram
        const allNewSymbols = getSymbolsFromPools(newPools)
        const msg = [
          '🔄 Pool list updated!',
          `Symbols: ${allNewSymbols.length}`,
          added.length > 0 ? `➕ Added: ${added.join(', ')}` : '',
          removed.length > 0 ? `➖ Removed: ${removed.join(', ')}` : '',
          '',
          `📋 Full list: ${allNewSymbols.join(', ')}`
        ].filter(line => line !== undefined && line !== '').join('\n')
        notifyTelegram(msg)

        // Restart pool servers
        console.log('[manager] Stopping pool servers...')
        await stopPoolServers()

        // Update config reference
        config = { servers: newPools as ServerProfile[] }
        uniqueSymbols = collectSymbols(config)

        console.log('[manager] Starting pool servers with new config...')
        console.log('────────────────────────────────────────────')
        console.log(`New symbols (${uniqueSymbols.length}):`)
        uniqueSymbols.forEach((s, i) => console.log(`  ${i + 1}. ${s}`))
        console.log('────────────────────────────────────────────')
        startPoolServers(config)
      } catch (error: any) {
        console.error(`[manager] Auto-refresh failed: ${error.message}`)
      }
    }

    refreshHandle = setInterval(doRefresh, autoRefreshMs)
    console.log(`[manager] Auto-refresh scheduled every ${formatRefreshInterval(autoRefreshMs)}`)
  }
}

main().catch(err => {
  console.error(`Multi-server manager failed: ${err.message}`)
  process.exit(1)
})
