import { useEffect, useRef, useState } from 'react'
import { askCoach, fetchPlan, type CoachAction, type CoachAthlete, type CoachPlan, type CoachTurn } from '../../trazada/coach'
import type { Race } from '../../trazada/types'
import { Button, Figure, Pending } from './ui'

type Props = {
  race: Race
  selectedId?: number
  onSelect: (id: number) => void
}

type Load =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; plan: CoachPlan }

/**
 * Accionables: qué corregir en la próxima carrera, atleta por atleta, y un chat para
 * repreguntar. Todo sale de lo que ya se midió; el backend es el que habla con el modelo
 * y descarta cualquier cifra que no esté en la medición.
 */
export function AccionablesPanel({ race, selectedId, onSelect }: Props) {
  const [load, setLoad] = useState<Load>({ kind: 'loading' })
  const [focus, setFocus] = useState<{ athlete: CoachAthlete | null; loading: boolean }>({
    athlete: null,
    loading: false,
  })
  const [turns, setTurns] = useState<CoachTurn[]>([])
  const [draft, setDraft] = useState('')
  const [asking, setAsking] = useState(false)
  const [chatError, setChatError] = useState<string | null>(null)

  // Una sola generación por carrera: abrir y cerrar la sección no vuelve a gastar modelo.
  // El componente se monta de cero con cada video (key en Home), así que el estado inicial
  // ya es el correcto y el efecto solo habla con el backend.
  useEffect(() => {
    if (!race.hasAthletes) return
    const ctrl = new AbortController()
    fetchPlan(race, undefined, ctrl.signal)
      .then((plan) => setLoad({ kind: 'ready', plan }))
      .catch((e: unknown) => {
        if (ctrl.signal.aborted) return
        setLoad({ kind: 'error', message: e instanceof Error ? e.message : 'No se pudo generar el plan' })
      })
    return () => ctrl.abort()
  }, [race])

  const athletes = load.kind === 'ready' ? load.plan.athletes : []
  const wanted = selectedId ?? athletes[0]?.id
  const detail =
    focus.athlete?.id === wanted
      ? focus.athlete
      : (athletes.find((a) => a.id === wanted) ?? athletes[0] ?? null)

  if (!race.hasAthletes) {
    return (
      <Figure title="Accionables">
        <Pending>
          Los accionables necesitan la posición de cada atleta sobre la pista, y en este video no se pudo
          medir. Con un plano donde se vean los carriles y el bordillo, el módulo de atletas la calcula y aquí
          aparece qué corregir en cada caso.
        </Pending>
      </Figure>
    )
  }

  const regenerate = (id: number) => {
    onSelect(id)
    setFocus({ athlete: null, loading: true })
    fetchPlan(race, id)
      .then((plan) => setFocus({ athlete: plan.athletes[0] ?? null, loading: false }))
      .catch(() => setFocus({ athlete: null, loading: false }))
  }

  return (
    <div className="flex flex-col gap-[var(--section-gap)]">
      <Figure
        title="Qué corregir"
        meta={
          load.kind === 'ready'
            ? `${athletes.length} atletas · ${load.plan.source === 'llm' ? 'Guion de Claude' : 'Reglas sobre la medición'}`
            : undefined
        }
      >
        {load.kind === 'loading' && <Pending>Leyendo la medición y armando las acciones, atleta por atleta.</Pending>}
        {load.kind === 'error' && <Pending>{load.message}</Pending>}

        {load.kind === 'ready' && (
          <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,260px)_minmax(0,1fr)]">
            <ol className="-mx-2 flex gap-1 overflow-x-auto px-2 lg:mx-0 lg:flex-col lg:overflow-visible lg:px-0">
              {athletes.map((a) => {
                const on = detail?.id === a.id
                const color = race.runners.find((r) => r.id === a.id)?.color
                return (
                  <li key={a.id} className="shrink-0 lg:shrink">
                    <button
                      type="button"
                      onClick={() => {
                        onSelect(a.id)
                        setFocus({ athlete: null, loading: false })
                      }}
                      aria-pressed={on}
                      className={`flex w-full items-start gap-2.5 rounded-inner px-2 py-2 text-left transition-colors ${
                        on ? 'bg-band' : 'hover:bg-paper2'
                      } focus-visible:outline-2 focus-visible:-outline-offset-2`}
                    >
                      <span
                        className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full"
                        style={{ background: color ?? 'var(--color-other)' }}
                        aria-hidden="true"
                      />
                      <span className="min-w-0">
                        <span className="block text-xl leading-none font-semibold">#{a.id}</span>
                        <span className="mt-1 line-clamp-2 block text-sm leading-snug text-muted">{a.headline}</span>
                      </span>
                    </button>
                  </li>
                )
              })}
            </ol>

            <div className="min-w-0">
              {focus.loading && <Pending>Pidiendo los accionables de ese atleta…</Pending>}
              {!focus.loading && !detail && (
                <div className="flex flex-col items-start gap-3">
                  <p className="text-sm text-muted">
                    {selectedId === undefined
                      ? 'Elige un atleta para ver sus acciones.'
                      : `El #${selectedId} no está entre los atletas detallados.`}
                  </p>
                  {selectedId !== undefined && (
                    <Button onClick={() => regenerate(selectedId)}>Generar los del #{selectedId}</Button>
                  )}
                </div>
              )}
              {!focus.loading && detail && (
                <>
                  <p className="text-xl leading-snug font-semibold tracking-[-0.01em]">{detail.headline}</p>
                  <ol className="mt-4 flex flex-col gap-3">
                    {detail.actions.map((action, i) => (
                      <li key={`${detail.id}-${i}`}>
                        <ActionCard action={action} place={i + 1} />
                      </li>
                    ))}
                  </ol>
                  <p className="label mt-4 text-muted">{load.plan.disclaimer}</p>
                </>
              )}
            </div>
          </div>
        )}
      </Figure>

      <Chat
        race={race}
        focusId={detail?.id ?? selectedId}
        turns={turns}
        setTurns={setTurns}
        draft={draft}
        setDraft={setDraft}
        asking={asking}
        setAsking={setAsking}
        error={chatError}
        setError={setChatError}
      />
    </div>
  )
}

function ActionCard({ action, place }: { action: CoachAction; place: number }) {
  const tone =
    action.urgency === 'alta'
      ? 'bg-band text-hero'
      : action.urgency === 'media'
        ? 'bg-surface text-fg'
        : 'bg-surface text-muted'
  return (
    <div className="rounded-inner bg-paper2 p-4">
      <div className="flex items-start gap-3">
        <span className="label mt-1 shrink-0 text-muted tabular-nums">{place}</span>
        <h3 className="min-w-0 flex-1 text-xl leading-tight font-semibold tracking-[-0.01em]">{action.title}</h3>
        <span className={`label shrink-0 rounded-ui px-2.5 py-1 ${tone}`}>
          {action.urgency === 'alta' ? 'Prioridad alta' : action.urgency === 'media' ? 'Prioridad media' : 'Cuando pueda'}
        </span>
      </div>
      <p className="mt-2 text-sm leading-relaxed text-pretty text-muted">{action.detail}</p>
      {action.evidence && (
        <p className="label mt-3 inline-flex rounded-ui bg-surface px-3 py-1.5 text-fg tabular-nums">
          {action.evidence}
        </p>
      )}
    </div>
  )
}

type ChatProps = {
  race: Race
  focusId?: number
  turns: CoachTurn[]
  setTurns: (turns: CoachTurn[]) => void
  draft: string
  setDraft: (v: string) => void
  asking: boolean
  setAsking: (v: boolean) => void
  error: string | null
  setError: (v: string | null) => void
}

const SUGGESTIONS = [
  '¿Quién pierde más metros por fuera?',
  '¿Cuándo conviene atacar?',
  '¿Cómo mejora su ritmo?',
]

/**
 * El chat. No es un asistente general: el backend le pasa al modelo la hoja de hechos de ESTA
 * carrera y descarta cualquier cifra que no esté medida, así que no puede inventar tiempos.
 */
function Chat({
  race,
  focusId,
  turns,
  setTurns,
  draft,
  setDraft,
  asking,
  setAsking,
  error,
  setError,
}: ChatProps) {
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [turns.length, asking])

  const send = (question: string) => {
    const text = question.trim()
    if (!text || asking) return
    setError(null)
    setDraft('')
    const history = turns.slice(-8)
    setTurns([...turns, { role: 'user', text }])
    setAsking(true)
    askCoach(race, text, history, focusId)
      .then((answer) => setTurns([...turns, { role: 'user', text }, { role: 'assistant', text: answer.answer }]))
      .catch((e: unknown) => {
        setError(e instanceof Error ? e.message : 'No se pudo responder')
        setTurns([...turns, { role: 'user', text }])
      })
      .finally(() => setAsking(false))
  }

  return (
    <Figure
      title="Pregúntale al entrenador"
      meta={focusId !== undefined ? `en foco: #${focusId}` : 'sobre la carrera'}
      bodyClassName="flex flex-col gap-4"
    >
      <div className="max-h-80 min-h-24 overflow-y-auto rounded-inner bg-paper2 p-4" aria-live="polite">
        {turns.length === 0 && (
          <p className="text-sm leading-relaxed text-muted">
            Contesta solo con lo que se midió en este clip: posiciones, calle, velocidad, metros extra y el
            pronóstico. Puedes preguntarle por un atleta, por las curvas o por cuándo atacar.
          </p>
        )}
        <ol className="flex flex-col gap-3">
          {turns.map((turn, i) => (
            <li key={i} className={turn.role === 'user' ? 'flex justify-end' : ''}>
              <p
                className={`max-w-[46ch] rounded-inner px-3 py-2 text-sm leading-relaxed whitespace-pre-line ${
                  turn.role === 'user' ? 'bg-fg text-bg' : 'bg-surface text-fg'
                }`}
              >
                {turn.text}
              </p>
            </li>
          ))}
          {asking && <li className="label text-muted">Pensando con las cifras del clip…</li>}
        </ol>
        <div ref={end} />
      </div>

      {error && <p className="text-sm text-loss">{error}</p>}

      <div className="flex flex-wrap gap-2">
        {SUGGESTIONS.map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => send(s)}
            disabled={asking}
            className="min-h-9 rounded-ui bg-paper2 px-3 text-sm text-fg transition-colors hover:bg-line disabled:opacity-50"
          >
            {s}
          </button>
        ))}
      </div>

      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          send(draft)
        }}
      >
        <label className="sr-only" htmlFor="coach-question">
          Tu pregunta
        </label>
        <input
          id="coach-question"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={focusId !== undefined ? `Pregunta por el #${focusId}…` : 'Pregunta por la carrera…'}
          maxLength={600}
          className="min-h-11 min-w-0 flex-1 rounded-ui bg-paper2 px-4 text-sm text-fg placeholder:text-muted focus-visible:outline-2 focus-visible:outline-offset-2"
        />
        <Button type="submit" variant="primary" disabled={asking || !draft.trim()}>
          Preguntar
        </Button>
      </form>
    </Figure>
  )
}
