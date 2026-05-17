import { useCallback, useEffect, useMemo, useState } from 'react'
import { FlashValue, PanelWrapper, useIsExpanded, usePanelId } from '@/components/layout/PanelWrapper'
import { usePolling } from '@/hooks/use-polling'
import { fmtDolVol, relTime } from '@/lib/panel-utils'
import { useSpanStore } from '@/stores/span-store'

interface GeoOddsMarket {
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

interface GeoOddsData {
  sourceUrl: string
  fetchedAt: number
  mode: 'dashboard_html' | 'gamma_tag'
  markets: GeoOddsMarket[]
}

function trimText(value: string, limit: number): string {
  if (value.length <= limit) return value
  return `${value.slice(0, Math.max(0, limit - 1)).trimEnd()}...`
}

function shortDate(value: string | null): string {
  if (!value) return 'Open'
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) return 'Open'
  return parsed.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

function formatPts(value: number): string {
  if (Math.abs(value) < 0.05) return 'Flat'
  const digits = Math.abs(value) >= 10 ? 0 : 1
  return `${value > 0 ? '+' : ''}${value.toFixed(digits)} pts`
}

function moveTone(change: number) {
  if (change >= 0.5) {
    return {
      card: 'border-emerald-500/25',
      badge: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300',
    }
  }
  if (change <= -0.5) {
    return {
      card: 'border-rose-500/25',
      badge: 'border-rose-500/30 bg-rose-500/10 text-rose-300',
    }
  }
  return {
    card: 'border-border/25',
    badge: 'border-border/30 bg-muted/20 text-muted-foreground',
  }
}

function gaugeColor(value: number): string {
  if (value >= 66) return '#34d399'
  if (value >= 33) return '#f59e0b'
  return '#fb7185'
}

function summarizeMarkets(markets: GeoOddsMarket[], roomy: boolean) {
  const total24h = markets.reduce((sum, market) => sum + market.volume24h, 0)
  const topMover = [...markets].sort((a, b) => Math.abs(b.oneDayPriceChangePts) - Math.abs(a.oneDayPriceChangePts))[0] ?? null
  const mostActive = [...markets].sort((a, b) => b.volume24h - a.volume24h)[0] ?? null

  if (topMover && Math.abs(topMover.oneDayPriceChangePts) >= 0.4) {
    return {
      label: 'Top mover',
      headline: `${trimText(topMover.title, roomy ? 112 : 76)} ${formatPts(topMover.oneDayPriceChangePts)} today.`,
      detail: `${topMover.yesPct}% chance • ${fmtDolVol(topMover.volume24h)} 24h • ${topMover.updatedAt ? `updated ${relTime(topMover.updatedAt)}` : 'live'}`,
    }
  }

  if (mostActive) {
    return {
      label: 'Most active',
      headline: `${trimText(mostActive.title, roomy ? 112 : 76)} is leading flow right now.`,
      detail: `${mostActive.yesPct}% chance • ${fmtDolVol(total24h)} total 24h • ${markets.length} live`,
    }
  }

  return {
    label: 'Waiting',
    headline: 'Waiting for Polymarket macro geopolitics to load.',
    detail: 'No active markets in memory yet.',
  }
}

function ChanceGauge({ value, compact }: { value: number; compact: boolean }) {
  const radius = compact ? 39 : 44
  const cx = 60
  const cy = compact ? 56 : 58
  const length = Math.PI * radius
  const progress = (Math.max(0, Math.min(value, 100)) / 100) * length
  const path = `M ${cx - radius} ${cy} A ${radius} ${radius} 0 0 1 ${cx + radius} ${cy}`
  const accent = gaugeColor(value)

  return (
    <div className={`relative ${compact ? 'mt-2 h-[4.5rem]' : 'mt-2 h-[5rem]'}`}>
      <svg viewBox="0 0 120 72" className="absolute inset-0 h-full w-full" aria-hidden>
        <path
          d={path}
          fill="none"
          stroke="rgba(243, 237, 226, 0.88)"
          strokeWidth={compact ? 11 : 12}
          strokeLinecap="round"
        />
        <path
          d={path}
          fill="none"
          stroke={accent}
          strokeWidth={compact ? 11 : 12}
          strokeLinecap="round"
          strokeDasharray={`${progress} ${length}`}
        />
      </svg>

      <div className="absolute inset-x-0 bottom-1 flex flex-col items-center">
        <div className={`${compact ? 'text-[28px]' : 'text-[32px]'} font-semibold leading-none text-white tabular-nums`}>
          <FlashValue value={value} className="px-0 -mx-0" />
          <span className="ml-0.5 text-[16px] text-stone-200/85">%</span>
        </div>
        <div className="mt-0.5 text-[8px] uppercase tracking-[0.18em] text-stone-300/70">Chance</div>
      </div>
    </div>
  )
}

function CompactGeoCard({ market }: { market: GeoOddsMarket }) {
  const tone = moveTone(market.oneDayPriceChangePts)
  const moveLabel =
    Math.abs(market.oneDayPriceChangePts) < 0.05
      ? 'Steady'
      : market.oneDayPriceChangePts > 0
      ? 'Rising'
      : 'Falling'
  const moveValue = Math.abs(market.oneDayPriceChangePts) < 0.05 ? 'Flat' : formatPts(market.oneDayPriceChangePts)

  return (
    <a
      href={market.url}
      target="_blank"
      rel="noopener noreferrer"
      className={[
        'group relative flex h-full w-[15.5rem] shrink-0 flex-col overflow-hidden rounded-sm border p-2.5 transition-colors',
        'bg-[linear-gradient(180deg,rgba(18,21,28,0.97),rgba(12,13,17,0.98))]',
        tone.card,
      ].join(' ')}
    >
      {market.imageUrl && (
        <img
          src={market.imageUrl}
          alt=""
          loading="lazy"
          className="pointer-events-none absolute -right-4 bottom-0 h-24 w-24 rounded-full object-cover opacity-[0.16] blur-[1px]"
          referrerPolicy="no-referrer"
        />
      )}

      <div className="relative z-10 flex items-center justify-between gap-2">
        <span className="rounded-sm border border-amber-400/20 bg-amber-400/10 px-1.5 py-0.5 text-[8px] uppercase tracking-[0.16em] text-amber-200">
          Polymarket
        </span>
        <span className={`shrink-0 rounded-sm border px-1 py-0.5 text-[8px] uppercase tracking-[0.16em] ${tone.badge}`}>
          {moveLabel}
        </span>
      </div>

      <div className="relative z-10 mt-2 flex min-h-0 flex-1 gap-2.5">
        <div className="min-w-0 flex-1">
          <div className="text-[11px] font-semibold leading-[1.35rem] text-foreground line-clamp-3">
            {market.title}
          </div>

          <div className="mt-2 text-[9px] tabular-nums text-muted-foreground">
            {market.updatedAt ? `Updated ${relTime(market.updatedAt)}` : 'Live market'}
          </div>
        </div>

        <div className="flex w-[4.6rem] shrink-0 flex-col items-center justify-center rounded-sm border border-white/10 bg-black/20">
          <div className="text-[30px] font-semibold leading-none text-white tabular-nums">
            <FlashValue value={market.yesPct} className="px-0 -mx-0" />
            <span className="ml-0.5 text-[13px] text-stone-200/80">%</span>
          </div>
          <div className="mt-1 text-[8px] uppercase tracking-[0.16em] text-stone-300/75">Chance</div>
        </div>
      </div>

      <div className="relative z-10 mt-2 grid grid-cols-2 gap-2 text-[9px]">
        <div className="rounded-sm border border-border/20 bg-black/10 px-2 py-1">
          <div className="text-[8px] uppercase tracking-[0.14em] text-muted-foreground">24h flow</div>
          <div className="mt-1 tabular-nums text-foreground">{fmtDolVol(market.volume24h)}</div>
        </div>
        <div className="rounded-sm border border-border/20 bg-black/10 px-2 py-1">
          <div className="text-[8px] uppercase tracking-[0.14em] text-muted-foreground">{moveValue === 'Flat' ? 'Status' : 'Move'}</div>
          <div className="mt-1 tabular-nums text-foreground">{moveValue === 'Flat' ? shortDate(market.endDate) : moveValue}</div>
        </div>
      </div>
    </a>
  )
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-sm border border-border/20 bg-black/10 px-2 py-1">
      <div className="text-[8px] uppercase tracking-[0.16em] text-muted-foreground">{label}</div>
      <div className="mt-1 text-[11px] font-medium tabular-nums text-foreground">{value}</div>
    </div>
  )
}

function ExpandedGeoCard({ market }: { market: GeoOddsMarket }) {
  const tone = moveTone(market.oneDayPriceChangePts)
  const moveLabel = Math.abs(market.oneDayPriceChangePts) < 0.05 ? 'Flat' : `${formatPts(market.oneDayPriceChangePts)} 1d`
  const bidAsk =
    market.bestBidPct != null && market.bestAskPct != null
      ? `${market.bestBidPct}% / ${market.bestAskPct}%`
      : 'Live'

  return (
    <a
      href={market.url}
      target="_blank"
      rel="noopener noreferrer"
      className={[
        'group flex h-full flex-col rounded-sm border p-3 transition-colors',
        'bg-[linear-gradient(180deg,rgba(18,21,28,0.97),rgba(12,13,17,0.98))]',
        tone.card,
      ].join(' ')}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          {market.imageUrl ? (
            <img
              src={market.imageUrl}
              alt=""
              loading="lazy"
              className="h-11 w-11 rounded-sm border border-border/20 object-cover"
              referrerPolicy="no-referrer"
            />
          ) : (
            <div className="h-11 w-11 rounded-sm border border-border/20 bg-muted/20" />
          )}

          <div className="min-w-0">
            <div className="text-[8px] uppercase tracking-[0.18em] text-amber-200/80">Polymarket Macro</div>
            <div className="text-[9px] tabular-nums text-muted-foreground">
              {market.updatedAt ? `Updated ${relTime(market.updatedAt)}` : 'Live market'}
            </div>
          </div>
        </div>

        <span className={`shrink-0 rounded-sm border px-1.5 py-0.5 text-[8px] uppercase tracking-[0.16em] ${tone.badge}`}>
          {moveLabel}
        </span>
      </div>

      <div className="mt-3 flex gap-3">
        <div className="min-w-0 flex-1">
          <div className="text-[13px] font-semibold leading-5 text-foreground line-clamp-3">
            {market.title}
          </div>

          <div className="mt-3 grid grid-cols-2 gap-2">
            <Stat label="Chance" value={`${market.yesPct}% yes`} />
            <Stat label="24h Flow" value={fmtDolVol(market.volume24h)} />
            <Stat label="Bid / Ask" value={bidAsk} />
            <Stat label="Ends" value={shortDate(market.endDate)} />
          </div>
        </div>

        <div className="w-[8.75rem] shrink-0">
          <ChanceGauge value={market.yesPct} compact={false} />
        </div>
      </div>

      {market.context && (
        <div className="mt-3 text-[10px] leading-4 text-muted-foreground line-clamp-4">
          {market.context}
        </div>
      )}

      <div className="mt-auto pt-3 flex items-center justify-between gap-2 text-[9px] text-muted-foreground">
        <span className="min-w-0 truncate">{fmtDolVol(market.volume)} total volume • {fmtDolVol(market.liquidity)} liquidity</span>
        <span className="shrink-0">{market.featured ? 'Featured' : 'Active'}</span>
      </div>
    </a>
  )
}

export default function GeoOddsPanel() {
  const isExpanded = useIsExpanded()
  const panelId = usePanelId()
  const spans = useSpanStore((state) => state.spans)
  const [timeTick, setTimeTick] = useState(() => Date.now())

  const span = panelId ? spans[panelId] ?? { col: 1, row: 1 } : { col: 1, row: 1 }
  const roomy = isExpanded || span.col > 1 || span.row > 1

  const fetcher = useCallback(async (): Promise<GeoOddsData> => {
    const response = await fetch('/api/predictions/polymarket-macro-geopolitics')
    if (!response.ok) {
      const payload = await response.json().catch(() => ({ error: 'Failed to fetch geopolitics odds' }))
      throw new Error(typeof payload.error === 'string' ? payload.error : 'Failed to fetch geopolitics odds')
    }
    return response.json() as Promise<GeoOddsData>
  }, [])

  const { data, loading, error, refresh } = usePolling({
    fetcher,
    interval: 20_000,
  })

  useEffect(() => {
    const id = window.setInterval(() => setTimeTick(Date.now()), 15_000)
    return () => window.clearInterval(id)
  }, [])

  const markets = data?.markets ?? []
  const summary = useMemo(() => summarizeMarkets(markets, roomy), [markets, roomy, timeTick])
  const marqueeMarkets = markets.length > 1 ? [...markets, ...markets] : markets
  const marqueeDuration = `${Math.max(52, markets.length * 14)}s`
  const sourceLabel = data?.mode === 'gamma_tag' ? 'Gamma Tag' : 'Macro Board'

  return (
    <PanelWrapper title="Geo Odds" loading={loading} error={error} onRetry={refresh} noScroll={!roomy}>
      <div className="flex h-full min-h-0 flex-col gap-1.5">
        {roomy ? (
          <div className="rounded-sm border border-border/20 bg-muted/10 px-2 py-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[9px] uppercase tracking-[0.14em] text-muted-foreground">{summary.label}</span>
              <span className="rounded-sm border border-amber-400/20 bg-amber-400/10 px-1.5 py-0.5 text-[8px] uppercase tracking-[0.16em] text-amber-200">
                {sourceLabel}
              </span>
            </div>
            <div className="mt-1 text-[10px] leading-4 text-foreground">
              {summary.headline}
            </div>
            <div className="mt-1 flex items-center justify-between gap-2 text-[9px] text-muted-foreground">
              <span className="min-w-0 flex-1 truncate">{summary.detail}</span>
              <span className="shrink-0 tabular-nums">{markets.length} mkts</span>
            </div>
          </div>
        ) : (
          <div className="flex items-center justify-between gap-2 rounded-sm border border-border/20 bg-muted/10 px-2 py-1">
            <span className="text-[8px] uppercase tracking-[0.16em] text-muted-foreground">{summary.label}</span>
            <div className="flex items-center gap-1.5">
              <span className="text-[8px] tabular-nums text-muted-foreground">{markets.length} live</span>
              <span className="rounded-sm border border-amber-400/20 bg-amber-400/10 px-1.5 py-0.5 text-[8px] uppercase tracking-[0.16em] text-amber-200">
                {sourceLabel}
              </span>
            </div>
          </div>
        )}

        {markets.length === 0 ? (
          <div className="flex flex-1 items-center justify-center text-center text-[10px] text-muted-foreground">
            No live macro geopolitics contracts right now.
          </div>
        ) : roomy ? (
          <div className="grid grid-cols-1 gap-2 xl:grid-cols-2">
            {markets.map((market) => (
              <ExpandedGeoCard key={market.id} market={market} />
            ))}
          </div>
        ) : (
          <div className="relative min-h-0 flex-1 overflow-hidden rounded-sm border border-border/20 bg-[linear-gradient(180deg,rgba(11,13,18,0.99),rgba(15,15,15,0.99))]">
            <div className="pointer-events-none absolute inset-y-0 left-0 z-10 w-5 bg-gradient-to-r from-background to-transparent" />
            <div className="pointer-events-none absolute inset-y-0 right-0 z-10 w-5 bg-gradient-to-l from-background to-transparent" />

            <div
              className={markets.length > 1 ? 'animate-marquee flex h-full w-max items-stretch gap-2 px-2 py-2' : 'flex h-full items-stretch gap-2 px-2 py-2'}
              style={markets.length > 1 ? { animationDuration: marqueeDuration } : undefined}
            >
              {marqueeMarkets.map((market, index) => (
                <CompactGeoCard key={`${market.id}:${index}`} market={market} />
              ))}
            </div>
          </div>
        )}

        {roomy && data && (
          <div className="flex items-center justify-between gap-2 text-[9px] text-muted-foreground">
            <span>Synced from the public Polymarket macro dashboard, with Gamma as fallback.</span>
            <span className="shrink-0">Updated {relTime(data.fetchedAt)}</span>
          </div>
        )}
      </div>
    </PanelWrapper>
  )
}
