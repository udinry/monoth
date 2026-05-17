import type { VercelRequest, VercelResponse } from '@vercel/node'
import { XMLParser } from 'fast-xml-parser'
import { cached } from '../_cache.js'
import { cors } from '../_cors.js'

const SOURCE_URL = 'https://www.pizzint.watch/'
const GDELT_CONTEXT_URL = 'https://api.gdeltproject.org/api/v2/context/context'
const GOOGLE_NEWS_RSS_URL = 'https://news.google.com/rss/search'
const CACHE_MS = 60_000
const MAX_ITEMS = 18
const FEED_MARKER = 'OSINT FEED'
const FEED_END_MARKER = 'PIZZA INTELLIGENCE HISTORY'
const TWITTER_EPOCH = 1288834974657n
const CARD_RE = /<div id="osint-markets-(\d+)"><button[^>]*class="([^"]*)"[^>]*>([\s\S]*?)<\/button><\/div>/g
const SIGNAL_TERMS = [
  'iran',
  'israel',
  'ukraine',
  'russia',
  'gaza',
  'lebanon',
  'syria',
  'yemen',
  'taiwan',
  'china',
  'missile',
  'drone',
  'fighter',
  'jet',
  'airstrike',
  'strike',
  'rescue',
]
const FALLBACK_TERMS = ['iran', 'fighter', 'missile', 'drone', 'israel']
const rssParser = new XMLParser({ ignoreAttributes: false })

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

interface PizzintPayload {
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

interface GdeltArticle {
  url?: string
  title?: string
  seendate?: string
  domain?: string
  language?: string
  sentence?: string
  context?: string
}

function decodeHtml(value: string): string {
  return value
    .replace(/<!-- -->/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'")
    .replace(/&nbsp;/g, ' ')
}

function stripTags(value: string): string {
  return value.replace(/<[^>]+>/g, ' ')
}

function extractText(value: string | null): string {
  if (!value) return ''
  return decodeHtml(stripTags(value)).replace(/\s+/g, ' ').trim()
}

function firstGroup(input: string, regex: RegExp): string | null {
  const match = input.match(regex)
  return match?.[1] ?? null
}

function tweetIdToTimestamp(tweetId: string): number | null {
  if (!/^\d+$/.test(tweetId)) return null

  try {
    return Number((BigInt(tweetId) >> 22n) + TWITTER_EPOCH)
  } catch {
    return null
  }
}

function parseGdeltSeenDate(value: string | undefined): number | null {
  if (!value || !/^\d{8}T\d{6}Z$/.test(value)) return null

  const iso = `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}T${value.slice(9, 11)}:${value.slice(11, 13)}:${value.slice(13, 15)}Z`
  const ts = Date.parse(iso)
  return Number.isFinite(ts) ? ts : null
}

function trimText(value: string, limit: number): string {
  if (value.length <= limit) return value
  return `${value.slice(0, Math.max(0, limit - 1)).trimEnd()}...`
}

function extractDomain(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return 'external'
  }
}

function parseHeaderMeta(section: string): PizzintPayload['meta'] {
  const headerText = extractText(section.slice(0, 2_500))

  return {
    dashboardTimeLabel: headerText.match(/OSINT FEED\s+(\d{1,2}:\d{2}Z)/i)?.[1] ?? null,
    monitoredAccounts: Number(headerText.match(/MONITORING\s+(\d+)\s+ACCOUNTS/i)?.[1] ?? 0),
    reports: Number(headerText.match(/(\d+)\s+REPORTS/i)?.[1] ?? 0),
    alerts: Number(headerText.match(/(\d+)\s+ALERTS/i)?.[1] ?? 0),
    mode: 'public_html',
  }
}

function parseItems(section: string): PizzintItem[] {
  const items: PizzintItem[] = []
  CARD_RE.lastIndex = 0

  for (const match of section.matchAll(CARD_RE)) {
    const tweetId = match[1] ?? ''
    const className = match[2] ?? ''
    const body = match[3] ?? ''
    const imageUrls = [...body.matchAll(/<img src="(https:\/\/[^"]+)"/g)]
      .map((entry) => decodeHtml(entry[1] ?? ''))
      .filter((url) => url.startsWith('https://'))

    const item: PizzintItem = {
      id: tweetId,
      url: decodeHtml(firstGroup(body, /<a href="([^"]+)"/) ?? ''),
      account: extractText(firstGroup(body, /font-semibold truncate">([\s\S]*?)<\/div>/)),
      publishedAt: tweetIdToTimestamp(tweetId),
      timeLabel: extractText(firstGroup(body, /font-mono">([\s\S]*?)<\/div>/)),
      text: extractText(firstGroup(body, /leading-relaxed pl-11">([\s\S]*?)<\/div>/)),
      imageUrl: imageUrls[0] ?? null,
      mediaCount: imageUrls.length,
      isAlert: className.includes('border-red-500') || className.includes('shadow-red-500'),
    }

    if (!item.url || !item.account || !item.text) continue
    items.push(item)
  }

  return items
    .sort((a, b) => (b.publishedAt ?? 0) - (a.publishedAt ?? 0))
    .slice(0, MAX_ITEMS)
}

function buildSignalTerms(items: PizzintItem[]): string[] {
  const haystack = items
    .slice(0, 8)
    .map((item) => `${item.account} ${item.text}`.toLowerCase())
    .join(' ')

  const matched = SIGNAL_TERMS.filter((term) => haystack.includes(term))
  const ordered = [...matched.slice(0, 2)]

  for (const term of FALLBACK_TERMS) {
    if (ordered.includes(term)) continue
    ordered.push(term)
    if (ordered.length >= 5) break
  }

  return ordered.slice(0, 5)
}

async function fetchSituationNow(items: PizzintItem[]): Promise<PizzintPayload['situationNow']> {
  const queryTerms = buildSignalTerms(items)
  const query = `(${queryTerms.join(' OR ')})`
  const url = new URL(GDELT_CONTEXT_URL)
  url.searchParams.set('query', query)
  url.searchParams.set('mode', 'artlist')
  url.searchParams.set('maxrecords', '6')
  url.searchParams.set('timespan', '2h')
  url.searchParams.set('sort', 'datedesc')
  url.searchParams.set('format', 'json')

  try {
    const response = await fetch(url, {
      headers: {
        'User-Agent': 'Monoth/1.0 (+https://udbhav.uk/markets/dashboard)',
      },
      signal: AbortSignal.timeout(18_000),
    })

    if (!response.ok) {
      throw new Error(`GDELT request failed with status ${response.status}`)
    }

    const payload = await response.json() as { articles?: GdeltArticle[] }
    const articles = Array.isArray(payload.articles) ? payload.articles : []
    const article = articles.find((entry) => (entry.language ?? '').toUpperCase() === 'ENGLISH' && entry.url && entry.title)
      ?? articles.find((entry) => entry.url && entry.title)

    if (!article?.url || !article.title) {
      throw new Error('No usable GDELT article returned')
    }

    const headline = trimText(article.context ?? article.sentence ?? article.title, 160)
    return {
      headline,
      title: trimText(article.title, 140),
      source: article.domain ?? 'gdelt',
      url: article.url,
      seenAt: parseGdeltSeenDate(article.seendate),
      queryTerms,
      sourceType: 'gdelt-context',
    }
  } catch {
    try {
      const url = new URL(GOOGLE_NEWS_RSS_URL)
      url.searchParams.set('q', `${query} when:1h`)
      url.searchParams.set('hl', 'en-US')
      url.searchParams.set('gl', 'US')
      url.searchParams.set('ceid', 'US:en')

      const response = await fetch(url, {
        headers: {
          'User-Agent': 'Monoth/1.0 (+https://udbhav.uk/markets/dashboard)',
        },
        signal: AbortSignal.timeout(12_000),
      })

      if (!response.ok) {
        throw new Error(`Google News RSS request failed with status ${response.status}`)
      }

      const xml = await response.text()
      const parsed = rssParser.parse(xml)
      const rawItems = parsed?.rss?.channel?.item ?? []
      const newsItems = Array.isArray(rawItems) ? rawItems : [rawItems]
      const item = newsItems.find((entry) => typeof entry?.title === 'string' && typeof entry?.link === 'string')

      if (item?.title && item?.link) {
        const source = typeof item.source === 'string'
          ? item.source
          : item.source?.['#text'] ?? extractDomain(item.link)
        const seenAt = typeof item.pubDate === 'string' ? Date.parse(item.pubDate) : NaN

        return {
          headline: trimText(extractText(item.title), 160),
          title: trimText(extractText(item.title), 140),
          source: extractText(source),
          url: item.link,
          seenAt: Number.isFinite(seenAt) ? seenAt : null,
          queryTerms,
          sourceType: 'google-news',
        }
      }
    } catch {
      // Fall through to PizzINT-backed summary.
    }

    const fallback = items[0]
    if (!fallback) return null

    return {
      headline: trimText(fallback.text, 160),
      title: trimText(fallback.text, 140),
      source: fallback.account,
      url: fallback.url,
      seenAt: fallback.publishedAt,
      queryTerms,
      sourceType: 'pizzint-fallback',
    }
  }
}

async function fetchPizzintFeed(): Promise<PizzintPayload> {
  const response = await fetch(SOURCE_URL, {
    headers: {
      'User-Agent': 'Monoth/1.0 (+https://udbhav.uk/markets/dashboard)',
    },
    signal: AbortSignal.timeout(10_000),
  })

  if (!response.ok) {
    throw new Error(`PizzINT request failed with status ${response.status}`)
  }

  const html = await response.text()
  const start = html.indexOf(FEED_MARKER)
  const end = html.indexOf(FEED_END_MARKER, start)
  const section = start >= 0
    ? html.slice(start, end > start ? end : undefined)
    : html

  const items = parseItems(section)
  if (items.length === 0) {
    throw new Error('No PizzINT feed cards found in the public page HTML')
  }

  const situationNow = await fetchSituationNow(items)

  return {
    sourceUrl: SOURCE_URL,
    fetchedAt: Date.now(),
    meta: parseHeaderMeta(section),
    situationNow,
    items,
  }
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (cors(req, res)) return

  try {
    const { data, stale } = await cached('news:pizzint', CACHE_MS, fetchPizzintFeed)
    if (stale) res.setHeader('X-Cache', 'STALE')
    res.setHeader('Cache-Control', 's-maxage=60, stale-while-revalidate=180')
    res.json(data)
  } catch {
    res.status(500).json({ error: 'Failed to fetch PizzINT feed' })
  }
}
