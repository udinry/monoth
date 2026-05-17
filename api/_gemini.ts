const DEFAULT_MODEL = 'gemini-2.5-flash'

interface GeminiOptions {
  model?: string
  temperature?: number
  maxOutputTokens?: number
  thinkingBudget?: number
}

function getGeminiApiKey(): string {
  return process.env.GEMINI_API_KEY ?? process.env.GOOGLE_API_KEY ?? ''
}

export function hasGeminiApiKey(): boolean {
  return Boolean(getGeminiApiKey())
}

export async function generateGeminiText(prompt: string, options: GeminiOptions = {}): Promise<string> {
  const apiKey = getGeminiApiKey()
  if (!apiKey) {
    throw new Error('Gemini API key is not configured')
  }

  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${options.model ?? DEFAULT_MODEL}:generateContent`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        contents: [
          {
            parts: [{ text: prompt }],
          },
        ],
        generationConfig: {
          temperature: options.temperature ?? 0.3,
          maxOutputTokens: options.maxOutputTokens ?? 512,
          thinkingConfig: {
            thinkingBudget: options.thinkingBudget ?? 0,
          },
        },
      }),
      signal: AbortSignal.timeout(20_000),
    }
  )

  if (!response.ok) {
    const body = await response.json().catch(() => ({}))
    throw new Error(body.error?.message ?? `Gemini error ${response.status}`)
  }

  const data = await response.json()
  const text = data.candidates
    ?.flatMap((candidate: any) => candidate.content?.parts ?? [])
    ?.map((part: any) => part.text)
    ?.filter((part: unknown): part is string => typeof part === 'string')
    ?.join('')
    ?.trim()

  if (!text) {
    throw new Error('Gemini returned empty content')
  }

  return text
}
