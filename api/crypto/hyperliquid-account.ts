import type { VercelRequest, VercelResponse } from '@vercel/node'
import { cached } from '../_cache.js'
import { cors } from '../_cors.js'

const DEFAULT_ACCOUNT = '0x70C780d4e1497598eEB0ae54CCA6011CD55FF89D'
const ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/
const HYPERLIQUID_INFO_URL = 'https://api.hyperliquid.xyz/info'
const STABLE_COINS = new Set(['USDC', 'USDE', 'USDH', 'USDT0'])
const LIVE_CACHE_MS = 4_000
const DEX_CACHE_MS = 3_600_000

type JsonRecord = Record<string, unknown>

interface HyperliquidPosition {
  coin: string
  side: 'Long' | 'Short'
  size: number
  entryPx: number | null
  markPx: number | null
  leverageLabel: string
  notional: number
  marginUsed: number
  liquidationPx: number | null
  unrealizedPnl: number
  roe: number
}

interface HyperliquidTrade {
  coin: string
  direction: string
  time: number
  size: number
  avgPx: number | null
  closedPnl: number
  fee: number
  fillCount: number
}

interface HyperliquidAccountPayload {
  address: string
  updatedAt: number
  account: {
    portfolioValue: number
    accountValue: number
    marginUsed: number
    availableBalance: number
    totalNotional: number
    withdrawable: number
    openCount: number
    openUnrealizedPnl: number
    recentCloseCount: number
    recentRealizedPnl: number
  }
  positions: HyperliquidPosition[]
  closedTrades: HyperliquidTrade[]
}

interface HyperliquidDex {
  name: string
}

interface SpotBalance {
  coin: string
  token: number
  total: string
}

function asRecord(value: unknown): JsonRecord | null {
  return typeof value === 'object' && value !== null ? (value as JsonRecord) : null
}

function asNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string') {
    const normalized = Number(value.replace(/,/g, ''))
    return Number.isFinite(normalized) ? normalized : null
  }
  return null
}

function asString(value: unknown): string | null {
  return typeof value === 'string' ? value : null
}

function readPerpDexNames(rawDexs: unknown): string[] {
  if (!Array.isArray(rawDexs)) return ['']

  const names = rawDexs.flatMap((entry) => {
    if (entry == null) return ['']
    const dex = asRecord(entry)
    const name = asString(dex?.name)
    return name ? [name] : []
  })

  return [...new Set(names.length ? names : [''])]
}

function summarizeSpotState(rawSpotState: unknown): { portfolioValue: number; availableBalance: number } {
  const spotState = asRecord(rawSpotState)
  const balances = Array.isArray(spotState?.balances) ? spotState.balances : []
  const stableTokens = new Set<number>()
  let portfolioValue = 0

  for (const item of balances) {
    const balance = asRecord(item)
    if (!balance) continue
    const coin = asString(balance.coin) ?? ''
    if (!STABLE_COINS.has(coin)) continue
    const token = asNumber(balance.token)
    if (token != null) stableTokens.add(token)
    portfolioValue += asNumber(balance.total) ?? 0
  }

  const availableEntries = Array.isArray(spotState?.tokenToAvailableAfterMaintenance)
    ? spotState.tokenToAvailableAfterMaintenance
    : []
  const availableBalance = availableEntries.reduce((sum, entry) => {
    if (!Array.isArray(entry) || entry.length < 2) return sum
    const token = asNumber(entry[0])
    if (token == null || !stableTokens.has(token)) return sum
    return sum + (asNumber(entry[1]) ?? 0)
  }, 0)

  return { portfolioValue, availableBalance }
}

function readAddress(req: VercelRequest): string {
  const raw = Array.isArray(req.query.address) ? req.query.address[0] : req.query.address
  if (typeof raw === 'string' && ADDRESS_RE.test(raw)) return raw
  return DEFAULT_ACCOUNT
}

async function postInfo<T>(payload: JsonRecord): Promise<T> {
  const response = await fetch(HYPERLIQUID_INFO_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(10_000),
  })

  if (!response.ok) {
    throw new Error(`Hyperliquid info request failed with status ${response.status}`)
  }

  return response.json() as Promise<T>
}

function normalizePositions(rawStates: unknown[]): HyperliquidPosition[] {
  const positions = rawStates.flatMap((rawState) => {
    const state = asRecord(rawState)
    const rawPositions = state?.assetPositions
    if (!Array.isArray(rawPositions)) return []

    return rawPositions.flatMap((entry) => {
      const position = asRecord(asRecord(entry)?.position)
      if (!position) return []

      const signedSize = asNumber(position.szi)
      if (!signedSize) return []

      const notional = Math.abs(asNumber(position.positionValue) ?? 0)
      const leverage = asRecord(position.leverage)
      const leverageValue = asString(leverage?.value) ?? String(leverage?.value ?? '')
      const leverageType = asString(leverage?.type) ?? 'cross'

      return [{
        coin: asString(position.coin) ?? 'Unknown',
        side: signedSize > 0 ? 'Long' : 'Short',
        size: Math.abs(signedSize),
        entryPx: asNumber(position.entryPx),
        markPx: notional > 0 ? notional / Math.abs(signedSize) : null,
        leverageLabel: leverageValue ? `${leverageValue}x ${leverageType}` : leverageType,
        notional,
        marginUsed: asNumber(position.marginUsed) ?? 0,
        liquidationPx: asNumber(position.liquidationPx),
        unrealizedPnl: asNumber(position.unrealizedPnl) ?? 0,
        roe: (asNumber(position.returnOnEquity) ?? 0) * 100,
      }]
    })
  })

  return positions.sort((a, b) => b.notional - a.notional)
}

function isCloseFill(fill: JsonRecord): boolean {
  const direction = (asString(fill.dir) ?? '').toLowerCase()
  const closedPnl = asNumber(fill.closedPnl) ?? 0
  return direction.includes('close') || direction.includes('>') || Math.abs(closedPnl) > 0
}

function normalizeClosedTrades(rawFills: unknown): HyperliquidTrade[] {
  if (!Array.isArray(rawFills)) return []

  const grouped = new Map<string, HyperliquidTrade & { notional: number }>()

  for (const item of rawFills) {
    const fill = asRecord(item)
    if (!fill || !isCloseFill(fill)) continue

    const coin = asString(fill.coin) ?? 'Unknown'
    const direction = asString(fill.dir) ?? 'Close'
    const hash = asString(fill.hash) ?? ''
    const oid = asString(fill.oid) ?? String(fill.oid ?? '')
    const key = `${hash}:${oid}:${coin}:${direction}`
    const size = Math.abs(asNumber(fill.sz) ?? 0)
    const price = asNumber(fill.px) ?? 0
    const time = asNumber(fill.time) ?? 0

    const current = grouped.get(key) ?? {
      coin,
      direction,
      time,
      size: 0,
      avgPx: null,
      closedPnl: 0,
      fee: 0,
      fillCount: 0,
      notional: 0,
    }

    current.time = Math.max(current.time, time)
    current.size += size
    current.closedPnl += asNumber(fill.closedPnl) ?? 0
    current.fee += asNumber(fill.fee) ?? 0
    current.fillCount += 1
    current.notional += size * price
    grouped.set(key, current)
  }

  return [...grouped.values()]
    .map(({ notional, size, ...trade }) => ({
      ...trade,
      avgPx: size > 0 ? notional / size : null,
      size,
    }))
    .sort((a, b) => b.time - a.time)
}

function buildPayload(address: string, rawStates: unknown[], rawFills: unknown, rawSpotState: unknown): HyperliquidAccountPayload {
  const positions = normalizePositions(rawStates)
  const closedTrades = normalizeClosedTrades(rawFills)
  const spotSummary = summarizeSpotState(rawSpotState)
  const account = rawStates.reduce(
    (totals, rawState) => {
      const state = asRecord(rawState)
      const summary = asRecord(state?.marginSummary)
      totals.accountValue += asNumber(summary?.accountValue) ?? 0
      totals.marginUsed += asNumber(summary?.totalMarginUsed) ?? 0
      totals.totalNotional += asNumber(summary?.totalNtlPos) ?? 0
      totals.withdrawable += asNumber(state?.withdrawable) ?? 0
      return totals
    },
    {
      accountValue: 0,
      marginUsed: 0,
      totalNotional: 0,
      withdrawable: 0,
    },
  )

  return {
    address,
    updatedAt: Date.now(),
    account: {
      portfolioValue: spotSummary.portfolioValue || account.accountValue,
      accountValue: spotSummary.portfolioValue || account.accountValue,
      marginUsed: account.marginUsed,
      availableBalance: spotSummary.availableBalance,
      totalNotional: account.totalNotional,
      withdrawable: account.withdrawable,
      openCount: positions.length,
      openUnrealizedPnl: positions.reduce((sum, position) => sum + position.unrealizedPnl, 0),
      recentCloseCount: closedTrades.length,
      recentRealizedPnl: closedTrades.reduce((sum, trade) => sum + trade.closedPnl, 0),
    },
    positions,
    closedTrades,
  }
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (cors(req, res)) return

  const rawAddress = Array.isArray(req.query.address) ? req.query.address[0] : req.query.address
  if (typeof rawAddress === 'string' && !ADDRESS_RE.test(rawAddress)) {
    res.status(400).json({ error: 'Invalid Hyperliquid address' })
    return
  }

  const address = readAddress(req)

  try {
    const { data, stale } = await cached(`hyperliquid-account:${address.toLowerCase()}`, LIVE_CACHE_MS, async () => {
      const { data: cachedDexs } = await cached('hyperliquid-perp-dexs', DEX_CACHE_MS, async () =>
        postInfo<Array<HyperliquidDex | null>>({ type: 'perpDexs' })
      )
      const dexNames = readPerpDexNames(cachedDexs)
      const [rawStates, rawFills, rawSpotState] = await Promise.all([
        Promise.all(
          dexNames.map((dex) => postInfo<JsonRecord>({ type: 'clearinghouseState', user: address, dex }))
        ),
        postInfo<unknown[]>({ type: 'userFills', user: address }),
        postInfo<JsonRecord>({ type: 'spotClearinghouseState', user: address }),
      ])
      return buildPayload(address, rawStates, rawFills, rawSpotState)
    })

    if (stale) res.setHeader('X-Cache', 'STALE')
    res.setHeader('Cache-Control', 's-maxage=4, stale-while-revalidate=8')
    res.json(data)
  } catch {
    res.status(500).json({ error: 'Failed to fetch Hyperliquid account data' })
  }
}
