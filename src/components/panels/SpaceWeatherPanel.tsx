import { FlashValue, PanelWrapper, useIsExpanded, usePanelId } from '@/components/layout/PanelWrapper'
import { usePolling } from '@/hooks/use-polling'
import { relTime } from '@/lib/panel-utils'
import { useSpanStore } from '@/stores/span-store'

type SpaceWeatherTone = 'quiet' | 'active' | 'storm' | 'severe'

interface SpaceWeatherMetric {
  id: string
  label: string
  value: string
  detail: string
  tone: SpaceWeatherTone
}

interface SpaceWeatherPoint {
  observedAt: number
  value: number
}

interface SpaceWeatherResponse {
  sourceUrl: string
  fetchedAt: number
  status: {
    level: string
    label: string
    tone: SpaceWeatherTone
    headline: string
    summary: string
    pulseLabel: 'rising' | 'steady' | 'cooling'
    delta30m: number
  }
  now: {
    observedAt: number | null
    kp: number | null
    windKms: number | null
    density: number | null
    bz: number | null
    bt: number | null
    xrayFlux: number | null
    xrayClass: string | null
  }
  metrics: SpaceWeatherMetric[]
  history: {
    kp: SpaceWeatherPoint[]
  }
}

function toneClasses(tone: SpaceWeatherTone) {
  switch (tone) {
    case 'severe':
      return {
        hero: 'border-rose-400/30 bg-[linear-gradient(145deg,rgba(67,17,28,0.94),rgba(17,17,22,0.98))]',
        badge: 'border-rose-400/35 bg-rose-400/12 text-rose-100',
        chart: 'from-rose-300 via-orange-300 to-amber-200',
        orb: 'bg-rose-400/25',
      }
    case 'storm':
      return {
        hero: 'border-amber-400/28 bg-[linear-gradient(145deg,rgba(47,31,14,0.94),rgba(16,17,22,0.98))]',
        badge: 'border-amber-400/30 bg-amber-400/12 text-amber-100',
        chart: 'from-amber-200 via-lime-200 to-cyan-200',
        orb: 'bg-amber-300/25',
      }
    case 'active':
      return {
        hero: 'border-cyan-400/24 bg-[linear-gradient(145deg,rgba(12,33,41,0.94),rgba(15,16,22,0.98))]',
        badge: 'border-cyan-400/30 bg-cyan-400/12 text-cyan-100',
        chart: 'from-cyan-200 via-sky-200 to-teal-200',
        orb: 'bg-cyan-300/20',
      }
    default:
      return {
        hero: 'border-emerald-400/18 bg-[linear-gradient(145deg,rgba(14,28,25,0.94),rgba(16,17,21,0.98))]',
        badge: 'border-emerald-400/24 bg-emerald-400/10 text-emerald-100',
        chart: 'from-emerald-200 via-teal-200 to-cyan-100',
        orb: 'bg-emerald-300/16',
      }
  }
}

function metricClasses(tone: SpaceWeatherTone) {
  switch (tone) {
    case 'severe':
      return 'border-rose-400/20 bg-rose-400/7'
    case 'storm':
      return 'border-amber-400/18 bg-amber-400/7'
    case 'active':
      return 'border-cyan-400/18 bg-cyan-400/7'
    default:
      return 'border-border/20 bg-black/10'
  }
}

function formatDelta(value: number): string {
  const rounded = Math.round(value * 10) / 10
  if (rounded === 0) return 'flat'
  return `${rounded > 0 ? '+' : ''}${rounded.toFixed(1)}`
}

function pulseCopy(label: 'rising' | 'steady' | 'cooling'): string {
  if (label === 'rising') return 'building'
  if (label === 'cooling') return 'easing'
  return 'holding'
}

function CompactMetric({ metric }: { metric: SpaceWeatherMetric }) {
  return (
    <div className={`rounded-sm border px-2 py-2 ${metricClasses(metric.tone)}`}>
      <div className="text-[8px] uppercase tracking-[0.16em] text-muted-foreground">{metric.label}</div>
      <div className="mt-1 text-[12px] font-semibold leading-4 text-foreground">{metric.value}</div>
      <div className="mt-1 text-[9px] leading-3.5 text-muted-foreground">{metric.detail}</div>
    </div>
  )
}

function KpHistory({ points, tone }: { points: SpaceWeatherPoint[]; tone: SpaceWeatherTone }) {
  const palette = toneClasses(tone)
  const max = Math.max(7, ...points.map((point) => point.value))

  return (
    <div className="rounded-sm border border-border/20 bg-black/12 px-2 py-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[8px] uppercase tracking-[0.16em] text-muted-foreground">Last 90m</span>
        <span className="text-[8px] tabular-nums text-muted-foreground">1m cadence</span>
      </div>

      <div className="mt-2 flex h-14 items-end gap-1">
        {points.map((point, index) => {
          const height = `${Math.max(14, (point.value / max) * 100)}%`
          const active = index === points.length - 1

          return (
            <div key={`${point.observedAt}:${index}`} className="flex min-w-0 flex-1 items-end">
              <div
                className={[
                  'w-full rounded-[2px] bg-gradient-to-t opacity-75 transition-opacity',
                  palette.chart,
                  active ? 'opacity-100 shadow-[0_0_0_1px_rgba(255,255,255,0.08)]' : '',
                ].join(' ')}
                style={{ height }}
                title={`Kp ${point.value.toFixed(1)} at ${new Date(point.observedAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: false, timeZone: 'UTC' })} UTC`}
              />
            </div>
          )
        })}
      </div>

      <div className="mt-1 flex items-center justify-between gap-2 text-[8px] uppercase tracking-[0.12em] text-muted-foreground/75">
        <span>90m ago</span>
        <span>now</span>
      </div>
    </div>
  )
}

export default function SpaceWeatherPanel() {
  const isExpanded = useIsExpanded()
  const panelId = usePanelId()
  const spans = useSpanStore((state) => state.spans)
  const span = panelId ? spans[panelId] ?? { col: 1, row: 2 } : { col: 1, row: 2 }
  const roomy = isExpanded || span.col > 1 || span.row > 2

  const { data, loading, error, refresh } = usePolling<SpaceWeatherResponse>({
    fetcher: async () => {
      const response = await fetch('/api/macro/space-weather')
      if (!response.ok) {
        const payload = await response.json().catch(() => ({ error: 'Failed to fetch space weather' }))
        throw new Error(typeof payload.error === 'string' ? payload.error : 'Failed to fetch space weather')
      }
      return response.json() as Promise<SpaceWeatherResponse>
    },
    interval: 45_000,
  })

  if (!data && !loading && !error) {
    return (
      <PanelWrapper title="Space Weather" loading={loading} error={error} onRetry={refresh} noScroll>
        <div className="flex h-full items-center justify-center text-center text-[10px] text-muted-foreground">
          Space weather is temporarily unavailable.
        </div>
      </PanelWrapper>
    )
  }

  const palette = toneClasses(data?.status.tone ?? 'active')
  const kpHistory = data?.history.kp ?? []
  const kpValue = data?.now.kp ?? 0

  return (
    <PanelWrapper title="Space Weather" loading={loading} error={error} onRetry={refresh} noScroll>
      {data && (
        <div className="flex h-full min-h-0 flex-col gap-2">
          <div className={`relative overflow-hidden rounded-sm border px-3 py-2.5 ${palette.hero}`}>
            <div className={`pointer-events-none absolute -right-6 -top-8 h-28 w-28 rounded-full blur-2xl ${palette.orb}`} />
            <div className="pointer-events-none absolute inset-x-0 bottom-0 h-14 bg-[linear-gradient(180deg,transparent,rgba(255,255,255,0.04))]" />

            <div className="relative flex items-center justify-between gap-2">
              <span className={`rounded-sm border px-1.5 py-0.5 text-[8px] uppercase tracking-[0.16em] ${palette.badge}`}>
                {data.status.level}
              </span>
              <div className="text-right">
                <div className="text-[8px] uppercase tracking-[0.14em] text-muted-foreground">pulse</div>
                <div className="mt-0.5 text-[10px] font-medium text-foreground">{pulseCopy(data.status.pulseLabel)}</div>
              </div>
            </div>

            <div className="relative mt-3 flex items-end justify-between gap-3">
              <div>
                <div className="text-[8px] uppercase tracking-[0.16em] text-stone-300/75">Planetary Kp</div>
                <div className={`${roomy ? 'text-[46px]' : 'text-[42px]'} mt-1 font-semibold leading-none text-white tabular-nums`}>
                  <FlashValue value={kpValue.toFixed(1)} className="px-0 -mx-0" />
                </div>
              </div>

              <div className="max-w-[6.5rem] text-right">
                <div className="text-[9px] uppercase tracking-[0.14em] text-stone-300/75">{data.status.label}</div>
                <div className="mt-1 text-[13px] font-semibold tabular-nums text-foreground">
                  {formatDelta(data.status.delta30m)}
                </div>
                <div className="mt-0.5 text-[8px] uppercase tracking-[0.14em] text-muted-foreground">vs 30m</div>
              </div>
            </div>

            <div className="relative mt-2 line-clamp-2 text-[10px] leading-4 text-stone-100/88">
              {data.status.summary}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            {data.metrics.map((metric) => (
              <CompactMetric key={metric.id} metric={metric} />
            ))}
          </div>

          <div className="min-h-0 flex-1">
            <KpHistory points={kpHistory} tone={data.status.tone} />
          </div>

          <div className="flex items-center justify-between gap-2 text-[8px] uppercase tracking-[0.12em] text-muted-foreground">
            <a
              href={data.sourceUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="truncate hover:text-foreground"
            >
              NOAA SWPC
            </a>
            <span className="shrink-0">{data.now.observedAt ? `Kp ${relTime(data.now.observedAt)}` : `Updated ${relTime(data.fetchedAt)}`}</span>
          </div>
        </div>
      )}
    </PanelWrapper>
  )
}
