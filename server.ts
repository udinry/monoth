import express from 'express'
import { existsSync, readdirSync, readFileSync, statSync } from 'fs'
import { join, relative } from 'path'

try {
  const envFile = readFileSync(join(import.meta.dirname, '.env'), 'utf8')
  for (const line of envFile.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const eq = trimmed.indexOf('=')
    if (eq === -1) continue
    const key = trimmed.slice(0, eq)
    const val = trimmed.slice(eq + 1)
    if (!process.env[key]) process.env[key] = val
  }
} catch {
  // .env is optional in production if vars are supplied by the service manager.
}

const app = express()
app.use(express.json())

const apiDir = join(import.meta.dirname, 'api')
const distDir = join(import.meta.dirname, 'dist')

type RouteHandler = (req: express.Request, res: express.Response) => void | Promise<void>

function findRoutes(dir: string): string[] {
  const files: string[] = []
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) {
      files.push(...findRoutes(full))
    } else if (entry.endsWith('.ts') && !entry.startsWith('_')) {
      files.push(full)
    }
  }
  return files
}

const routeMap = new Map<string, RouteHandler>()

async function loadRoutes() {
  const files = findRoutes(apiDir)

  for (const file of files) {
    const rel = relative(apiDir, file).replace(/\.ts$/, '').replace(/\\/g, '/')
    const route = `/api/${rel}`
    try {
      const mod = await import(`file://${file}`)
      const handler = mod.default
      if (typeof handler === 'function') {
        routeMap.set(route, handler)
        console.log(`  ${route}`)
      }
    } catch (error) {
      const message = error instanceof Error ? error.message.split('\n')[0] : 'import error'
      console.log(`  ${route} (SKIPPED: ${message})`)
    }
  }
}

async function start() {
  console.log('Loading API routes...')
  await loadRoutes()
  console.log('')

  app.use((req, res, next) => {
    const handler = routeMap.get(req.path)
    if (!handler) {
      next()
      return
    }

    Promise.resolve(handler(req, res)).catch((error) => {
      console.error(`Route failed for ${req.path}:`, error)
      if (!res.headersSent) {
        res.status(500).json({ error: 'Internal server error' })
      }
    })
  })

  if (!existsSync(distDir)) {
    throw new Error(`Build output not found at ${distDir}. Run "npm run build" first.`)
  }

  app.use(express.static(distDir, { index: false }))
  app.use((req, res, next) => {
    if (req.path.startsWith('/api/')) {
      next()
      return
    }
    res.sendFile(join(distDir, 'index.html'))
  })

  const port = Number(process.env.PORT || 3001)
  const host = process.env.HOST || '127.0.0.1'

  const server = app.listen(port, host, () => {
    console.log(`Monoth server running at http://${host}:${port}`)
  })

  const shutdown = () => {
    server.close(() => process.exit(0))
    setTimeout(() => process.exit(0), 1000).unref()
  }

  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
}

start().catch((error) => {
  console.error(error)
  process.exit(1)
})
