import { UserTradingProfile } from '../config/multiUser.js'

interface AmountDescriptor {
  type: 'percent' | 'absolute'
  value: number
}

interface GuardParams {
  profile: UserTradingProfile
  quoteBalance: number
  price?: number | null
  minProfitUsd?: number
  referencePercent?: number
  tradingMode?: 'spot' | 'futures'
}

interface GuardResult {
  skip: boolean
  reason?: string
  potentialProfit?: number
  grossProfit?: number
  feeCost?: number
  netProfit?: number
}

const DEFAULT_PROFIT_PERCENT =
  Number(process.env.MIN_PROFIT_GUARD_PERCENT || '1') / 100
const DEFAULT_MIN_PROFIT_USD = Number(process.env.MIN_PROFIT_GUARD_AMOUNT || '0.1')
const FEE_BUFFER = Number(process.env.MIN_PROFIT_GUARD_FEE || '0.001')
const SPOT_FALLBACK_MIN = Number(process.env.MIN_PROFIT_SPOT_MIN || '100')
const DEFAULT_FEE_RATE = Number(process.env.MIN_PROFIT_FEE_RATE || '0.001')

function parseAmountDescriptor(source: string): AmountDescriptor {
  const trimmed = (source || '').trim()
  if (trimmed.endsWith('%')) {
    const numeric = Number(trimmed.replace('%', ''))
    return { type: 'percent', value: numeric / 100 }
  }
  return { type: 'absolute', value: Number(trimmed || 0) }
}

function resolveFeeRate(profile: UserTradingProfile) {
  const raw = (profile.feeRate || '').trim()
  if (!raw) {
    return DEFAULT_FEE_RATE
  }
  const numeric = Number(raw)
  if (!Number.isFinite(numeric) || numeric < 0) {
    return DEFAULT_FEE_RATE
  }
  return Math.min(numeric, 0.02)
}

export function evaluateMinProfitGuard(params: GuardParams): GuardResult {
  const price = params.price ?? 0
  if (price <= 0) {
    return { skip: false }
  }
  const balance = params.quoteBalance
  if (!Number.isFinite(balance) || balance <= 0) {
    return { skip: true, reason: 'Quote balance is zero' }
  }
  const tradingMode = params.tradingMode || (params.profile.trading as 'spot' | 'futures')
  const descriptor = parseAmountDescriptor(params.profile.amountPerOrder || '0')
  let allocation =
    descriptor.type === 'percent' ? balance * descriptor.value : descriptor.value
  if (!Number.isFinite(allocation) || allocation <= 0) {
    allocation = balance
  }
  const fallbackMin = tradingMode === 'futures' ? 0 : SPOT_FALLBACK_MIN
  if (balance < fallbackMin) {
    allocation = balance
  }
  const feeReserve = balance * FEE_BUFFER
  const balanceAfterFee = Math.max(balance - feeReserve, 0)
  allocation = Math.max(Math.min(allocation, balanceAfterFee), 0)

  const referencePercent =
    params.referencePercent ?? DEFAULT_PROFIT_PERCENT ?? 0.01
  const minProfitUsd = params.minProfitUsd ?? DEFAULT_MIN_PROFIT_USD
  const feeRate = resolveFeeRate(params.profile)

  if (referencePercent <= 0) {
    return { skip: false }
  }
  const grossProfit = allocation * referencePercent
  const feeCost = Math.max(allocation * feeRate * 2, 0)
  const netProfit = grossProfit - feeCost
  if (netProfit < minProfitUsd) {
    return {
      skip: true,
      reason: `Net ${referencePercent * 100}% gain ${netProfit.toFixed(4)} < ${minProfitUsd} (gross ${grossProfit.toFixed(
        4
      )}, fees ${feeCost.toFixed(4)})`,
      potentialProfit: netProfit,
      grossProfit,
      feeCost,
      netProfit
    }
  }
  return {
    skip: false,
    potentialProfit: netProfit,
    grossProfit,
    feeCost,
    netProfit
  }
}
