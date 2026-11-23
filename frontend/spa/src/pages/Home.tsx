import { useState } from 'react'
import { AccionablesPanel } from '../components/trazada/AccionablesPanel'
import { CameraView } from '../components/trazada/CameraView'
import { NarrationPanel } from '../components/trazada/NarrationPanel'
import { PlaybackBar } from '../components/trazada/PlaybackBar'
import { RunnerList, RunnerStats } from '../components/trazada/RunnerList'
import { SideNav, type SectionId } from '../components/trazada/SideNav'
import { StadiumPanel } from '../components/trazada/StadiumPanel'
import { TacticsPanel } from '../components/trazada/TacticsPanel'
import { TopViewZoom } from '../components/trazada/TopViewZoom'
import { UploadPanel } from '../components/trazada/UploadPanel'
import { Button, Figure, PageTitle, Pending } from '../components/trazada/ui'
import { NavActions } from '../navActions'
import { frameAt } from '../trazada/adapter'
import { fmtNum, fmtSeconds } from '../trazada/format'
import type { Race } from '../trazada/types'
import { usePlayback } from '../trazada/usePlayback'

/** Pantalla principal de TRAZADA: subir un video y ver lo que el backend encontró en él. */
export default function Home() {
  // La carrera vive solo en memoria: sale de procesar el video del usuario contra la API.
  const [race, setRace] = useState<Race | null>(null)
  const replace = (next: Race | null) => {
    if (race?.video.url?.startsWith('blob:')) URL.revokeObjectURL(race.video.url)
    setRace(next)
  }

  if (!race)
    return (
      <div className="flex flex-col gap-10">
        <PageTitle
          title="Mira la carrera que el cronómetro no ve."
          lede="Sube el video de una curva: TRAZADA sigue a cada corredor cuadro a cuadro y lo ubica en la pista."
        />
        <UploadPanel onReady={replace} />
      </div>
    )
  // key: al cambiar de video, la pantalla parte de cero (tiempo, corredor elegido…)
  return <RaceScreen key={race.video.url} race={race} onNewUpload={() => replace(null)} />
}

/** Título con valor: qué se midió y en cuántos metros de pista. */
function raceTitle(race: Race) {
  const n = race.runners.length
  const who = `${n} ${n === 1 ? 'corredor' : 'corredores'}`
  if (!race.camera) return `${who} seguidos en ${fmtNum(race.video.duration, 1)} s`
  const meters = Math.abs(race.camera.span[1] - race.camera.span[0])
  return `${who} en ${fmtNum(meters, 0)} m de pista`
}

function RaceScreen({ race, onNewUpload }: { race: Race; onNewUpload: () => void }) {
  // El reloj es uno solo para todas las secciones: al cambiar de vista se sigue en el mismo instante.
  const { t, playing, toggle, seek } = usePlayback(race.video.duration)
  const [section, setSection] = useState<SectionId>('resumen')
  const [overlay, setOverlay] = useState(true)
  const [selectedId, setSelectedId] = useState(race.defaultId ?? race.runners[0]?.id)
  const frameIndex = frameAt(race.frames, t)

  const facts = [
    race.title,
    race.pipeline ? `${race.pipeline.detector} + ${race.pipeline.tracker}` : undefined,
    `${fmtSeconds(race.video.duration)} · ${race.frames.length} cuadros`,
    race.hasAthletes && race.raw.zones
      ? `Prueba ${fmtNum(race.raw.zones.distance, 0)} m`
      : race.camera
        ? `Tramo ${fmtNum(race.camera.span[0], 0)}–${fmtNum(race.camera.span[1], 0)} m`
        : undefined,
  ].filter((f): f is string => !!f)

  return (
    <div className="flex flex-col gap-8">
      <NavActions>
        <Button onClick={onNewUpload}>Subir otro video</Button>
      </NavActions>

      <PageTitle title={raceTitle(race)} facts={facts} />
      {race.note && <Pending>{race.note}</Pending>}

      <div className="grid items-start gap-x-10 gap-y-6 lg:grid-cols-[200px_minmax(0,1fr)]">
        <SideNav active={section} onSelect={setSection} />

        <div className="flex min-w-0 flex-col gap-[var(--section-gap)]">
          {section === 'resumen' && (
            <Resumen
              race={race}
              t={t}
              playing={playing}
              onToggle={toggle}
              onSeek={seek}
              overlay={overlay}
              onOverlay={setOverlay}
              frameIndex={frameIndex}
              selectedId={selectedId}
              onSelect={setSelectedId}
            />
          )}

          {section === 'escenario' && (
            <StadiumPanel
              race={race}
              t={t}
              playing={playing}
              onToggle={toggle}
              onSeek={seek}
              selectedId={selectedId}
              onSelect={setSelectedId}
            />
          )}

          {section === 'accionables' && (
            <AccionablesPanel
              key={`coach-${race.video.url}`}
              race={race}
              selectedId={selectedId}
              onSelect={setSelectedId}
            />
          )}
        </div>
      </div>
    </div>
  )
}

type ResumenProps = {
  race: Race
  t: number
  playing: boolean
  onToggle: () => void
  onSeek: (t: number) => void
  overlay: boolean
  onOverlay: (v: boolean) => void
  frameIndex: number
  selectedId: number | undefined
  onSelect: (id: number) => void
}

/** El resumen: lo que el detector vio en el video y lo que el módulo de atletas midió en la pista. */
function Resumen({
  race,
  t,
  playing,
  onToggle,
  onSeek,
  overlay,
  onOverlay,
  frameIndex,
  selectedId,
  onSelect,
}: ResumenProps) {
  const frame = race.frames[frameIndex]
  const selected = race.runners.find((r) => r.id === selectedId)
  const zone = frame?.zone !== undefined ? (race.camera?.names[frame.zone] ?? `Zona ${frame.zone}`) : undefined

  // Atletas medidos en este cuadro: ritmo medio y cuántos metros separan al primero del último.
  const seenNow = (frame?.athletes ?? []).filter((a) => a.visible)
  const meanV = seenNow.reduce((sum, a) => sum + a.v, 0) / Math.max(1, seenNow.length)
  const spread = seenNow.length ? Math.max(...seenNow.map((a) => a.x)) - Math.min(...seenNow.map((a) => a.x)) : 0

  const mapTitle = race.hasAthletes ? 'Dónde está cada atleta' : 'Dónde mira la cámara'

  return (
    <>
      <div className="grid items-start gap-[var(--section-gap)] lg:grid-cols-[minmax(0,1fr)_340px]">
        <Figure title="Cámara" flush meta={`${frame?.runners.length ?? 0} en pantalla · ${fmtSeconds(t)}`}>
          <div className="relative">
            <CameraView
              race={race}
              frameIndex={frameIndex}
              t={t}
              playing={playing}
              showOverlay={overlay}
              selectedId={selectedId}
              onSelect={onSelect}
            />
            {zone && (
              <span className="label glass pointer-events-none absolute top-3 right-3 rounded-ui px-2.5 py-1 text-fg">
                {zone}
              </span>
            )}
          </div>
          <PlaybackBar race={race} t={t} playing={playing} onToggle={onToggle} onSeek={onSeek}>
            <Toggle checked={overlay} onChange={onOverlay} label="Capa del detector" />
          </PlaybackBar>
        </Figure>

        <RunnerList race={race} frameIndex={frameIndex} selectedId={selectedId} onSelect={onSelect} />
      </div>

      {/* key: al cambiar de video, el relato anterior se descarta sin efectos raros */}
      <NarrationPanel key={race.video.url} race={race} t={t} playing={playing} />

      {/* Pronóstico y tácticas: un extra que se pide después de mostrar la carrera */}
      <TacticsPanel
        key={`tactics-${race.video.url}`}
        race={race}
        t={t}
        selectedId={selectedId}
        onSelect={onSelect}
      />

      <div className="grid gap-[var(--section-gap)] lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        {race.camera && (
          <Figure title={mapTitle} flush meta="Pista de 400 m · carriles ensanchados">
            <TopViewZoom race={race} frameIndex={frameIndex} selectedId={selectedId} title={mapTitle} />
            <dl className="grid grid-cols-3 gap-2 px-6 pt-2 pb-6">
              {race.hasAthletes ? (
                <>
                  <Stat term="Atletas medidos" value={`${seenNow.length} de ${race.runners.length}`} />
                  <Stat term="Ritmo del grupo" value={seenNow.length ? `${fmtNum(meanV, 1)} m/s` : '—'} />
                  <Stat term="Primero a último" value={seenNow.length > 1 ? `${fmtNum(spread, 0)} m` : '—'} />
                </>
              ) : (
                <>
                  <Stat
                    term="Tramo enfocado"
                    value={`${fmtNum(race.camera!.span[0], 0)}–${fmtNum(race.camera!.span[1], 0)} m`}
                  />
                  <Stat term="Cambios de plano" value={`${race.camera.cuts.length}`} />
                  <Stat term="Barrido" value={frame?.focusV !== undefined ? `${fmtNum(frame.focusV, 1)} m/s` : '—'} />
                </>
              )}
            </dl>
          </Figure>
        )}

        {selected && (
          <Figure title="Ficha del corredor" meta={`${race.hasAthletes ? 'Atleta' : 'Corredor'} ${selected.label}`}>
            <RunnerStats race={race} selectedId={selected.id} frameIndex={frameIndex} />
          </Figure>
        )}
      </div>
    </>
  )
}

function Stat({ term, value }: { term: string; value: string }) {
  return (
    <div className="bento flex min-h-20 flex-col justify-between p-3">
      <dt className="label text-muted">{term}</dt>
      <dd className="text-xl font-semibold whitespace-nowrap">{value}</dd>
    </div>
  )
}

function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 text-sm text-muted select-none">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  )
}
