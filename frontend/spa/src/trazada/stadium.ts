// El estadio en 3D: la MISMA pista de 400 m de geometry.ts, levantada en three.js.
//
// No hay un modelo descargado ni medidas inventadas: todo sale de trackToWorld(s, d), así que
// lo que se ve aquí y lo que se ve en la vista cenital son la misma pista, a la misma escala.
//
// Coordenadas: three usa Y hacia arriba, de modo que el mundo cenital (x, y) de geometry.ts
// se mapea a (x, 0, −y). Una unidad de la escena es un metro de pista.
//
// Casi todo se construye con `loop()`: un perfil transversal (una lista de puntos (d, altura))
// barrido a lo largo de la vuelta. Con eso salen los carriles, el bordillo, las líneas, el foso
// y las graderías, sin geometrías a mano.

import * as THREE from 'three'
import { LANE, LANES, LAP, R, STRAIGHT, trackToWorld } from './geometry'

/** Ancho de las 8 calles: 9,76 m. A diferencia de la vista cenital, aquí NO se ensancha. */
export const BAND = LANES * LANE

/** Colores de los materiales del escenario (tokens --color-stadium-* de index.css). */
export type StadiumColors = {
  skyTop: string
  skyBottom: string
  ground: string
  field: string
  trackA: string
  trackB: string
  apron: string
  stand: string
  wall: string
  steel: string
  line: string
  /** Del sistema de datos: marca al atleta elegido, igual que en los gráficos. */
  pick: string
}

/** (s, d) de la pista, más una altura, al espacio de la escena. */
export function point(s: number, d: number, y = 0, out = new THREE.Vector3()): THREE.Vector3 {
  const [x, z] = trackToWorld(s, d)
  return out.set(x, y, -z)
}

/** Vector unitario en el sentido de carrera en ese punto de la pista. */
export function heading(s: number, d = 0, out = new THREE.Vector3()): THREE.Vector3 {
  const [ax, az] = trackToWorld(s - 0.4, d)
  const [bx, bz] = trackToWorld(s + 0.4, d)
  return out.set(bx - ax, 0, -(bz - az)).normalize()
}

/** Vector unitario hacia afuera de la pista (del bordillo a las graderías). */
export function outward(s: number, d = 0, out = new THREE.Vector3()): THREE.Vector3 {
  const [ax, az] = trackToWorld(s, d)
  const [bx, bz] = trackToWorld(s, d + 1)
  return out.set(bx - ax, 0, -(bz - az)).normalize()
}

// ---------------------------------------------------------------------------------------------
// Superficies: un perfil transversal barrido a lo largo de la vuelta
// ---------------------------------------------------------------------------------------------

/** Perfil transversal: puntos (distancia al bordillo, altura), de adentro hacia afuera. */
type Profile = readonly (readonly [d: number, y: number])[]

function loopGeometry(profile: Profile, steps: number): THREE.BufferGeometry {
  const cols = profile.length
  const pos = new Float32Array(steps * cols * 3)
  const index: number[] = []
  const p = new THREE.Vector3()

  for (let i = 0; i < steps; i++) {
    const s = (i / steps) * LAP
    for (let j = 0; j < cols; j++) {
      point(s, profile[j][0], profile[j][1], p)
      const k = (i * cols + j) * 3
      pos[k] = p.x
      pos[k + 1] = p.y
      pos[k + 2] = p.z
    }
  }
  for (let i = 0; i < steps; i++) {
    const next = (i + 1) % steps // la vuelta cierra sobre sí misma
    for (let j = 0; j < cols - 1; j++) {
      const a = i * cols + j
      const b = next * cols + j
      index.push(a, b, b + 1, a, b + 1, a + 1)
    }
  }

  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  geo.setIndex(index)
  geo.computeVertexNormals()
  return geo
}

/** Cinta cerrada alrededor de la pista. DoubleSide: el perfil puede ir hacia cualquier lado. */
function loop(profile: Profile, color: string, steps = 360): THREE.Mesh {
  return new THREE.Mesh(
    loopGeometry(profile, steps),
    new THREE.MeshLambertMaterial({ color: new THREE.Color(color), side: THREE.DoubleSide }),
  )
}

/** Interior del óvalo (el césped): abanico desde el centro. El óvalo es convexo, así que basta. */
function infield(color: string, steps = 360): THREE.Mesh {
  const pos: number[] = [0, 0, 0]
  const index: number[] = []
  const p = new THREE.Vector3()
  for (let i = 0; i < steps; i++) {
    point((i / steps) * LAP, 0, 0, p)
    pos.push(p.x, p.y, p.z)
  }
  for (let i = 0; i < steps; i++) index.push(0, 1 + i, 1 + ((i + 1) % steps))

  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  geo.setIndex(index)
  geo.computeVertexNormals()
  return new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ color: new THREE.Color(color), side: THREE.DoubleSide }))
}

/** Línea pintada que cruza la pista (meta, salida): un rectángulo sobre el asfalto. */
function crossLine(s: number, d0: number, d1: number, color: string, width = 0.12): THREE.Mesh {
  const steps = 10
  const pos: number[] = []
  const index: number[] = []
  const p = new THREE.Vector3()
  for (let i = 0; i <= steps; i++) {
    const d = d0 + ((d1 - d0) * i) / steps
    point(s - width / 2, d, 0.02, p)
    pos.push(p.x, p.y, p.z)
    point(s + width / 2, d, 0.02, p)
    pos.push(p.x, p.y, p.z)
  }
  for (let i = 0; i < steps; i++) {
    const a = i * 2
    index.push(a, a + 1, a + 3, a, a + 3, a + 2)
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  geo.setIndex(index)
  geo.computeVertexNormals()
  return new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: new THREE.Color(color), side: THREE.DoubleSide }))
}

// ---------------------------------------------------------------------------------------------
// Público y focos: lo que convierte una pista en un estadio
// ---------------------------------------------------------------------------------------------

const CROWD = ['#2b3a67', '#8c2f39', '#e8e3d9', '#355c3a', '#c9a227', '#4a4a52', '#a8443c', '#d8d2c4']

/**
 * El público: miles de cubos de colores en las gradas, dibujados de una sola vez
 * (InstancedMesh). No es decoración gratuita: da escala y profundidad, que es lo que
 * hace legible la velocidad desde la cámara persecución.
 */
function crowd(tiers: readonly (readonly [d0: number, y0: number, d1: number, y1: number])[]): THREE.InstancedMesh {
  type Seat = { s: number; d: number; y: number }
  const seats: Seat[] = []
  const rows = 7
  const spacing = 1.1

  for (const [d0, y0, d1, y1] of tiers) {
    for (let r = 0; r < rows; r++) {
      const k = (r + 0.5) / rows
      const d = d0 + (d1 - d0) * k
      const y = y0 + (y1 - y0) * k
      const ring = 2 * STRAIGHT + 2 * Math.PI * (R + d)
      const n = Math.floor(ring / spacing)
      for (let i = 0; i < n; i++) {
        // El desorden es lo que lo hace leer como gente y no como una grilla.
        if (Math.random() < 0.12) continue
        seats.push({ s: ((i + Math.random() * 0.5) / n) * LAP, d: d + (Math.random() - 0.5) * 0.4, y })
      }
    }
  }

  const mesh = new THREE.InstancedMesh(
    new THREE.BoxGeometry(0.42, 0.62, 0.34),
    new THREE.MeshLambertMaterial(),
    seats.length,
  )
  const m = new THREE.Matrix4()
  const p = new THREE.Vector3()
  const color = new THREE.Color()
  const yAxis = new THREE.Vector3(0, 1, 0)
  const q = new THREE.Quaternion()
  const dir = new THREE.Vector3()
  const scale = new THREE.Vector3(1, 1, 1)

  seats.forEach((seat, i) => {
    point(seat.s, seat.d, seat.y + 0.31, p)
    outward(seat.s, seat.d, dir)
    q.setFromAxisAngle(yAxis, Math.atan2(dir.x, dir.z))
    scale.setScalar(0.85 + Math.random() * 0.3)
    mesh.setMatrixAt(i, m.compose(p, q, scale))
    mesh.setColorAt(i, color.set(CROWD[(Math.random() * CROWD.length) | 0]))
  })
  mesh.instanceMatrix.needsUpdate = true
  return mesh
}

/** Torres de iluminación en las cuatro esquinas: dan silueta y marcan que es un estadio. */
function floodlights(colors: StadiumColors): THREE.Group {
  const group = new THREE.Group()
  const steel = new THREE.MeshLambertMaterial({ color: new THREE.Color(colors.steel) })
  const lamp = new THREE.MeshBasicMaterial({ color: 0xfff6dd })
  const pole = new THREE.CylinderGeometry(0.45, 0.8, 30, 8)
  const panel = new THREE.BoxGeometry(9, 4, 0.6)
  const p = new THREE.Vector3()

  for (const k of [0.125, 0.375, 0.625, 0.875]) {
    const s = k * LAP
    const d = BAND + 30
    const mast = new THREE.Mesh(pole, steel)
    mast.position.copy(point(s, d, 15, p))
    const head = new THREE.Mesh(panel, lamp)
    head.position.copy(point(s, d, 31, p))
    head.lookAt(0, 10, 0)
    group.add(mast, head)
  }
  return group
}

/** Cielo: una cúpula con un degradado vertical. Es el fondo de toda la escena. */
function skyDome(top: string, bottom: string): THREE.Mesh {
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      top: { value: new THREE.Color(top) },
      bottom: { value: new THREE.Color(bottom) },
    },
    vertexShader: `
      varying float vH;
      void main() {
        vH = normalize(position).y;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 top;
      uniform vec3 bottom;
      varying float vH;
      void main() {
        gl_FragColor = vec4(mix(bottom, top, smoothstep(-0.1, 0.55, vH)), 1.0);
      }
    `,
  })
  return new THREE.Mesh(new THREE.SphereGeometry(900, 32, 16), material)
}

// ---------------------------------------------------------------------------------------------
// El estadio completo
// ---------------------------------------------------------------------------------------------

/** Graderías: perfil del foso hasta el muro de fondo, en metros desde el bordillo. */
const TIERS = [
  [BAND + 3.4, 1.2, BAND + 11, 4.6],
  [BAND + 12.5, 5.2, BAND + 22, 10.4],
] as const

/**
 * Arma el escenario entero. `startS` (opcional) pinta la línea de salida de la prueba,
 * la misma que marca la vista cenital.
 */
export function buildStadium(colors: StadiumColors, startS?: number): THREE.Group {
  const group = new THREE.Group()

  group.add(skyDome(colors.skyTop, colors.skyBottom))

  // Suelo alrededor del estadio: evita que el horizonte se vea hueco desde la cámara baja.
  const ground = new THREE.Mesh(
    new THREE.CircleGeometry(800, 48),
    new THREE.MeshLambertMaterial({ color: new THREE.Color(colors.ground) }),
  )
  ground.rotation.x = -Math.PI / 2
  ground.position.y = -0.4
  group.add(ground)

  group.add(infield(colors.field))

  // Las 8 calles, en dos tonos alternos: desde arriba se cuentan igual que en la vista cenital.
  for (let lane = 0; lane < LANES; lane++) {
    group.add(
      loop([[lane * LANE, 0], [(lane + 1) * LANE, 0]], lane % 2 === 0 ? colors.trackA : colors.trackB),
    )
  }
  // Líneas blancas, un centímetro por encima para que no peleen con el asfalto.
  for (let lane = 0; lane <= LANES; lane++) {
    const d = lane * LANE
    group.add(loop([[d - 0.025, 0.012], [d + 0.025, 0.012]], colors.line))
  }

  // Bordillo: la cara vertical y la tapa, en blanco.
  group.add(loop([[-0.08, 0], [-0.08, 0.07], [0, 0.07]], colors.line))

  // Meta y, si la prueba no sale en la meta, la línea de salida.
  group.add(crossLine(0, 0, BAND, colors.line, 0.25))
  if (startS !== undefined && startS > 0.5 && startS < LAP - 0.5) {
    group.add(crossLine(startS, 0, BAND, colors.line))
  }

  // Foso, muro de pista y graderías en una sola cinta.
  group.add(
    loop(
      [
        [BAND, 0],
        [BAND + 2.6, 0],
        [BAND + 2.6, 1.1],
        [TIERS[0][0], TIERS[0][1]],
        [TIERS[0][2], TIERS[0][3]],
        [TIERS[1][0], TIERS[1][1]],
        [TIERS[1][2], TIERS[1][3]],
        [TIERS[1][2] + 1, TIERS[1][3] + 1.6],
      ],
      colors.stand,
    ),
  )
  // Muro de contención frente a la primera grada: lo que separa la pista del público.
  group.add(loop([[BAND + 2.55, 0], [BAND + 2.55, 1.1]], colors.wall))

  group.add(crowd(TIERS))
  group.add(floodlights(colors))

  return group
}

// ---------------------------------------------------------------------------------------------
// Los corredores
// ---------------------------------------------------------------------------------------------

/** Metros que avanza un corredor en un ciclo completo de zancada (las dos piernas). */
export const STRIDE_CYCLE = 4.2

const SKIN = ['#8d5524', '#c68642', '#e0ac69', '#f1c27d', '#7a4a21', '#a9714b']

export type Figure3D = {
  group: THREE.Group
  /** Lo que recibe el clic del ratón: elegir un atleta desde la escena. */
  pickable: THREE.Object3D[]
  /** `phase` en radianes (sale de los metros recorridos), para que la zancada case con la velocidad. */
  pose(phase: number): void
  select(on: boolean): void
  /** Posición predicha (ahora no se le ve): se dibuja translúcido, como el punto tenue del mapa. */
  ghost(on: boolean): void
  dispose(): void
}

/**
 * Un corredor: figura articulada de pocos polígonos, con la camiseta del color del atleta.
 * No es un modelo descargado; la zancada se calcula a partir de los metros que lleva corridos,
 * así que al pausar el video la figura se queda quieta en la misma pose.
 */
export function makeRunner(color: string, index: number, pickColor: string): Figure3D {
  const group = new THREE.Group()
  const materials: THREE.MeshLambertMaterial[] = []
  let ghosting = false
  const mat = (hex: string | number) => {
    const m = new THREE.MeshLambertMaterial({ color: new THREE.Color(hex as string) })
    materials.push(m)
    return m
  }

  const skin = mat(SKIN[index % SKIN.length])
  const kit = mat(color)
  const shorts = mat('#23242a')
  const shoe = mat('#f2f2f4')

  // Sombra de contacto: un disco oscuro. Sin ella las figuras parecen flotar.
  const shadow = new THREE.Mesh(
    new THREE.CircleGeometry(0.36, 20),
    new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.28, depthWrite: false }),
  )
  shadow.rotation.x = -Math.PI / 2
  shadow.position.y = 0.03
  group.add(shadow)

  // Anillo del elegido: el mismo naranja que marca al corredor elegido en toda la app.
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(0.42, 0.56, 28),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(pickColor), transparent: true, opacity: 0.9, depthWrite: false }),
  )
  ring.rotation.x = -Math.PI / 2
  ring.position.y = 0.05
  ring.visible = false
  group.add(ring)

  // El cuerpo mira hacia +Z local; la escena lo gira con rotation.y según el sentido de carrera.
  const body = new THREE.Group()
  group.add(body)

  const limb = (radius: number, length: number, material: THREE.Material) => {
    const geo = new THREE.CapsuleGeometry(radius, length, 3, 8)
    geo.translate(0, -length / 2, 0) // el pivote queda en la articulación de arriba
    return new THREE.Mesh(geo, material)
  }

  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.15, 0.4, 4, 10), kit)
  torso.position.y = 1.18
  torso.scale.z = 0.72
  body.add(torso)

  const head = new THREE.Mesh(new THREE.SphereGeometry(0.115, 14, 10), skin)
  head.position.y = 1.55
  body.add(head)

  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.065, 0.1, 8), skin)
  neck.position.y = 1.44
  body.add(neck)

  const hips = new THREE.Mesh(new THREE.CapsuleGeometry(0.14, 0.14, 3, 8), shorts)
  hips.position.y = 0.94
  hips.scale.z = 0.72
  body.add(hips)

  type Leg = { hip: THREE.Group; knee: THREE.Group }
  type Arm = { shoulder: THREE.Group }
  const legs: Leg[] = []
  const arms: Arm[] = []

  for (const side of [-1, 1]) {
    const hip = new THREE.Group()
    hip.position.set(side * 0.095, 0.92, 0)
    const thigh = limb(0.075, 0.4, shorts)
    hip.add(thigh)

    const knee = new THREE.Group()
    knee.position.y = -0.42
    const shin = limb(0.06, 0.4, skin)
    knee.add(shin)

    const foot = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.07, 0.26), shoe)
    foot.position.set(0, -0.46, 0.06)
    knee.add(foot)

    hip.add(knee)
    body.add(hip)
    legs.push({ hip, knee })

    const shoulder = new THREE.Group()
    shoulder.position.set(side * 0.21, 1.4, 0)
    const upper = limb(0.05, 0.28, kit)
    shoulder.add(upper)
    const elbow = new THREE.Group()
    elbow.position.y = -0.3
    elbow.rotation.x = -1.5 // el codo va doblado todo el rato, como al correr
    const fore = limb(0.045, 0.26, skin)
    elbow.add(fore)
    shoulder.add(elbow)
    body.add(shoulder)
    arms.push({ shoulder })
  }

  return {
    group,
    pickable: [torso, head, hips],
    pose(phase: number) {
      body.rotation.x = -0.14 // inclinación hacia adelante
      body.position.y = Math.abs(Math.sin(phase)) * 0.045 // el rebote de cada apoyo

      legs.forEach(({ hip, knee }, i) => {
        const p = phase + i * Math.PI
        hip.rotation.x = Math.sin(p) * 0.85
        // La rodilla solo dobla hacia atrás, y sobre todo cuando la pierna va recogiéndose.
        knee.rotation.x = -Math.max(0, Math.sin(p + 1.1)) * 1.5
      })
      arms.forEach(({ shoulder }, i) => {
        // Los brazos van al contrario de la pierna del mismo lado.
        shoulder.rotation.x = -Math.sin(phase + i * Math.PI) * 0.7
      })
    },
    select(on: boolean) {
      ring.visible = on
    },
    ghost(on: boolean) {
      if (ghosting === on) return // tocar materiales obliga a recompilar: solo al cambiar de estado
      ghosting = on
      for (const m of materials) {
        m.transparent = on
        m.opacity = on ? 0.4 : 1
        m.needsUpdate = true
      }
    },
    dispose() {
      group.traverse((o) => {
        if (o instanceof THREE.Mesh) o.geometry.dispose()
      })
      for (const m of materials) m.dispose()
      ;(ring.material as THREE.Material).dispose()
      ;(shadow.material as THREE.Material).dispose()
    },
  }
}

/** Cartel flotante con el dorsal del corredor, para reconocerlo en medio del grupo. */
export function makeTag(text: string, color: string): THREE.Sprite {
  const size = 128
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size / 2
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = color
  ctx.beginPath()
  ctx.roundRect(4, 4, canvas.width - 8, canvas.height - 8, 14)
  ctx.fill()
  ctx.fillStyle = '#ffffff'
  ctx.font = '600 34px ui-monospace, Menlo, monospace'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(text, canvas.width / 2, canvas.height / 2 + 2)

  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, depthTest: false, transparent: true }))
  sprite.scale.set(0.9, 0.45, 1)
  sprite.position.y = 2.1
  sprite.renderOrder = 10
  return sprite
}
