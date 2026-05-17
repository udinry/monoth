import { useIsExpanded } from '@/components/layout/PanelWrapper'

interface Props {
  brief: string | null
  loading: boolean
  error: string | null
  onGenerate: () => void
}

export default function AiInsightsBriefTab({ brief, loading, error, onGenerate }: Props) {
  const expanded = useIsExpanded()

  return (
    <div>
      <button
        onClick={onGenerate}
        disabled={loading}
        className="text-[10px] font-medium bg-foreground text-background px-2 py-1 rounded-sm disabled:opacity-50 mb-2"
      >
        {loading ? 'Generating...' : 'Generate Brief'}
      </button>

      {error && <p className="text-[10px] text-red-500 mb-1">{error}</p>}

      {brief && (
        <div className={`leading-relaxed text-foreground/80 whitespace-pre-line ${expanded ? 'text-[13px]' : 'text-[11px]'}`}>
          {brief}
        </div>
      )}

      {!brief && !loading && !error && (
        <p className="text-[10px] text-muted-foreground">
          Generate a Gemini-powered market brief.
        </p>
      )}
    </div>
  )
}
