import WebSocket from 'ws'

import { BinanceGateway } from '../integrations/binanceGateway.js'

export interface BinanceUserStreamOptions {
  gateway: BinanceGateway
  tradingMode: 'spot' | 'futures'
  onEvent: (payload: any) => void
  reconnectDelayMs?: number
}

export class BinanceUserDataStream {
  private options: BinanceUserStreamOptions
  private ws: WebSocket | null = null
  private reconnectTimeout: NodeJS.Timeout | null = null
  private keepAliveHandle: NodeJS.Timeout | null = null
  private closedManually = false
  private listenKey: string | null = null

  constructor(options: BinanceUserStreamOptions) {
    this.options = options
    this.connect()
  }

  private buildUrl() {
    if (!this.listenKey) return null
    return this.options.tradingMode === 'futures'
      ? `wss://fstream.binance.com/ws/${this.listenKey}`
      : `wss://stream.binance.com:9443/ws/${this.listenKey}`
  }

  private async connect() {
    if (this.ws) {
      this.ws.removeAllListeners()
      this.ws = null
    }
    this.closedManually = false

    try {
      this.listenKey = await this.options.gateway.createUserDataStream()
    } catch (error: any) {
      console.error(`[user-stream] failed to create listenKey: ${error.message}`)
      this.scheduleReconnect()
      return
    }

    const url = this.buildUrl()
    if (!url) {
      this.scheduleReconnect()
      return
    }

    this.ws = new WebSocket(url)

    this.ws.on('open', () => {
      console.log(`[user-stream] Connected (${this.options.tradingMode})`)
      this.startKeepAlive()
    })

    this.ws.on('message', (raw: WebSocket.RawData) => {
      try {
        const payload = JSON.parse(raw.toString())
        this.options.onEvent(payload)
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        console.error(`[user-stream] Failed to parse message: ${message}`)
      }
    })

    this.ws.on('ping', () => {
      this.ws?.pong()
    })

    this.ws.on('close', () => {
      this.ws = null
      if (this.closedManually) {
        return
      }
      this.scheduleReconnect()
    })

    this.ws.on('error', (error: Error) => {
      console.error(`[user-stream] WebSocket error: ${error.message}`)
      try {
        this.ws?.close()
      } catch {
        // ignore
      }
    })
  }

  private scheduleReconnect() {
    const delay = this.options.reconnectDelayMs ?? 3000
    console.warn(`[user-stream] Connection closed. Reconnecting in ${delay}ms...`)
    if (this.reconnectTimeout) {
      clearTimeout(this.reconnectTimeout)
    }
    this.reconnectTimeout = setTimeout(() => this.connect(), delay)
  }

  private startKeepAlive() {
    if (this.keepAliveHandle) {
      clearInterval(this.keepAliveHandle)
    }
    this.keepAliveHandle = setInterval(async () => {
      if (!this.listenKey) return
      try {
        await this.options.gateway.keepAliveUserDataStream(this.listenKey)
      } catch (error: any) {
        const binanceError = error?.response?.data
        const details = binanceError ? JSON.stringify(binanceError) : error.message
        console.warn(`[user-stream] keepalive failed: ${details}`)
        // If listenKey expired, reconnect
        if (binanceError?.code === -1125 || binanceError?.code === -2014) {
          console.log('[user-stream] listenKey expired, reconnecting...')
          this.scheduleReconnect()
        }
      }
    }, 30 * 60 * 1000)
  }

  async close() {
    this.closedManually = true
    if (this.reconnectTimeout) {
      clearTimeout(this.reconnectTimeout)
      this.reconnectTimeout = null
    }
    if (this.keepAliveHandle) {
      clearInterval(this.keepAliveHandle)
      this.keepAliveHandle = null
    }
    if (this.ws) {
      this.ws.close()
      this.ws.removeAllListeners()
      this.ws = null
    }
    if (this.listenKey) {
      try {
        await this.options.gateway.closeUserDataStream(this.listenKey)
      } catch (error: any) {
        console.warn(`[user-stream] close listenKey failed: ${error.message}`)
      }
      this.listenKey = null
    }
  }
}
