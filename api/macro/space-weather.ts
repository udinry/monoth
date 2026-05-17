import type { VercelRequest, VercelResponse } from '@vercel/node'
import * as https from 'node:https'
import { cached } from '../_cache.js'
import { cors } from '../_cors.js'

const USER_AGENT = 'Monoth/1.0 (+https://udbhav.uk/markets/dashboard)'
const CACHE_TTL_MS = 45_000
const KP_URL = 'https://services.swpc.noaa.gov/json/planetary_k_index_1m.json'
const PLASMA_URL = 'https://services.swpc.noaa.gov/products/solar-wind/plasma-1-day.json'
const MAG_URL = 'https://services.swpc.noaa.gov/json/rtsw/rtsw_mag_1m.json'
const XRAY_URL = 'https://services.swpc.noaa.gov/json/goes/primary/xrays-1-day.json'
const SOURCE_URL = 'https://www.swpc.noaa.gov/'

type SpaceWeatherTone = 'quiet' | 'active' | 'storm' | 'severe'

interface SeriesPoint {
  observedAt: number
  value: number
}

interface SpaceWeatherMetric {
  id: string
  label: string
  value: string
  detail: string
  tone: SpaceWeatherTone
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
    kp: SeriesPoint[]
  }
  sources: {
    provider: 'NOAA SWPC'
    urls: string[]
  }
}

interface KpEntry {
  observedAt: number
  value: number
}

interface PlasmaEntry {
  observedAt: number
  density: number | null
  speed: number | null
}

interface MagEntry {
  observedAt: number
  active: boolean
  bt: number | null
  bz: number | null
}

interface XrayEntry {
  observedAt: number
  flux: number
}

async function fetchText(url: string, timeoutMs = 12_000, redirects = 0, attempt = 0): Promise<string> {
  try {
    return await new Promise((resolve, reject) => {
      const req = https.get(
        url,
        {
          headers: {
            'User-Agent': USER_AGENT,
            Accept: 'application/json,text/plain,*/*',
            'Accept-Encoding': 'identity',
            Connection: 'close',
          },
        },
        (res) => {
          const status = res.statusCode ?? 0
          const location = typeof res.headers.location === 'string' ? res.headers.location : null

          if (status >= 300 && status < 400 && location) {
            res.resume()
            if (redirects >= 3) {
              reject(new Error(`Too many redirects for ${url}`))
              return
            }
            fetchText(new URL(location, url).toString(), timeoutMs, redirects + 1, attempt).then(resolve, reject)
            return
          }

          if (status < 200 || status >= 300) {
            res.resume()
            reject(new Error(`SWPC request failed with status ${status}`))
            return
          }

          let body = ''
          res.setEncoding('utf8')
          res.on('data', (chunk) => {
            body += chunk
          })
          res.on('end', () => resolve(body))
        }
      )

      req.setTimeout(timeoutMs, () => req.destroy(new Error(`Timed out after ${timeoutMs}ms`)))
      req.on('error', reject)
    })
  } catch (error) {
    if (attempt < 1) {
      return fetchText(url, timeoutMs, redirects, attempt + 1)
    }
    throw error
  }
}

function num(value: unknown): number | null {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

function parseSwpcTime(value: unknown): number | null {
  if (typeof value !== 'string' || !value.trim()) return null
  const normalized = value.includes('T') ? value : value.replace(' ', 'T')
  const withZone = /(?:Z|[+-]\d{2}:\d{2})$/.test(normalized) ? normalized : `${normalized}Z`
  const parsed = Date.parse(withZone)
  return Number.isFinite(parsed) ? parsed : null
}

function round(value: number | null, digits = 1): number | null {
  if (value == null) return null
  const factor = 10 ** digits
  return Math.round(value * factor) / factor
}

function formatSigned(value: number | null, digits = 1): string {
  if (value == null) return '--'
  return `${value > 0 ? '+' : ''}${value.toFixed(digits)}`
}

function windDetail(speed: number | null): string {
  if (speed == null) return 'temporarily unavailable'
  if (speed >= 700) return 'very fast stream'
  if (speed >= 600) return 'fast stream'
  if (speed >= 500) return 'elevated stream'
  return 'background flow'
}

function windTone(speed: number | null): SpaceWeatherTone {
  if (speed == null) return 'active'
  if (speed >= 700) return 'severe'
  if (speed >= 600) return 'storm'
  if (speed >= 500) return 'active'
  return 'quiet'
}

function bzDetail(bz: number | null): string {
  if (bz == null) return 'temporarily unavailable'
  if (bz <= -8) return 'deep southward'
  if (bz <= -4) return 'southward'
  if (bz >= 4) return 'northward'
  return 'mixed field'
}

function bzTone(bz: number | null): SpaceWeatherTone {
  if (bz == null) return 'active'
  if (bz <= -8) return 'severe'
  if (bz <= -4) return 'storm'
  if (bz <= -1.5) return 'active'
  return 'quiet'
}

function densityDetail(density: number | null): string {
  if (density == null) return 'temporarily unavailable'
  if (density >= 10) return 'compressive'
  if (density >= 5) return 'elevated'
  if (density >= 2) return 'moderate'
  return 'thin stream'
}

function xrayClass(flux: number | null): string | null {
  if (flux == null || flux <= 0) return null

  if (flux < 1e-7) return `A${(flux / 1e-8).toFixed(1)}`
  if (flux < 1e-6) return `B${(flux / 1e-7).toFixed(1)}`
  if (flux < 1e-5) return `C${(flux / 1e-6).toFixed(1)}`
  if (flux < 1e-4) return `M${(flux / 1e-5).toFixed(1)}`
  return `X${(flux / 1e-4).toFixed(1)}`
}

function xrayDetail(label: string | null): string {
  if (!label) return 'temporarily unavailable'
  if (label.startsWith('X')) return 'major flare activity'
  if (label.startsWith('M')) return 'elevated flare risk'
  if (label.startsWith('C')) return 'active flare background'
  return 'quiet flare background'
}

function xrayTone(label: string | null): SpaceWeatherTone {
  if (!label) return 'active'
  if (label.startsWith('X')) return 'severe'
  if (label.startsWith('M')) return 'storm'
  if (label.startsWith('C')) return 'active'
  return 'quiet'
}

function stormBand(kp: number | null): { level: string; label: string; tone: SpaceWeatherTone } {
  if (kp == null) return { level: 'LIVE', label: 'Loading', tone: 'active' }
  if (kp >= 9) return { level: 'G5', label: 'Extreme storm', tone: 'severe' }
  if (kp >= 8) return { level: 'G4', label: 'Severe storm', tone: 'severe' }
  if (kp >= 7) return { level: 'G3', label: 'Strong storm', tone: 'storm' }
  if (kp >= 6) return { level: 'G2', label: 'Moderate storm', tone: 'storm' }
  if (kp >= 5) return { level: 'G1', label: 'Minor storm', tone: 'active' }
  if (kp >= 4) return { level: 'ACTIVE', label: 'Active', tone: 'active' }
  if (kp >= 3) return { level: 'UNSETTLED', label: 'Unsettled', tone: 'active' }
  return { level: 'QUIET', label: 'Quiet', tone: 'quiet' }
}

function pulseLabel(delta: number): 'rising' | 'steady' | 'cooling' {
  if (delta >= 0.35) return 'rising'
  if (delta <= -0.35) return 'cooling'
  return 'steady'
}

function joinDetailBits(bits: string[]): string {
  if (bits.length <= 1) return bits[0] ?? ''
  if (bits.length === 2) return `${bits[0]} and ${bits[1]}`
  return `${bits.slice(0, -1).join(', ')}, and ${bits[bits.length - 1]}`
}

function recentWindow(points: SeriesPoint[], minutes: number): SeriesPoint[] {
  if (points.length === 0) return []
  const latest = points[points.length - 1]?.observedAt ?? 0
  return points.filter((point) => point.observedAt >= latest - minutes * 60_000)
}

function sampleSeries(points: SeriesPoint[], count: number): SeriesPoint[] {
  if (points.length <= count) return points
  const step = (points.length - 1) / (count - 1)
  return Array.from({ length: count }, (_, index) => points[Math.round(index * step)] ?? points[points.length - 1]).filter(
    (point, index, array) => index === 0 || point.observedAt !== array[index - 1]?.observedAt
  )
}

function pointAtOrBefore(points: SeriesPoint[], target: number): SeriesPoint | null {
  for (let index = points.length - 1; index >= 0; index -= 1) {
    const point = points[index]
    if (point && point.observedAt <= target) return point
  }
  return points[0] ?? null
}

function parseKpSeries(input: string): KpEntry[] {
  const raw = JSON.parse(input) as unknown
  if (!Array.isArray(raw)) throw new Error('Kp payload malformed')

  return raw
    .map((entry) => {
      if (!entry || typeof entry !== 'object') return null
      const observedAt = parseSwpcTime((entry as Record<string, unknown>).time_tag)
      const value = num((entry as Record<string, unknown>).estimated_kp) ?? num((entry as Record<string, unknown>).kp_index)
      if (observedAt == null || value == null) return null
      return { observedAt, value }
    })
    .filter((entry): entry is KpEntry => entry != null)
    .sort((a, b) => a.observedAt - b.observedAt)
}

function parsePlasmaSeries(input: string): PlasmaEntry[] {
  const raw = JSON.parse(input) as unknown
  if (!Array.isArray(raw) || !Array.isArray(raw[0])) throw new Error('Plasma payload malformed')

  return raw
    .slice(1)
    .map((row) => {
      if (!Array.isArray(row)) return null
      const observedAt = parseSwpcTime(row[0])
      if (observedAt == null) return null
      return {
        observedAt,
        density: num(row[1]),
        speed: num(row[2]),
      }
    })
    .filter((entry): entry is PlasmaEntry => entry != null)
    .sort((a, b) => a.observedAt - b.observedAt)
}

function parseMagSeries(input: string): MagEntry[] {
  const raw = JSON.parse(input) as unknown
  if (!Array.isArray(raw)) throw new Error('Mag payload malformed')

  return raw
    .map((entry) => {
      if (!entry || typeof entry !== 'object') return null
      const observedAt = parseSwpcTime((entry as Record<string, unknown>).time_tag)
      if (observedAt == null) return null
      return {
        observedAt,
        active: Boolean((entry as Record<string, unknown>).active),
        bt: num((entry as Record<string, unknown>).bt),
        bz: num((entry as Record<string, unknown>).bz_gsm),
      }
    })
    .filter((entry): entry is MagEntry => entry != null)
    .sort((a, b) => a.observedAt - b.observedAt)
}

function parseXraySeries(input: string): XrayEntry[] {
  const raw = JSON.parse(input) as unknown
  if (!Array.isArray(raw)) throw new Error('X-ray payload malformed')

  return raw
    .map((entry) => {
      if (!entry || typeof entry !== 'object') return null
      const obj = entry as Record<string, unknown>
      if (obj.energy !== '0.1-0.8nm') return null
      const observedAt = parseSwpcTime(obj.time_tag)
      const flux = num(obj.flux)
      if (observedAt == null || flux == null) return null
      return { observedAt, flux }
    })
    .filter((entry): entry is XrayEntry => entry != null)
    .sort((a, b) => a.observedAt - b.observedAt)
}

function latest<T extends { observedAt: number }>(items: T[]): T | null {
  return items[items.length - 1] ?? null
}

function latestActiveMag(items: MagEntry[]): MagEntry | null {
  const active = items.filter((item) => item.active)
  return latest(active) ?? latest(items)
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (cors(req, res)) return

  try {
    const { data, stale } = await cached<SpaceWeatherResponse>('macro:space-weather:v1', CACHE_TTL_MS, async () => {
      const kpSeries = await fetchText(KP_URL).then(parseKpSeries)
      const plasmaSeries = await fetchText(PLASMA_URL).then(parsePlasmaSeries).catch(() => [])
      const magSeries = await fetchText(MAG_URL).then(parseMagSeries).catch(() => [])
      const xraySeries = await fetchText(XRAY_URL).then(parseXraySeries).catch(() => [])

      if (kpSeries.length === 0) {
        throw new Error('Planetary K-index unavailable')
      }

      const currentKp = latest(kpSeries)
      const currentPlasma = latest(plasmaSeries)
      const currentMag = latestActiveMag(magSeries)
      const currentXray = latest(xraySeries)
      const kpNow = round(currentKp?.value ?? null, 1)
      const thirtyMinutesAgo = currentKp ? pointAtOrBefore(kpSeries, currentKp.observedAt - 30 * 60_000) : null
      const delta30m = round((currentKp?.value ?? 0) - (thirtyMinutesAgo?.value ?? currentKp?.value ?? 0), 1) ?? 0
      const band = stormBand(kpNow)
      const bz = round(currentMag?.bz ?? null, 1)
      const bt = round(currentMag?.bt ?? null, 1)
      const windKms = round(currentPlasma?.speed ?? null, 0)
      const density = round(currentPlasma?.density ?? null, 1)
      const flareClass = xrayClass(currentXray?.flux ?? null)
      const pulse = pulseLabel(delta30m)
      const detailBits = [
        windKms != null ? `${windKms.toFixed(0)} km/s solar wind` : null,
        bz != null ? `${bz < 0 ? 'southward' : bz > 0 ? 'northward' : 'mixed'} Bz` : null,
        flareClass ? `${flareClass} X-ray background` : null,
      ].filter((bit): bit is string => Boolean(bit))
      const lead = kpNow != null && kpNow >= 5 ? `${band.level} conditions are active now` : `${band.label} geomagnetic conditions`
      const summary = detailBits.length > 0 ? `${lead}. ${joinDetailBits(detailBits)}.` : `${lead}.`

      return {
        sourceUrl: SOURCE_URL,
        fetchedAt: Date.now(),
        status: {
          level: band.level,
          label: band.label,
          tone: band.tone,
          headline: kpNow != null ? `${band.label} at Kp ${kpNow.toFixed(1)}` : band.label,
          summary,
          pulseLabel: pulse,
          delta30m,
        },
        now: {
          observedAt: currentKp?.observedAt ?? null,
          kp: kpNow,
          windKms,
          density,
          bz,
          bt,
          xrayFlux: currentXray?.flux ?? null,
          xrayClass: flareClass,
        },
        metrics: [
          {
            id: 'wind',
            label: 'Solar Wind',
            value: windKms != null ? `${windKms.toFixed(0)} km/s` : '--',
            detail: windDetail(windKms),
            tone: windTone(windKms),
          },
          {
            id: 'bz',
            label: 'IMF Bz',
            value: bz != null ? `${formatSigned(bz, 1)} nT` : '--',
            detail: bzDetail(bz),
            tone: bzTone(bz),
          },
          {
            id: 'density',
            label: 'Density',
            value: density != null ? `${density.toFixed(1)} p/cm3` : '--',
            detail: densityDetail(density),
            tone: density != null && density >= 5 ? 'active' : 'quiet',
          },
          {
            id: 'xray',
            label: 'X-Ray',
            value: flareClass ?? '--',
            detail: xrayDetail(flareClass),
            tone: xrayTone(flareClass),
          },
        ],
        history: {
          kp: sampleSeries(recentWindow(kpSeries, 90), 18),
        },
        sources: {
          provider: 'NOAA SWPC',
          urls: [KP_URL, PLASMA_URL, MAG_URL, XRAY_URL],
        },
      }
    })

    if (stale) res.setHeader('X-Cache', 'STALE')
    res.setHeader('Cache-Control', 's-maxage=45, stale-while-revalidate=90')
    res.json(data)
  } catch {
    res.status(500).json({ error: 'Failed to fetch space weather data' })
  }
}
