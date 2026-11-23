import type { ReactNode } from 'react'
import { fmtSeconds } from '../../trazada/format'
import type { Race } from '../../trazada/types'
import { BarcodeScrubber } from './BarcodeScrubber'

type Props = {
  race: Race
  t: number
  playing: boolean
  onToggle: () => void
  onSeek: (t: number) => void
  /** Controles propios de cada vista (la capa del detector, la cámara del 3D…). */
  children?: ReactNode
}

/**
 * Los controles del reloj. Son los mismos para todas las vistas de la carrera: el tiempo es
 * uno solo, así que al cambiar de sección se sigue viendo el mismo instante.
 */
export function PlaybackBar({ race, t, playing, onToggle, onSeek, children }: Props) {
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-2 px-6 py-4">
      <button
        type="button"
        onClick={onToggle}
        aria-label={playing ? 'Pausar' : 'Reproducir'}
        className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-fg text-bg transition-transform hover:scale-105 focus-visible:outline-2 focus-visible:outline-offset-2"
      >
        {playing ? <PauseIcon /> : <PlayIcon />}
      </button>
      <BarcodeScrubber race={race} t={t} onSeek={onSeek} />
      <span className="label whitespace-nowrap text-muted">
        {fmtSeconds(t)} / {fmtSeconds(race.video.duration)}
      </span>
      {children}
    </div>
  )
}

const PlayIcon = () => (
  <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
    <path d="M3 1.5v11l9-5.5z" fill="currentColor" />
  </svg>
)
const PauseIcon = () => (
  <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
    <path d="M3 1.5h3v11H3zM8 1.5h3v11H8z" fill="currentColor" />
  </svg>
)
