import { useEffect, useRef } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { athletesAt } from '../../trazada/adapter'
import { themeColor } from '../../trazada/format'
import { startS } from '../../trazada/pruebas'
import {
  BAND,
  buildStadium,
  heading,
  makeRunner,
  makeTag,
  outward,
  point,
  STRIDE_CYCLE,
  type Figure3D,
  type StadiumColors,
} from '../../trazada/stadium'
import { useTheme } from '../../trazada/theme'
import type { Race } from '../../trazada/types'

/** Desde dónde se mira la carrera. */
export type CamMode = 'persecucion' | 'transmision' | 'estadio'

type Props = {
  race: Race
  /** Reloj del video. */
  t: number
  selectedId?: number
  onSelect: (id: number) => void
  mode: CamMode
}

/**
 * La carrera en 3D: la pista de 400 m de geometry.ts construida en three.js, con un corredor
 * por atleta en la posición (s, d) que midió /api/athletes/. No hay nada inventado en la
 * posición; sí en el escenario (graderías, público, focos), que está para dar escala.
 *
 * La escena se construye UNA vez por carrera y por tema. El reloj entra por una referencia,
 * no por el efecto: así el bucle de dibujo no se reinicia en cada cuadro del video.
 */
export function Stadium3D({ race, t, selectedId, onSelect, mode }: Props) {
  const host = useRef<HTMLDivElement>(null)
  const theme = useTheme()

  // Lo que cambia en cada cuadro viaja por una referencia, no por las dependencias del efecto:
  // el bucle de dibujo lee el último valor sin reconstruir la escena.
  const live = useRef({ t, selectedId, mode, onSelect })
  useEffect(() => {
    live.current = { t, selectedId, mode, onSelect }
  })

  useEffect(() => {
    const el = host.current
    if (!el) return

    const night = theme === 'dark'
    const colors: StadiumColors = {
      skyTop: themeColor('stadium-sky-top'),
      skyBottom: themeColor('stadium-sky-bottom'),
      ground: themeColor('stadium-ground'),
      field: themeColor('stadium-field'),
      trackA: themeColor('stadium-track-a'),
      trackB: themeColor('stadium-track-b'),
      apron: themeColor('stadium-apron'),
      stand: themeColor('stadium-stand'),
      wall: themeColor('stadium-wall'),
      steel: themeColor('stadium-steel'),
      line: themeColor('trackline'),
      pick: themeColor('pick'),
    }

    let renderer: THREE.WebGLRenderer
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' })
    } catch {
      return // sin WebGL no hay escenario; el panel ya muestra el aviso
    }
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1))
    renderer.domElement.className = 'block h-full w-full'
    el.appendChild(renderer.domElement)

    const scene = new THREE.Scene()
    scene.fog = new THREE.Fog(new THREE.Color(colors.skyBottom), 150, 560)

    const camera = new THREE.PerspectiveCamera(58, 16 / 9, 0.3, 2000)
    camera.position.set(0, 90, 160)

    // De día manda el sol; de noche, la luz plana de los focos del estadio.
    scene.add(new THREE.HemisphereLight(new THREE.Color(colors.skyTop), new THREE.Color(colors.ground), night ? 1.9 : 1.5))
    const sun = new THREE.DirectionalLight(0xffffff, night ? 0.5 : 1.5)
    sun.position.set(90, 120, 60)
    scene.add(sun)
    if (night) {
      const flood = new THREE.DirectionalLight(0xfff0d0, 0.9)
      flood.position.set(-80, 110, -70)
      scene.add(flood)
    }

    scene.add(buildStadium(colors, race.raw.zones ? startS(race.raw.zones.distance) : undefined))

    // Un corredor por atleta, con el color que ya tiene en el resto de la pantalla.
    const figures = new Map<number, { figure: Figure3D; tag: THREE.Sprite }>()
    const pickable: THREE.Object3D[] = []
    race.runners.forEach((runner, i) => {
      const figure = makeRunner(runner.color, i, colors.pick)
      const tag = makeTag(runner.label, runner.color)
      figure.group.add(tag)
      figure.group.visible = false
      for (const mesh of figure.pickable) {
        mesh.userData.rid = runner.id
        pickable.push(mesh)
      }
      scene.add(figure.group)
      figures.set(runner.id, { figure, tag })
    })

    const controls = new OrbitControls(camera, renderer.domElement)
    controls.enableDamping = true
    controls.dampingFactor = 0.08
    controls.maxPolarAngle = Math.PI / 2 - 0.03 // no dejar que la cámara se meta bajo el suelo
    controls.minDistance = 25
    controls.maxDistance = 420
    controls.target.set(0, 0, 0)
    controls.enabled = false

    // --- clic en un corredor: elegirlo, igual que en el video y en la lista ---
    const ray = new THREE.Raycaster()
    const pointer = new THREE.Vector2()
    let down: { x: number; y: number } | null = null
    const onPointerDown = (e: PointerEvent) => (down = { x: e.clientX, y: e.clientY })
    const onPointerUp = (e: PointerEvent) => {
      if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 6) return // fue un arrastre
      down = null
      const rect = renderer.domElement.getBoundingClientRect()
      pointer.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1)
      ray.setFromCamera(pointer, camera)
      const hit = ray.intersectObjects(pickable, false)[0]
      const rid = hit?.object.userData.rid
      if (typeof rid === 'number') live.current.onSelect(rid)
    }
    renderer.domElement.addEventListener('pointerdown', onPointerDown)
    renderer.domElement.addEventListener('pointerup', onPointerUp)

    const resize = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect
      if (width === 0 || height === 0) return
      renderer.setSize(width, height, false)
      camera.aspect = width / height
      camera.updateProjectionMatrix()
    })
    resize.observe(el)

    // --- bucle de dibujo ---
    const look = new THREE.Vector3(0, 0, 0)
    const wantPos = new THREE.Vector3(0, 90, 160)
    const wantLook = new THREE.Vector3()
    const dir = new THREE.Vector3()
    const out = new THREE.Vector3()
    const here = new THREE.Vector3()
    let lastMode: CamMode | null = null
    let last = performance.now()
    let raf = 0

    const tick = (now: number) => {
      raf = requestAnimationFrame(tick)
      const dt = Math.min(0.1, (now - last) / 1000)
      last = now
      const { t: clock, selectedId: picked, mode: cam } = live.current

      const samples = athletesAt(race, clock)
      const byId = new Map(samples.map((a) => [a.id, a]))

      for (const [id, { figure, tag }] of figures) {
        const a = byId.get(id)
        if (!a) {
          figure.group.visible = false
          continue
        }
        figure.group.visible = true
        // Al bordillo le dejamos un margen: una medición de 0 m pondría al atleta encima.
        const d = Math.min(BAND - 0.3, Math.max(0.3, a.d))
        figure.group.position.copy(point(a.s, d, 0, here))
        // La figura mira hacia +Z local: se gira hasta alinearla con el sentido de carrera.
        heading(a.s, d, dir)
        figure.group.rotation.y = Math.atan2(dir.x, dir.z)
        // La zancada va atada a los metros corridos, no al reloj: al pausar, se queda quieta.
        figure.pose((a.x / STRIDE_CYCLE) * Math.PI * 2)
        figure.ghost(!a.visible)
        figure.select(id === picked)
        tag.scale.setScalar(id === picked ? 1.15 : 0.85)
      }

      const lead = picked !== undefined ? byId.get(picked) : samples[0]
      if (cam !== lastMode) {
        controls.enabled = cam === 'estadio'
        if (cam === 'estadio') {
          camera.position.set(-130, 78, 150)
          controls.target.set(0, 0, 0)
        }
        lastMode = cam
      }

      if (cam === 'estadio') {
        controls.update()
      } else if (lead) {
        const d = Math.min(BAND - 0.3, Math.max(0.3, lead.d))
        point(lead.s, d, 0, here)
        heading(lead.s, d, dir)
        outward(lead.s, d, out)
        if (cam === 'persecucion') {
          // Detrás y por encima del hombro: se ve lo que el atleta tiene por delante.
          wantPos.copy(here).addScaledVector(dir, -6.4).addScaledVector(out, 0.8)
          wantPos.y = 2.9
          wantLook.copy(here).addScaledVector(dir, 10)
          wantLook.y = 1.4
        } else {
          // Transmisión: la cámara de la curva, por fuera de la pista y un poco retrasada.
          wantPos.copy(here).addScaledVector(out, 21).addScaledVector(dir, -5)
          wantPos.y = 8.5
          wantLook.copy(here)
          wantLook.y = 1.1
        }
        // Seguimiento suave: sin esto la cámara tiembla con cada corrección de la medición.
        const k = 1 - Math.exp(-dt * 5)
        camera.position.lerp(wantPos, k)
        look.lerp(wantLook, k)
        camera.lookAt(look)
      }

      renderer.render(scene, camera)
    }
    raf = requestAnimationFrame(tick)

    return () => {
      cancelAnimationFrame(raf)
      resize.disconnect()
      controls.dispose()
      renderer.domElement.removeEventListener('pointerdown', onPointerDown)
      renderer.domElement.removeEventListener('pointerup', onPointerUp)
      for (const { figure, tag } of figures.values()) {
        figure.dispose()
        tag.material.map?.dispose()
        tag.material.dispose()
      }
      scene.traverse((o) => {
        if (o instanceof THREE.Mesh || o instanceof THREE.InstancedMesh) {
          o.geometry.dispose()
          const m = o.material
          if (Array.isArray(m)) for (const one of m) one.dispose()
          else m.dispose()
        }
      })
      renderer.dispose()
      renderer.domElement.remove()
    }
  }, [race, theme])

  return <div ref={host} className="absolute inset-0 touch-none" />
}
