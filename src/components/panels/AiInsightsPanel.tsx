import { useState } from 'react'
import { PanelWrapper } from '@/components/layout/PanelWrapper'
import { tabCls } from '@/lib/panel-utils'
import AiInsightsSentimentTab from '@/components/panels/AiInsightsSentimentTab'
import AiInsightsThemesTab from '@/components/panels/AiInsightsThemesTab'
import AiInsightsRisksTab from '@/components/panels/AiInsightsRisksTab'
import AiInsightsBriefTab from '@/components/panels/AiInsightsBriefTab'

type Tab = 'sentiment' | 'brief' | 'themes' | 'risks'

const TABS: { key: Tab; label: string }[] = [
  { key: 'sentiment', label: 'Sentiment' },
  { key: 'themes', label: 'Themes' },
  { key: 'risks', label: 'Risks' },
  { key: 'brief', label: 'Brief' },
]

export default function AiInsightsPanel() {
  const [tab, setTab] = useState<Tab>('sentiment')
  const [brief, setBrief] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function generate() {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch('/api/ai/brief', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        throw new Error(typeof data.error === 'string' ? data.error : `Error (${res.status})`)
      }
      setBrief(typeof data.brief === 'string' ? data.brief : '')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unknown error')
    } finally {
      setLoading(false)
    }
  }

  return (
    <PanelWrapper title="AI Insights">
      <div className="flex gap-2 mb-3 border-b border-border/20 pb-2">
        {TABS.map(({ key, label }) => (
          <button key={key} onClick={() => setTab(key)} className={tabCls(tab === key)}>
            {label}
          </button>
        ))}
      </div>

      {tab === 'sentiment' && <AiInsightsSentimentTab />}
      {tab === 'themes' && <AiInsightsThemesTab />}
      {tab === 'risks' && <AiInsightsRisksTab />}
      {tab === 'brief' && (
        <AiInsightsBriefTab
          brief={brief}
          loading={loading}
          error={error}
          onGenerate={generate}
        />
      )}
    </PanelWrapper>
  )
}
