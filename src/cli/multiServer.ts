#!/usr/bin/env node

import { spawn, ChildProcess } from 'child_process'
import fs from 'fs'
import path from 'path'
import { registerProcessHandlers, startHeartbeat } from '../utils/runtime.js'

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

  for (let i = 0; i < args.length; i++) {
    if ((args[i] === '-c' || args[i] === '--config') && args[i + 1]) {
      configPath = args[i + 1]
      i++
    } else if ((args[i] === '-w' || args[i] === '--workers') && args[i + 1]) {
      workerCount = Math.max(0, parseInt(args[i + 1], 10))
      i++
    }
  }

  return { configPath, workerCount }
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

async function main() {
  const { configPath, workerCount } = parseArgs()
  const config = loadConfig(configPath)
  const runner = resolveTsxBinary()
  let heartbeat: NodeJS.Timeout | null = null

  if (config.servers.length === 0) {
    console.log('No servers defined in config.')
    return
  }

  console.log('────────────────────────────────────────────')
  console.log('  Multi SMC Server Manager')
  console.log('────────────────────────────────────────────')
  console.log(`Config: ${configPath}`)
  console.log(`Using runner: ${runner.command} ${runner.baseArgs.join(' ')}`.trim())
  console.log(`Launching ${config.servers.length} server(s) + ${workerCount} worker(s)...`)

  const children = new Map<
    ChildProcess,
    { label: string; restart?: boolean; script: string; args: string[] }
  >()

  heartbeat = startHeartbeat(
    'multi-server',
    () => `children=${children.size}`,
    60000
  )

  registerProcessHandlers('multi-server', async () => {
    if (heartbeat) {
      clearInterval(heartbeat)
    }
    console.log('\nStopping all services...')
    for (const child of children.keys()) {
      child.kill('SIGINT')
    }
  })

  const startProcess = (
    label: string,
    script: string,
    args: string[],
    restart?: boolean
  ) => {
    const entry = path.isAbsolute(script) ? script : path.join(process.cwd(), script)
    console.log(`[manager] starting ${label} (${script})`)
    const child = spawn(runner.command, [...runner.baseArgs, entry, ...args], {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: process.env,
      shell: process.platform === 'win32'
    })
    children.set(child, { label, restart, script, args })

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

    startProcess(baseLabel, script, serverArgs, profile.restartOnExit)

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
        ]
      )
    }
  })

  for (let i = 0; i < workerCount; i++) {
    startProcess(`recheck-worker-${i + 1}`, 'src/cli/recheckWorker.ts', [], true)
  }

  startProcess('protection-worker', 'src/cli/protectionWorker.ts', [], true)
}

main().catch(err => {
  console.error(`Multi-server manager failed: ${err.message}`)
  process.exit(1)
})
