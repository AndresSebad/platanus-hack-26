import { useEffect, useState } from 'react'

type HealthResponse = {
  status: string
  env: string
  version: string
}

type ApiState =
  | { kind: 'loading' }
  | { kind: 'ok'; health: HealthResponse }
  | { kind: 'error'; message: string }

export default function Home() {
  const [api, setApi] = useState<ApiState>({ kind: 'loading' })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()

    fetch('/api/health', { signal: controller.signal })
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        return res.json() as Promise<HealthResponse>
      })
      .then((health) => setApi({ kind: 'ok', health }))
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === 'AbortError') return
        setApi({
          kind: 'error',
          message: error instanceof Error ? error.message : 'Error desconocido',
        })
      })

    return () => controller.abort()
  }, [attempt])

  return (
    <section className="space-y-4">
      <h1 className="text-3xl font-bold tracking-tight text-white">
        React + Vite + TypeScript
      </h1>
      <p className="text-slate-300">
        Proyecto configurado con <strong>Tailwind CSS 4</strong> y{' '}
        <strong>React Router 8</strong>.
      </p>

      <div className="rounded-lg border border-slate-800 bg-slate-900 p-4">
        <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
          Estado de la API
        </p>
        <ApiStatus api={api} onRetry={() => setAttempt((value) => value + 1)} />
      </div>

      <div className="rounded-lg border border-slate-800 bg-slate-900 p-4">
        <p className="text-sm text-slate-400">
          Edita{' '}
          <code className="rounded bg-slate-800 px-1.5 py-0.5 text-emerald-400">
            src/pages/Home.tsx
          </code>{' '}
          y guarda para probar el HMR.
        </p>
      </div>
    </section>
  )
}

function ApiStatus({ api, onRetry }: { api: ApiState; onRetry: () => void }) {
  if (api.kind === 'loading') {
    return (
      <p className="flex items-center gap-2 text-sm text-amber-400">
        <span className="h-2 w-2 animate-pulse rounded-full bg-amber-400" />
        Conectando con la API…
      </p>
    )
  }

  if (api.kind === 'ok') {
    return (
      <p className="flex items-center gap-2 text-sm text-emerald-400">
        <span className="h-2 w-2 rounded-full bg-emerald-400" />
        API conectada · env <code className="text-emerald-300">{api.health.env}</code> · v
        {api.health.version}
      </p>
    )
  }

  return (
    <div className="space-y-2">
      <p className="flex items-center gap-2 text-sm text-red-400">
        <span className="h-2 w-2 rounded-full bg-red-400" />
        API no disponible ({api.message})
      </p>
      <button
        type="button"
        onClick={onRetry}
        className="rounded-md bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:bg-slate-700"
      >
        Reintentar
      </button>
    </div>
  )
}
