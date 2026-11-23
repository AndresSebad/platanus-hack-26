import type { ReactNode } from 'react'

export type SectionId = 'resumen' | 'escenario' | 'accionables'

export type Section = {
  id: SectionId
  label: string
  /** Una línea que dice qué se ve ahí: el menú también explica el producto. */
  hint: string
  icon: ReactNode
}

const SECTIONS: Section[] = [
  { id: 'resumen', label: 'Resumen', hint: 'La carrera medida', icon: <SummaryIcon /> },
  { id: 'escenario', label: 'Visualizador 3D', hint: 'La pista por dentro', icon: <CubeIcon /> },
  { id: 'accionables', label: 'Accionables', hint: 'Qué hacer con esto', icon: <SparkIcon /> },
]

type Props = {
  active: SectionId
  onSelect: (id: SectionId) => void
}

/**
 * Menú de la carrera. En pantalla ancha es una columna pegada al borde; en angosta, una fila
 * de pestañas que se desliza. El activo va en tinta plena: el naranja sigue reservado para
 * el corredor elegido.
 */
export function SideNav({ active, onSelect }: Props) {
  return (
    <nav aria-label="Secciones de la carrera" className="lg:sticky lg:top-20">
      <ul className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-1 lg:mx-0 lg:flex-col lg:overflow-visible lg:px-0 lg:pb-0">
        {SECTIONS.map((s) => {
          const on = s.id === active
          return (
            <li key={s.id} className="shrink-0 lg:shrink">
              <button
                type="button"
                onClick={() => onSelect(s.id)}
                aria-current={on ? 'page' : undefined}
                className={`flex min-h-11 w-full items-center gap-3 rounded-inner px-3 py-2 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 ${
                  on ? 'bg-fg text-bg' : 'text-fg hover:bg-surface'
                }`}
              >
                <span className={`shrink-0 ${on ? '' : 'text-muted'}`} aria-hidden="true">
                  {s.icon}
                </span>
                <span className="min-w-0">
                  <span className="block text-sm leading-tight font-semibold whitespace-nowrap">{s.label}</span>
                  <span className={`label hidden whitespace-nowrap lg:block ${on ? 'opacity-70' : 'text-muted'}`}>
                    {s.hint}
                  </span>
                </span>
              </button>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}

const stroke = {
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.6,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
} as const

function SummaryIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true" {...stroke}>
      <rect x="2.5" y="2.5" width="5.5" height="5.5" rx="1.4" />
      <rect x="10" y="2.5" width="5.5" height="5.5" rx="1.4" />
      <rect x="2.5" y="10" width="5.5" height="5.5" rx="1.4" />
      <rect x="10" y="10" width="5.5" height="5.5" rx="1.4" />
    </svg>
  )
}

function CubeIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true" {...stroke}>
      <path d="M9 1.8 15.6 5.4v7.2L9 16.2 2.4 12.6V5.4z" />
      <path d="M2.4 5.4 9 9l6.6-3.6M9 9v7.2" />
    </svg>
  )
}

function SparkIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true" {...stroke}>
      <path d="M9 1.8 10.7 6.3 15.2 8 10.7 9.7 9 14.2 7.3 9.7 2.8 8l4.5-1.7z" />
      <path d="M14 12.5 14.7 14.3 16.5 15l-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7z" />
    </svg>
  )
}
