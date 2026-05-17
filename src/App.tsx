import { useEffect } from 'react'
import { BrowserRouter, Navigate, Routes, Route } from 'react-router-dom'
import { Analytics } from '@vercel/analytics/react'
import { ThemeProvider } from '@/components/theme-provider'
import { ErrorBoundary } from '@/components/ErrorBoundary'
import { ToastContainer } from '@/components/Toast'
import { Landing } from '@/pages/Landing'
import { Dashboard } from '@/pages/Dashboard'
import { CommandPalette } from '@/components/CommandPalette'
import { KeyboardHelp } from '@/components/KeyboardHelp'
import { useLayoutStore } from '@/stores'
import { useTheme } from '@/components/theme-provider'
import { useAlertChecker } from '@/hooks/use-alert-checker'
import { applyStoredLayout, fetchAccountMarketsLayout, hasLocalLayoutConfig } from '@/services/udbhav-layout'

function AppInner() {
  const toggleLock = useLayoutStore((s) => s.toggleLock)
  const applyLayout = useLayoutStore((s) => s.applyLayout)
  const { theme, setTheme } = useTheme()
  useAlertChecker()

  useEffect(() => {
    let cancelled = false

    async function initLayout() {
      if (hasLocalLayoutConfig()) return

      try {
        const accountLayout = await fetchAccountMarketsLayout()
        if (cancelled) return
        if (accountLayout.layout) {
          applyStoredLayout(accountLayout.layout)
          return
        }
      } catch {
        // Fall through to the default preset if account sync is unavailable.
      }

      if (!cancelled) {
        applyLayout('markets')
      }
    }

    initLayout()
    return () => {
      cancelled = true
    }
  }, [applyLayout])

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const tag = (e.target as HTMLElement)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA') return

      if (e.key === '/') {
        e.preventDefault()
        window.dispatchEvent(new CustomEvent('monoth:open-command'))
      } else if (e.key === 'D' || e.key === 'd') {
        setTheme(theme === 'dark' ? 'light' : theme === 'light' ? 'system' : 'dark')
      } else if (e.key === 'L' || e.key === 'l') {
        toggleLock()
      } else if (e.key === 'R' || e.key === 'r') {
        window.dispatchEvent(new CustomEvent('monoth:refresh-all'))
        window.dispatchEvent(new CustomEvent('monoth:toast', { detail: 'Refreshing all panels...' }))
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [toggleLock, theme, setTheme])

  return (
    <>
      <Routes>
        <Route path="/" element={<Navigate to="/dashboard" replace />} />
        <Route path="/dashboard" element={<Dashboard />} />
        <Route path="/landing" element={<Landing />} />
        <Route path="/symbol/:ticker" element={<Dashboard />} />
      </Routes>
      <CommandPalette />
      <KeyboardHelp />
      <ToastContainer />
    </>
  )
}

export default function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider defaultTheme="light">
        <BrowserRouter basename={import.meta.env.BASE_URL}>
          <AppInner />
        </BrowserRouter>
        <Analytics />
      </ThemeProvider>
    </ErrorBoundary>
  )
}
