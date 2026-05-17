import { useCallback, useEffect, useState } from 'react'
import { PanelWrapper, useIsExpanded } from '@/components/layout/PanelWrapper'
import { changeColor, fmt, fmtBig, relTime, tabCls } from '@/lib/panel-utils'
import { usePolling } from '@/hooks/use-polling'

const DEFAULT_ADDRESS = '0x70C780d4e1497598eEB0ae54CCA6011CD55FF89D'
const STORAGE_KEY = 'monoth-hyperliquid-address'
const ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/
const DEFAULT_DOCUMENT_TITLE = 'Udbhav Markets'
const OPEN_POSITION_DOCUMENT_TITLE = 'Markets'

type Tab = 'positions' | 'trades'

interface HyperliquidPosition {
  coin: string
  side: 'Long' | 'Short'
  size: number
  entryPx: number | null
  markPx: number | null
  leverageLabel: string
  notional: number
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

interface HyperliquidAccountData {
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

function loadSavedAddress(): string {
  try {
    const stored = localStorage.getItem(STORAGE_KEY)
    return stored && ADDRESS_RE.test(stored) ? stored : DEFAULT_ADDRESS
  } catch {
    return DEFAULT_ADDRESS
  }
}

function saveAddress(address: string) {
  try {
    localStorage.setItem(STORAGE_KEY, address)
  } catch {
    // Ignore storage failures.
  }
}

function fmtPx(value: number | null, digits = 2): string {
  if (value == null) return '--'
  if (Math.abs(value) >= 1000) return value.toLocaleString('en-US', { maximumFractionDigits: 0 })
  if (Math.abs(value) >= 1) return value.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })
  return value.toLocaleString('en-US', { minimumFractionDigits: 4, maximumFractionDigits: 6 })
}

function fmtQty(value: number): string {
  if (value >= 1000) return value.toLocaleString('en-US', { maximumFractionDigits: 0 })
  if (value >= 1) return value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  return value.toLocaleString('en-US', { minimumFractionDigits: 4, maximumFractionDigits: 4 })
}

function shortAddress(address: string): string {
  return `${address.slice(0, 6)}...${address.slice(-4)}`
}

function sideTone(side: HyperliquidPosition['side']): string {
  return side === 'Long' ? 'text-emerald-400 bg-emerald-500/10' : 'text-red-400 bg-red-500/10'
}

function tradeTone(direction: string): string {
  const normalized = direction.toLowerCase()
  if (normalized.includes('>')) return 'text-amber-400 bg-amber-500/10'
  if (normalized.includes('short')) return 'text-red-400 bg-red-500/10'
  return 'text-emerald-400 bg-emerald-500/10'
}

function exactTime(ts: number): string {
  return new Date(ts).toLocaleString()
}

function fmtTitlePnl(value: number): string {
  const abs = Math.abs(value)
  return `${value >= 0 ? '+' : '-'}$${abs.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`
}

export default function HyperliquidAccountPanel() {
  const isExpanded = useIsExpanded()
  const [tab, setTab] = useState<Tab>('positions')
  const [address, setAddress] = useState(loadSavedAddress)
  const [draft, setDraft] = useState(loadSavedAddress)
  const [inputError, setInputError] = useState<string | null>(null)

  const fetcher = useCallback(async (): Promise<HyperliquidAccountData> => {
    const response = await fetch(`/api/crypto/hyperliquid-account?address=${encodeURIComponent(address)}`)
    if (!response.ok) {
      const payload = await response.json().catch(() => ({ error: 'Failed to fetch Hyperliquid account' }))
      throw new Error(typeof payload.error === 'string' ? payload.error : 'Failed to fetch Hyperliquid account')
    }
    return response.json() as Promise<HyperliquidAccountData>
  }, [address])

  const { data, loading, error, refresh } = usePolling({
    fetcher,
    interval: 5_000,
    enabled: ADDRESS_RE.test(address),
  })

  const positions = data?.positions ?? []
  const closedTrades = data?.closedTrades ?? []
  const visiblePositions = isExpanded ? positions : positions.slice(0, 7)
  const visibleTrades = isExpanded ? closedTrades : closedTrades.slice(0, 8)

  useEffect(() => {
    if (data && data.account.openCount > 0) {
      document.title = `${OPEN_POSITION_DOCUMENT_TITLE} ${fmtTitlePnl(data.account.openUnrealizedPnl)}`
      return () => {
        document.title = DEFAULT_DOCUMENT_TITLE
      }
    }

    document.title = DEFAULT_DOCUMENT_TITLE
    return () => {
      document.title = DEFAULT_DOCUMENT_TITLE
    }
  }, [data?.account.openCount, data?.account.openUnrealizedPnl])

  function applyAddress() {
    const next = draft.trim()
    if (!ADDRESS_RE.test(next)) {
      setInputError('Enter a valid 42-character 0x Hyperliquid address.')
      return
    }
    setInputError(null)
    setAddress(next)
    saveAddress(next)
  }

  function resetAddress() {
    setInputError(null)
    setDraft(DEFAULT_ADDRESS)
    setAddress(DEFAULT_ADDRESS)
    saveAddress(DEFAULT_ADDRESS)
  }

  return (
    <PanelWrapper title="Hyperliquid" loading={loading} error={error} onRetry={refresh}>
      <div className="flex flex-col gap-2">
        <div className="flex gap-1">
          <input
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') applyAddress()
            }}
            placeholder={DEFAULT_ADDRESS}
            className="flex-1 bg-transparent border border-border/30 rounded-sm px-1.5 py-0.5 text-[10px] text-foreground placeholder:text-muted-foreground outline-none focus:border-foreground/30"
          />
          <button
            onClick={applyAddress}
            className="px-2 py-0.5 rounded-sm border border-border/40 text-[10px] uppercase tracking-wider text-foreground hover:bg-muted/30 transition-colors"
          >
            Load
          </button>
          <button
            onClick={resetAddress}
            className="px-2 py-0.5 rounded-sm border border-border/40 text-[10px] uppercase tracking-wider text-muted-foreground hover:text-foreground hover:bg-muted/30 transition-colors"
          >
            Default
          </button>
        </div>

        {inputError && (
          <div className="text-[10px] text-red-400">{inputError}</div>
        )}

        <div className="flex items-center justify-between text-[9px] text-muted-foreground">
          <span title={data?.address ?? address}>Tracking {shortAddress(data?.address ?? address)}</span>
          {data && <span title={exactTime(data.updatedAt)}>Updated {relTime(data.updatedAt)}</span>}
        </div>

        <div className="grid grid-cols-2 gap-1">
          <div className="rounded-sm border border-border/25 bg-muted/10 px-2 py-1">
            <div className="text-[9px] uppercase tracking-wider text-muted-foreground">Portfolio</div>
            <div className="text-[11px] font-semibold tabular-nums">
              {fmtBig(data?.account.portfolioValue ?? data?.account.accountValue ?? 0)}
            </div>
          </div>
          <div className="rounded-sm border border-border/25 bg-muted/10 px-2 py-1">
            <div className="text-[9px] uppercase tracking-wider text-muted-foreground">Open uPnL</div>
            <div className={`text-[11px] font-semibold tabular-nums ${changeColor(data?.account.openUnrealizedPnl ?? 0)}`}>
              {data ? `${data.account.openUnrealizedPnl >= 0 ? '+' : ''}$${fmt(Math.abs(data.account.openUnrealizedPnl))}` : '$0.00'}
            </div>
          </div>
          <div className="rounded-sm border border-border/25 bg-muted/10 px-2 py-1">
            <div className="text-[9px] uppercase tracking-wider text-muted-foreground">Available</div>
            <div className="text-[11px] font-semibold tabular-nums">{fmtBig(data?.account.availableBalance ?? 0)}</div>
          </div>
          <div className="rounded-sm border border-border/25 bg-muted/10 px-2 py-1">
            <div className="text-[9px] uppercase tracking-wider text-muted-foreground">Recent Realized</div>
            <div className={`text-[11px] font-semibold tabular-nums ${changeColor(data?.account.recentRealizedPnl ?? 0)}`}>
              {data ? `${data.account.recentRealizedPnl >= 0 ? '+' : ''}$${fmt(Math.abs(data.account.recentRealizedPnl))}` : '$0.00'}
            </div>
          </div>
        </div>

        {data && (
          <div className="flex items-center justify-between text-[9px] text-muted-foreground border-b border-border/20 pb-1">
            <span>{data.account.openCount} open position{data.account.openCount === 1 ? '' : 's'}</span>
            <span>Margin held ${fmt(data.account.marginUsed)}</span>
          </div>
        )}

        <div className="flex gap-1 border-b border-border/20 pb-1">
          <button className={tabCls(tab === 'positions')} onClick={() => setTab('positions')}>Positions</button>
          <button className={tabCls(tab === 'trades')} onClick={() => setTab('trades')}>Closed Trades</button>
        </div>

        {tab === 'positions' ? (
          positions.length === 0 ? (
            <div className="py-4 text-center text-[10px] text-muted-foreground">No open Hyperliquid positions for this account.</div>
          ) : (
            <div className="flex flex-col gap-1">
              <div className="grid grid-cols-[minmax(0,1fr)_88px] gap-2 text-[9px] uppercase tracking-wider text-muted-foreground">
                <span>Position</span>
                <span className="text-right">PnL</span>
              </div>
              {visiblePositions.map((position) => (
                <div key={`${position.coin}:${position.side}`} className="grid grid-cols-[minmax(0,1fr)_88px] gap-2 border-t border-border/15 py-1.5 text-[10px] items-start">
                  <div className="min-w-0 flex flex-col gap-0.5">
                    <div className="flex items-center gap-1 min-w-0">
                      <div className="font-semibold text-foreground truncate">{position.coin}</div>
                      <span className={`inline-flex shrink-0 w-fit rounded-sm px-1 py-0.5 text-[9px] uppercase tracking-wider ${sideTone(position.side)}`}>
                        {position.side}
                      </span>
                    </div>
                    <div className="text-[9px] text-muted-foreground truncate" title={position.leverageLabel}>
                      {position.leverageLabel}
                    </div>
                    <div className="text-[9px] text-muted-foreground tabular-nums">
                      {fmtQty(position.size)} @ {fmtPx(position.entryPx)}
                    </div>
                  </div>
                  <div className="flex flex-col items-end gap-0.5 text-right">
                    <span className={`tabular-nums font-medium ${changeColor(position.unrealizedPnl)}`} title={`Mark ${fmtPx(position.markPx)}`}>
                      {position.unrealizedPnl >= 0 ? '+' : '-'}${fmt(Math.abs(position.unrealizedPnl))}
                    </span>
                    <span className={`text-[9px] tabular-nums ${changeColor(position.roe)}`}>
                      {position.roe >= 0 ? '+' : ''}{fmt(position.roe)}%
                    </span>
                  </div>
                </div>
              ))}
              {!isExpanded && positions.length > visiblePositions.length && (
                <div className="text-[10px] text-muted-foreground pt-1">{positions.length - visiblePositions.length} more positions - expand panel</div>
              )}
            </div>
          )
        ) : (
          closedTrades.length === 0 ? (
            <div className="py-4 text-center text-[10px] text-muted-foreground">No recent close events returned by Hyperliquid for this account.</div>
          ) : (
            <div className="flex flex-col gap-1">
              <div className="grid grid-cols-[minmax(0,1fr)_88px] gap-2 text-[9px] uppercase tracking-wider text-muted-foreground">
                <span>Closed Trade</span>
                <span className="text-right">PnL</span>
              </div>
              {visibleTrades.map((trade, index) => (
                <div key={`${trade.coin}:${trade.time}:${index}`} className="grid grid-cols-[minmax(0,1fr)_88px] gap-2 border-t border-border/15 py-1.5 text-[10px] items-start">
                  <div className="min-w-0 flex flex-col gap-0.5">
                    <div className="flex items-center gap-1 min-w-0">
                      <div className="font-semibold text-foreground truncate">{trade.coin}</div>
                      <span className={`inline-flex shrink-0 w-fit rounded-sm px-1 py-0.5 text-[9px] ${tradeTone(trade.direction)}`} title={`Fees $${fmt(trade.fee)}`}>
                        {trade.direction}
                      </span>
                    </div>
                    <div className="text-[9px] text-muted-foreground tabular-nums" title={exactTime(trade.time)}>
                      {relTime(trade.time)} - {trade.fillCount} fill{trade.fillCount === 1 ? '' : 's'}
                    </div>
                    <div className="text-[9px] text-muted-foreground tabular-nums">
                      {fmtQty(trade.size)} @ {fmtPx(trade.avgPx)}
                    </div>
                  </div>
                  <div className="flex flex-col items-end gap-0.5 text-right">
                    <span className={`tabular-nums font-medium ${changeColor(trade.closedPnl)}`}>
                      {trade.closedPnl >= 0 ? '+' : '-'}${fmt(Math.abs(trade.closedPnl))}
                    </span>
                    <span className="text-[9px] text-muted-foreground tabular-nums">
                      Fee ${fmt(Math.abs(trade.fee))}
                    </span>
                  </div>
                </div>
              ))}
              <div className="text-[9px] text-muted-foreground pt-1">
                Close rows are aggregated from recent Hyperliquid fills so partial exits show as one trade.
              </div>
              {!isExpanded && closedTrades.length > visibleTrades.length && (
                <div className="text-[10px] text-muted-foreground">{closedTrades.length - visibleTrades.length} more close rows - expand panel</div>
              )}
            </div>
          )
        )}
      </div>
    </PanelWrapper>
  )
}
