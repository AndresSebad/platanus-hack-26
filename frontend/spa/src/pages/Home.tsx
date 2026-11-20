export default function Home() {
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
        <p className="text-sm text-slate-400">
          Edita <code className="rounded bg-slate-800 px-1.5 py-0.5 text-emerald-400">src/pages/Home.tsx</code>{' '}
          y guarda para probar el HMR.
        </p>
      </div>
    </section>
  )
}
