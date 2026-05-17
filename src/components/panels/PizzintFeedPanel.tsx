import { useCallback, useEffect, useMemo, useState } from 'react'
import { PanelWrapper, useIsExpanded } from '@/components/layout/PanelWrapper'
import { usePolling } from '@/hooks/use-polling'
import { relTime } from '@/lib/panel-utils'

interface PizzintItem {
  id: string
  url: string
  account: string
  publishedAt: number | null
  timeLabel: string
  text: string
  imageUrl: string | null
  mediaCount: number
  isAlert: boolean
}

interface PizzintData {
  sourceUrl: string
  fetchedAt: number
  meta: {
    dashboardTimeLabel: string | null
    monitoredAccounts: number
    reports: number
    alerts: number
    mode: 'public_html'
  }
  situationNow: {
    headline: string
    title: string
    source: string
    url: string
    seenAt: number | null
    queryTerms: string[]
    sourceType: 'gdelt-context' | 'google-news' | 'pizzint-fallback'
  } | null
  items: PizzintItem[]
}

function accountTone(account: string): string {
  const normalized = account.toLowerCase()
  if (normalized.includes('conflict')) return 'border-amber-500/40 bg-amber-500/10 text-amber-300'
  if (normalized.includes('sentdefender')) return 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
  if (normalized.includes('polymarket')) return 'border-fuchsia-500/40 bg-fuchsia-500/10 text-fuchsia-300'
  if (normalized.includes('technical')) return 'border-sky-500/40 bg-sky-500/10 text-sky-300'
  if (normalized.includes('warfare')) return 'border-rose-500/40 bg-rose-500/10 text-rose-300'
  return 'border-blue-500/40 bg-blue-500/10 text-blue-300'
}

function feedStamp(item: PizzintItem): string {
  if (item.publishedAt == null) return item.timeLabel
  return `${relTime(item.publishedAt)} - ${item.timeLabel}`
}

function trimText(value: string, limit: number): string {
  if (value.length <= limit) return value
  return `${value.slice(0, Math.max(0, limit - 1)).trimEnd()}...`
}

function mostActiveAccount(items: PizzintItem[]): string | null {
  const counts = new Map<string, number>()
  for (const item of items) {
    counts.set(item.account, (counts.get(item.account) ?? 0) + 1)
  }

  let leader: string | null = null
  let leaderCount = -1
  for (const [account, count] of counts) {
    if (count > leaderCount) {
      leader = account
      leaderCount = count
    }
  }
  return leader
}

function summarizeSituation(items: PizzintItem[], now: number) {
  const latest = items[0] ?? null
  const recent15m = items.filter((item) => item.publishedAt != null && now - item.publishedAt <= 15 * 60_000)
  const recent30m = items.filter((item) => item.publishedAt != null && now - item.publishedAt <= 30 * 60_000)
  const recentAlerts = recent15m.filter((item) => item.isAlert)
  const recentAccounts = new Set(recent30m.map((item) => item.account))
  const leadAccount = mostActiveAccount(recent30m) ?? latest?.account ?? 'feed'
  const leadItem = recentAlerts[0] ?? latest

  if (!latest || !leadItem) {
    return {
      label: 'Waiting',
      tone: 'border-slate-500/30 bg-slate-500/10 text-slate-300',
      headline: 'Waiting for the next live item from the OSINT feed.',
      detail: 'No recent items in memory yet.',
      pulse: '0 posts / 0 alerts / 30m',
    }
  }

  if (recentAlerts.length >= 2) {
    return {
      label: 'Alert Spike',
      tone: 'border-red-500/35 bg-red-500/10 text-red-300',
      headline: `${recentAlerts.length} alerts across ${Math.max(1, recentAccounts.size)} accounts in the last 15m.`,
      detail: `Latest alert: ${leadItem.account} ${feedStamp(leadItem)} - ${trimText(leadItem.text, 108)}`,
      pulse: `${recent30m.length} posts / ${recentAlerts.length} alerts / 30m`,
    }
  }

  if (recentAlerts.length === 1) {
    return {
      label: 'Fresh Alert',
      tone: 'border-amber-500/35 bg-amber-500/10 text-amber-300',
      headline: trimText(leadItem.text, 126),
      detail: `${leadItem.account} flagged this ${feedStamp(leadItem)}`,
      pulse: `${recent30m.length} posts / 1 alert / 30m`,
    }
  }

  if (recent15m.length >= 4) {
    return {
      label: 'Heavy Flow',
      tone: 'border-sky-500/35 bg-sky-500/10 text-sky-300',
      headline: `${recent15m.length} posts in the last 15m, led by ${leadAccount}.`,
      detail: `Most recent: ${latest.account} ${feedStamp(latest)} - ${trimText(latest.text, 96)}`,
      pulse: `${recent30m.length} posts / ${recentAccounts.size} accts / 30m`,
    }
  }

  return {
    label: 'Latest Post',
    tone: 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300',
    headline: trimText(latest.text, 126),
    detail: `${latest.account} posted ${feedStamp(latest)}`,
    pulse: `${recent30m.length} posts / ${recentAccounts.size} accts / 30m`,
  }
}

function PizzintCard({ item, compact }: { item: PizzintItem; compact: boolean }) {
  return (
    <a
      href={item.url}
      target="_blank"
      rel="noopener noreferrer"
      className={[
        'group block shrink-0 rounded-sm border p-2 transition-colors',
        compact ? 'flex h-full w-[14.75rem] flex-col' : 'w-full',
        item.isAlert
          ? 'border-red-500/25 bg-[linear-gradient(180deg,rgba(40,14,18,0.52),rgba(19,19,19,0.98))] hover:bg-[linear-gradient(180deg,rgba(48,16,21,0.6),rgba(22,22,22,0.98))]'
          : 'border-border/25 bg-[linear-gradient(180deg,rgba(18,22,28,0.72),rgba(20,20,20,0.98))] hover:bg-[linear-gradient(180deg,rgba(22,26,33,0.78),rgba(24,24,24,0.98))]',
      ].join(' ')}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <span className={`inline-flex rounded-sm border px-1.5 py-0.5 text-[8px] uppercase tracking-[0.14em] ${accountTone(item.account)}`}>
            {item.account}
          </span>
          <div className="mt-1 text-[9px] tabular-nums text-muted-foreground">
            {feedStamp(item)}
          </div>
        </div>
        <span className={`rounded-sm px-1 py-0.5 text-[8px] uppercase tracking-[0.16em] ${item.isAlert ? 'bg-red-500/10 text-red-300' : 'bg-emerald-500/10 text-emerald-300'}`}>
          {item.isAlert ? 'Alert' : 'Live'}
        </span>
      </div>

      <div className={`mt-2 text-[10px] leading-4 text-foreground ${compact ? 'line-clamp-3' : 'line-clamp-5'}`}>
        {item.text}
      </div>

      {item.imageUrl && (
        <div className={`mt-2 overflow-hidden rounded-sm border border-border/20 bg-black ${compact ? 'h-14' : 'h-24'}`}>
          <img
            src={item.imageUrl}
            alt=""
            loading="lazy"
            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
            referrerPolicy="no-referrer"
          />
        </div>
      )}

      <div className={`mt-2 flex items-center justify-between text-[9px] text-muted-foreground ${compact ? 'mt-auto pt-1' : ''}`}>
        <span>X source</span>
        <span>{item.mediaCount > 0 ? `${item.mediaCount} media` : 'text only'}</span>
      </div>
    </a>
  )
}

export default function PizzintFeedPanel() {
  const isExpanded = useIsExpanded()
  const [now, setNow] = useState(() => Date.now())

  const fetcher = useCallback(async (): Promise<PizzintData> => {
    const response = await fetch('/api/news/pizzint')
    if (!response.ok) {
      const payload = await response.json().catch(() => ({ error: 'Failed to fetch PizzINT feed' }))
      throw new Error(typeof payload.error === 'string' ? payload.error : 'Failed to fetch PizzINT feed')
    }
    return response.json() as Promise<PizzintData>
  }, [])

  const { data, loading, error, refresh } = usePolling({
    fetcher,
    interval: 60_000,
  })

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 15_000)
    return () => window.clearInterval(id)
  }, [])

  const items = data?.items ?? []
  const marqueeItems = items.length > 1 ? [...items, ...items] : items
  const marqueeDuration = `${Math.max(55, items.length * 8)}s`
  const fallbackSituation = useMemo(() => summarizeSituation(items, now), [items, now])
  const liveSituation = data?.situationNow
  const situation = liveSituation
    ? {
        label: liveSituation.sourceType === 'gdelt-context'
          ? 'Live Context'
          : liveSituation.sourceType === 'google-news'
          ? 'News Wire'
          : fallbackSituation.label,
        tone: liveSituation.sourceType === 'gdelt-context'
          ? 'border-cyan-500/30 bg-cyan-500/10 text-cyan-300'
          : liveSituation.sourceType === 'google-news'
          ? 'border-sky-500/30 bg-sky-500/10 text-sky-300'
          : fallbackSituation.tone,
        headline: trimText(liveSituation.headline, isExpanded ? 220 : 138),
        detail: `${liveSituation.source} ${liveSituation.seenAt ? relTime(liveSituation.seenAt) : 'recent'}${liveSituation.queryTerms.length > 0 ? ` - ${liveSituation.queryTerms.join(', ')}` : ''}`,
        pulse: fallbackSituation.pulse,
      }
    : fallbackSituation

  return (
    <PanelWrapper title="What's Happening" loading={loading} error={error} onRetry={refresh} noScroll={!isExpanded}>
      <div className="flex h-full min-h-0 flex-col gap-1.5">
        <div className="rounded-sm border border-border/20 bg-muted/10 px-2 py-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[9px] uppercase tracking-[0.14em] text-muted-foreground">Situation now</span>
            <span className={`rounded-sm border px-1.5 py-0.5 text-[8px] uppercase tracking-[0.16em] ${situation.tone}`}>
              {situation.label}
            </span>
          </div>
          <div className="mt-1 text-[10px] leading-4 text-foreground">
            {situation.headline}
          </div>
          <div className="mt-1 flex items-center justify-between gap-2 text-[9px] text-muted-foreground">
            <span className="min-w-0 flex-1 truncate">{situation.detail}</span>
            <span className="shrink-0 tabular-nums">{situation.pulse}</span>
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 border-b border-border/20 pb-1 text-[9px] uppercase tracking-[0.14em] text-muted-foreground">
          <span>{data?.meta.monitoredAccounts ?? 0} accounts</span>
          <span>{data?.meta.reports ?? 0} reports / {data?.meta.alerts ?? 0} alerts</span>
        </div>

        {items.length === 0 ? (
          <div className="py-5 text-center text-[10px] text-muted-foreground">
            No live OSINT items available right now.
          </div>
        ) : isExpanded ? (
          <div className="grid grid-cols-1 gap-2 xl:grid-cols-2">
            {items.map((item) => (
              <PizzintCard key={item.id} item={item} compact={false} />
            ))}
          </div>
        ) : (
          <div className="relative min-h-0 flex-1 overflow-hidden rounded-sm border border-border/20 bg-[linear-gradient(180deg,rgba(12,14,18,0.98),rgba(17,17,17,0.98))]">
            <div className="pointer-events-none absolute inset-y-0 left-0 z-10 w-6 bg-gradient-to-r from-background to-transparent" />
            <div className="pointer-events-none absolute inset-y-0 right-0 z-10 w-6 bg-gradient-to-l from-background to-transparent" />
            <div
              className={items.length > 1 ? 'animate-marquee flex h-full w-max items-stretch gap-2 px-2 py-2' : 'flex h-full items-stretch gap-2 px-2 py-2'}
              style={items.length > 1 ? { animationDuration: marqueeDuration } : undefined}
            >
              {marqueeItems.map((item, index) => (
                <PizzintCard key={`${item.id}:${index}`} item={item} compact />
              ))}
            </div>
          </div>
        )}

        {isExpanded && (
          <div className="flex items-center justify-between gap-2 text-[9px] text-muted-foreground">
          <span>Best effort from the public PizzINT dashboard. No public feed API was documented.</span>
          {data && <span>Updated {relTime(data.fetchedAt)}</span>}
          </div>
        )}
      </div>
    </PanelWrapper>
  )
}
