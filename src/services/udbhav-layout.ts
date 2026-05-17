import { usePanelStore } from '@/stores'
import { useLayoutStore } from '@/stores/layout-store'
import { useSpanStore } from '@/stores/span-store'
import type { PanelConfig } from '@/types'

const ACTIVE_LAYOUT_KEY = 'monoth-active-layout'
const ENABLED_PANELS_KEY = 'monoth-enabled-panels'
const PANEL_ORDER_KEY = 'monoth-panel-order'
const PANEL_SPANS_KEY = 'monoth-panel-spans'

interface SavedPanelState {
  id: string
  enabled: boolean
}

interface SavedSpanState {
  col: number
  row: number
}

export interface SavedMarketsLayout {
  activeLayoutId: string | null
  panels: SavedPanelState[]
  panelOrder: string[]
  spans: Record<string, SavedSpanState>
}

interface AccountLayoutResponse {
  authenticated: boolean
  layout: SavedMarketsLayout | null
  saved_at?: string | null
}

function persistPanels(panels: PanelConfig[]) {
  localStorage.setItem(
    ENABLED_PANELS_KEY,
    JSON.stringify(panels.filter((panel) => panel.enabled).map((panel) => panel.id)),
  )
  localStorage.setItem(
    PANEL_ORDER_KEY,
    JSON.stringify(panels.map((panel) => panel.id)),
  )
}

function persistSpans(spans: Record<string, SavedSpanState>) {
  localStorage.setItem(PANEL_SPANS_KEY, JSON.stringify(spans))
}

function persistActiveLayout(activeLayoutId: string | null) {
  if (activeLayoutId) {
    localStorage.setItem(ACTIVE_LAYOUT_KEY, activeLayoutId)
    return
  }
  localStorage.removeItem(ACTIVE_LAYOUT_KEY)
}

export function hasLocalLayoutConfig(): boolean {
  return [ACTIVE_LAYOUT_KEY, ENABLED_PANELS_KEY, PANEL_ORDER_KEY, PANEL_SPANS_KEY].some(
    (key) => Boolean(localStorage.getItem(key)),
  )
}

export function captureCurrentLayout(): SavedMarketsLayout {
  const panels = usePanelStore.getState().panels
  return {
    activeLayoutId: useLayoutStore.getState().activeLayoutId,
    panels: panels.map((panel) => ({ id: panel.id, enabled: panel.enabled })),
    panelOrder: panels.map((panel) => panel.id),
    spans: useSpanStore.getState().spans,
  }
}

export function applyStoredLayout(layout: SavedMarketsLayout) {
  const currentPanels = usePanelStore.getState().panels
  const panelById = new Map<string, PanelConfig>(currentPanels.map((panel) => [panel.id, panel]))
  const enabledById = new Map((layout.panels || []).map((panel) => [panel.id, panel.enabled]))
  const savedOrder = Array.isArray(layout.panelOrder) ? layout.panelOrder : []
  const orderedIds = [
    ...savedOrder.filter((id) => panelById.has(id)),
    ...currentPanels.map((panel) => panel.id).filter((id) => !savedOrder.includes(id)),
  ]

  const nextPanels = orderedIds
    .map((id) => panelById.get(id))
    .filter((panel): panel is PanelConfig => Boolean(panel))
    .map((panel) => ({
      ...panel,
      enabled: enabledById.has(panel.id) ? Boolean(enabledById.get(panel.id)) : panel.enabled,
    }))

  const nextSpans =
    layout.spans && typeof layout.spans === 'object'
      ? layout.spans
      : {}

  usePanelStore.setState({ panels: nextPanels })
  useSpanStore.setState({ spans: nextSpans })
  useLayoutStore.setState({ activeLayoutId: layout.activeLayoutId ?? null })

  persistPanels(nextPanels)
  persistSpans(nextSpans)
  persistActiveLayout(layout.activeLayoutId ?? null)
}

export async function fetchAccountMarketsLayout(): Promise<AccountLayoutResponse> {
  const response = await fetch('/account/markets-layout', {
    credentials: 'include',
  })

  if (response.status === 401) {
    return { authenticated: false, layout: null }
  }
  if (!response.ok) {
    throw new Error(`Layout fetch failed with status ${response.status}`)
  }
  return response.json()
}

export async function saveAccountMarketsLayout() {
  const response = await fetch('/account/markets-layout', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ layout: captureCurrentLayout() }),
  })

  if (response.status === 401) {
    return { authenticated: false, saved_at: null as string | null }
  }
  if (!response.ok) {
    throw new Error(`Layout save failed with status ${response.status}`)
  }
  return response.json() as Promise<{ authenticated: boolean; saved_at: string | null }>
}
