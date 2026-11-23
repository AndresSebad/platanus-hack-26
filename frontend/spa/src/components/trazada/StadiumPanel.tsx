import { lazy, Suspense, useState } from 'react'
import { athletesAt } from '../../trazada/adapter'
import { fmtNum, fmtSeconds } from '../../trazada/format'
import type { Race } from '../../trazada/types'
import { PlaybackBar } from './PlaybackBar'
import type { CamMode } from './Stadium3D'
import { Figure, Pending } from './ui'

// three.js solo se descarga al abrir esta sección: quien mira el resumen no paga por el 3D.
const Stadium3D = lazy(() => import('./Stadium3D').then((m) => ({ default: m.Stadium3D })))

type Props = {
  race: Race
  t: number
  playing: boolean
  onToggle: () => void
  onSeek: (t: number) => void
  selectedId?: number
  onSelect: (id: number) => void
}

const MODES: { id: CamMode; label: string; hint: string }[] = [
  { id: 'persecucion', label: 'Persecución', hint: 'detrás del atleta elegido' },
  { id: 'transmision', label: 'Transmisión', hint: 'la cámara de la curva' },
  { id: 'estadio', label: 'Estadio', hint: 'libre: arrastra para girar' },
]

/**
 * La carrera dentro del estadio. Es la misma medición que la vista cenital —misma pista,
 * mismas posiciones— pero a la altura de los ojos: ahí se ve lo que un plano cenital no
 * cuenta, que es cuánto le cuesta a cada uno ir por fuera y a quién tiene pegado al hombro.
 */
export function StadiumPanel({ race, t, playing, onToggle, onSeek, selectedId, onSelect }: Props) {
  const [mode, setMode] = useState<CamMode>('persecucion')

  if (!race.hasAthletes) {
    return (
      <Figure title="Visualizador 3D">
        <Pending>
          Para reconstruir la carrera en el estadio hace falta la posición de cada atleta en la pista, y en este
          video no se pudo medir. Con un plano donde se vean los carriles y el bordillo, el módulo de atletas la
          calcula y los corredores aparecen aquí.
        </Pending>
      </Figure>
    )
  }

  const athletes = athletesAt(race, t)
  const me = athletes.find((a) => a.id === selectedId)
  const leader = athletes.reduce<typeof me>((best, a) => (!best || a.x > best.x ? a : best), undefined)
  const gap = me && leader ? leader.x - me.x : undefined
  const current = MODES.find((m) => m.id === mode)!

  return (
    <Figure title="Visualizador 3D" flush meta={`${athletes.length} en pista · ${current.hint}`}>
      <div className="relative aspect-[16/9] w-full overflow-hidden bg-paper2">
        <Suspense fallback={<div className="grid h-full place-items-center"><Pending>Cargando el estadio…</Pending></div>}>
          <Stadium3D race={race} t={t} selectedId={selectedId} onSelect={onSelect} mode={mode} />
        </Suspense>

        {/* Marcador, como en una transmisión: el reloj y lo que le pasa al atleta elegido ahora. */}
        <div className="pointer-events-none absolute top-3 left-3 flex flex-col gap-1.5">
          <span className="glass label rounded-ui px-3 py-1.5 text-fg">{fmtSeconds(t)}</span>
          {me && (
            <div className="glass flex flex-col gap-1 rounded-inner px-3 py-2.5">
              <HudRow label="Atleta" value={`#${me.id}`} />
              <HudRow label="Puesto" value={`${me.rank}.º`} />
              <HudRow label="Velocidad" value={`${fmtNum(me.v, 1)} m/s`} />
              <HudRow label="Calle" value={`${me.lane}`} />
              {gap !== undefined && (
                <HudRow label="Al líder" value={gap < 0.1 ? 'lidera' : `−${fmtNum(gap, 1)} m`} />
              )}
            </div>
          )}
        </div>

        {/* Cámaras: el mismo gesto que elegir plano en una realización. */}
        <div className="glass absolute top-3 right-3 flex gap-0.5 rounded-ui p-0.5">
          {MODES.map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => setMode(m.id)}
              aria-pressed={m.id === mode}
              title={m.hint}
              className={`label min-h-9 rounded-ui px-3 transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 ${
                m.id === mode ? 'bg-fg text-bg' : 'text-fg hover:bg-paper2'
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>

        {!me && (
          <p className="glass label pointer-events-none absolute bottom-3 left-3 rounded-ui px-3 py-1.5 text-muted">
            Elige un atleta para seguirlo
          </p>
        )}
      </div>

      <PlaybackBar race={race} t={t} playing={playing} onToggle={onToggle} onSeek={onSeek} />

      {/* A quién sigue la cámara. En el escenario también se puede hacer clic sobre el corredor. */}
      <div className="flex flex-wrap items-center gap-2 px-6 pb-5">
        <span className="label mr-1 text-muted">Seguir a</span>
        {race.runners.map((r) => {
          const on = r.id === selectedId
          const live = athletes.find((a) => a.id === r.id)
          return (
            <button
              key={r.id}
              type="button"
              onClick={() => onSelect(r.id)}
              aria-pressed={on}
              className={`inline-flex min-h-9 items-center gap-2 rounded-ui px-3 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 ${
                on ? 'bg-fg text-bg' : 'bg-paper2 text-fg hover:bg-line'
              } ${live ? '' : 'opacity-40'}`}
            >
              <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: r.color }} aria-hidden="true" />
              {r.label}
            </button>
          )
        })}
      </div>
    </Figure>
  )
}

function HudRow({ label, value }: { label: string; value: string }) {
  return (
    <span className="flex items-baseline justify-between gap-5 whitespace-nowrap">
      <span className="label text-muted">{label}</span>
      <span className="text-sm font-semibold tabular-nums">{value}</span>
    </span>
  )
}
