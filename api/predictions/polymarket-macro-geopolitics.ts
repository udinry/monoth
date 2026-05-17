import type { VercelRequest, VercelResponse } from '@vercel/node'
import { cors } from '../_cors.js'
import { cached } from '../_cache.js'

const DASHBOARD_URL = 'https://polymarket.com/dashboards/macro'
const GAMMA_URL =
  'https://gamma-api.polymarket.com/events?tag_id=101253&active=true&closed=false&limit=12&order=volume&ascending=false'
const CACHE_TTL_MS = 20_000

export interface MacroGeopoliticsMarket {
  id: string
  title: string
  url: string
  imageUrl: string | null
  yesPct: number
  noPct: number
  volume: number
  volume24h: number
  liquidity: number
  updatedAt: number | null
  endDate: string | null
  bestBidPct: number | null
  bestAskPct: number | null
  oneDayPriceChangePts: number
  context: string | null
  featured: boolean
}

export interface MacroGeopoliticsResponse {
  sourceUrl: string
  fetchedAt: number
  mode: 'dashboard_html' | 'gamma_tag'
  markets: MacroGeopoliticsMarket[]
}

function num(value: unknown): number {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : 0
}

function parseEpoch(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string') {
    const parsed = Date.parse(value)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

function parseNumberArray(value: unknown): number[] {
  if (Array.isArray(value)) return value.map(num)
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value)
      return Array.isArray(parsed) ? parsed.map(num) : []
    } catch {
      return []
    }
  }
  return []
}

function clampPct(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)))
}

function normalizeEvent(event: any): MacroGeopoliticsMarket | null {
  const market = Array.isArray(event?.markets) && event.markets[0] ? event.markets[0] : null
  if (!market) return null

  const prices = parseNumberArray(market.outcomePrices)
  const yesPrice = prices[0] ?? num(market.lastTradePrice ?? event.lastTradePrice)
  const yesPct = clampPct(yesPrice * 100)
  const bestBid = market.bestBid
  const bestAsk = market.bestAsk
  const slug = String(event.slug ?? market.slug ?? event.id ?? market.id)
  const title = String(event.title ?? market.question ?? 'Unknown market')
  const oneDayPriceChangePts = Math.round(num(market.oneDayPriceChange ?? event.oneDayPriceChange) * 1000) / 10

  return {
    id: String(event.id ?? market.id ?? slug),
    title,
    url: `https://polymarket.com/event/${slug}`,
    imageUrl:
      typeof event.image === 'string'
        ? event.image
        : typeof market.image === 'string'
        ? market.image
        : typeof event.icon === 'string'
        ? event.icon
        : typeof market.icon === 'string'
        ? market.icon
        : null,
    yesPct,
    noPct: 100 - yesPct,
    volume: num(event.volume ?? market.volume),
    volume24h: num(event.volume24hr ?? market.volume24hr),
    liquidity: num(event.liquidity ?? market.liquidity),
    updatedAt: parseEpoch(market.updatedAt ?? event.updatedAt),
    endDate:
      typeof event.endDate === 'string'
        ? event.endDate
        : typeof market.endDate === 'string'
        ? market.endDate
        : null,
    bestBidPct: bestBid == null ? null : clampPct(num(bestBid) * 100),
    bestAskPct: bestAsk == null ? null : clampPct(num(bestAsk) * 100),
    oneDayPriceChangePts,
    context:
      typeof event.eventMetadata?.context_description === 'string'
        ? event.eventMetadata.context_description
        : null,
    featured: Boolean(event.featured ?? market.featured),
  }
}

function searchForMacroGeopolitics(value: unknown): any[] | null {
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = searchForMacroGeopolitics(item)
      if (found) return found
    }
    return null
  }

  if (!value || typeof value !== 'object') return null

  const obj = value as Record<string, unknown>
  const direct = obj['macro-geopolitics']
  if (Array.isArray(direct)) return direct as any[]

  for (const child of Object.values(obj)) {
    const found = searchForMacroGeopolitics(child)
    if (found) return found
  }

  return null
}

async function fetchDashboardMarkets(): Promise<MacroGeopoliticsMarket[]> {
  const response = await fetch(DASHBOARD_URL, {
    signal: AbortSignal.timeout(8_000),
    headers: {
      'User-Agent': 'Monoth/1.0 (+https://udbhav.uk/markets/dashboard)',
    },
  })
  if (!response.ok) throw new Error(`Polymarket dashboard ${response.status}`)

  const html = await response.text()
  const match = html.match(/<script[^>]*id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i)
  if (!match?.[1]) throw new Error('Polymarket dashboard payload missing')

  const payload = JSON.parse(match[1])
  const rawMarkets = searchForMacroGeopolitics(payload)
  if (!rawMarkets?.length) throw new Error('Macro geopolitics section missing')

  const markets = rawMarkets
    .map(normalizeEvent)
    .filter((item): item is MacroGeopoliticsMarket => item != null)

  if (markets.length === 0) throw new Error('Macro geopolitics section empty')
  return markets
}

async function fetchGammaMarkets(): Promise<MacroGeopoliticsMarket[]> {
  const response = await fetch(GAMMA_URL, {
    signal: AbortSignal.timeout(8_000),
    headers: {
      'User-Agent': 'Monoth/1.0 (+https://udbhav.uk/markets/dashboard)',
    },
  })
  if (!response.ok) throw new Error(`Polymarket Gamma ${response.status}`)

  const raw = await response.json()
  if (!Array.isArray(raw)) throw new Error('Gamma response malformed')

  return raw
    .map(normalizeEvent)
    .filter((item): item is MacroGeopoliticsMarket => item != null)
    .sort((a, b) => {
      if (a.featured !== b.featured) return Number(b.featured) - Number(a.featured)
      if (a.volume24h !== b.volume24h) return b.volume24h - a.volume24h
      return b.volume - a.volume
    })
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (cors(req, res)) return

  try {
    const { data, stale } = await cached<MacroGeopoliticsResponse>(
      'predictions:polymarket:macro-geopolitics:v1',
      CACHE_TTL_MS,
      async () => {
        try {
          const markets = await fetchDashboardMarkets()
          return {
            sourceUrl: DASHBOARD_URL,
            fetchedAt: Date.now(),
            mode: 'dashboard_html',
            markets: markets.slice(0, 12),
          }
        } catch {
          const markets = await fetchGammaMarkets()
          return {
            sourceUrl: DASHBOARD_URL,
            fetchedAt: Date.now(),
            mode: 'gamma_tag',
            markets: markets.slice(0, 12),
          }
        }
      }
    )

    if (stale) res.setHeader('X-Cache', 'STALE')
    res.setHeader('Cache-Control', 's-maxage=20, stale-while-revalidate=60')
    res.json(data)
  } catch {
    res.status(500).json({ error: 'Failed to fetch Polymarket geopolitics markets' })
  }
}
