import { useEffect, useRef } from 'react'
import * as THREE from 'three'

import { LAND_H, LAND_MASK_B64, LAND_W } from './landmask'

/*
  A cartoon, low-poly Earth drawn with three.js: chunky green continents on a
  faceted blue ocean, puffy clouds, a little aeroplane on a tilted orbit and
  confetti-like bits floating around. It spins on its own, can be dragged, and
  turns to face a pin when `focusId` changes.

  Pins are labelled with HTML so the text stays crisp; their positions are
  projected from the 3D scene every frame.
*/

export type GlobePin = { id: string; label: string; lat: number; lon: number; color: string }

type Props = {
  pins?: GlobePin[]
  focusId?: string | null
  onPinClick?: (id: string) => void
  className?: string
  /** Fewer triangles and no plane: for the smaller globe further down the page. */
  compact?: boolean
  /** Hide the clouds/bits that reach outside the sphere. */
  showPlane?: boolean
}

let maskCache: Uint8Array | null = null
function landMask() {
  if (maskCache) return maskCache
  const bin = atob(LAND_MASK_B64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  maskCache = out
  return out
}

function isLand(lat: number, lon: number) {
  const mask = landMask()
  let col = Math.floor(lon + 180)
  col = ((col % LAND_W) + LAND_W) % LAND_W
  const row = Math.min(LAND_H - 1, Math.max(0, Math.floor(90 - lat)))
  const i = row * LAND_W + col
  return (mask[i >> 3] >> (i & 7)) & 1
}

/** Share of land in a small neighbourhood, 0..1, so coasts slope gently. */
function landiness(lat: number, lon: number) {
  let n = 0
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) n += isLand(lat + dy * 1.4, lon + dx * 1.4)
  return n / 9
}

function latLonToVec(lat: number, lon: number, r = 1) {
  const phi = THREE.MathUtils.degToRad(90 - lat)
  const theta = THREE.MathUtils.degToRad(lon + 180)
  return new THREE.Vector3(-r * Math.sin(phi) * Math.cos(theta), r * Math.cos(phi), r * Math.sin(phi) * Math.sin(theta))
}

function vecToLatLon(v: THREE.Vector3) {
  const n = v.clone().normalize()
  const lat = THREE.MathUtils.radToDeg(Math.asin(n.y))
  const theta = Math.atan2(n.z, -n.x)
  let lon = THREE.MathUtils.radToDeg(theta) - 180
  if (lon < -180) lon += 360
  return { lat, lon }
}

/** Cheap deterministic hash noise. */
function hash(x: number, y: number, z: number) {
  const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453
  return s - Math.floor(s)
}

function buildEarth(detail: number) {
  const geo = new THREE.IcosahedronGeometry(1, detail)
  const pos = geo.attributes.position as THREE.BufferAttribute
  const v = new THREE.Vector3()

  // Lift land vertices; every copy of a vertex gets the same lift, so no cracks.
  const lifted = new Float32Array(pos.count)
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i)
    const { lat, lon } = vecToLatLon(v)
    const l = landiness(lat, lon)
    const bump = l > 0 ? 0.02 + 0.032 * l * l + (l === 1 ? 0.012 * hash(Math.round(v.x * 14), Math.round(v.y * 14), Math.round(v.z * 14)) : 0) : 0
    lifted[i] = bump
    v.multiplyScalar(1 + bump)
    pos.setXYZ(i, v.x, v.y, v.z)
  }

  const colors = new Float32Array(pos.count * 3)
  const c = new THREE.Color()
  const a = new THREE.Vector3()
  const b = new THREE.Vector3()
  const d = new THREE.Vector3()
  const grass = [new THREE.Color('#8fd14f'), new THREE.Color('#86ca48'), new THREE.Color('#97d654')]
  const hill = new THREE.Color('#c8ec7a')
  const sand = new THREE.Color('#f3d98b')
  const ice = new THREE.Color('#f4f8ff')
  const deep = [new THREE.Color('#1f55e0'), new THREE.Color('#2461ea'), new THREE.Color('#1c4fd6')]
  const shallow = new THREE.Color('#3f86ff')

  for (let f = 0; f < pos.count; f += 3) {
    a.fromBufferAttribute(pos, f)
    b.fromBufferAttribute(pos, f + 1)
    d.fromBufferAttribute(pos, f + 2)
    const centre = a.clone().add(b).add(d).divideScalar(3)
    const { lat, lon } = vecToLatLon(centre)
    const lift = (lifted[f] + lifted[f + 1] + lifted[f + 2]) / 3
    const r = hash(centre.x * 9, centre.y * 9, centre.z * 9)
    if (lift > 0.012) {
      if (Math.abs(lat) > 66) c.copy(ice)
      else if (lift > 0.062) c.copy(hill)
      else c.copy(grass[Math.floor(r * grass.length)])
    } else if (lift > 0.0005) {
      c.copy(Math.abs(lat) > 66 ? ice : sand)
    } else {
      const coast = landiness(lat, lon) > 0 || isLand(lat + 2.5, lon) || isLand(lat - 2.5, lon) || isLand(lat, lon + 2.5) || isLand(lat, lon - 2.5)
      c.copy(coast ? shallow : deep[Math.floor(r * deep.length)])
    }
    for (let k = 0; k < 3; k++) colors.set([c.r, c.g, c.b], (f + k) * 3)
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  geo.computeVertexNormals()
  return geo
}

function rand(seed: number) {
  let s = seed
  return () => {
    s = (s * 16807) % 2147483647
    return (s - 1) / 2147483646
  }
}

function buildClouds(count: number) {
  const group = new THREE.Group()
  const mat = new THREE.MeshLambertMaterial({ color: '#ffffff', flatShading: true })
  const puff = new THREE.IcosahedronGeometry(1, 0)
  const rnd = rand(7)
  for (let i = 0; i < count; i++) {
    const cloud = new THREE.Group()
    const n = 2 + Math.floor(rnd() * 3)
    for (let k = 0; k < n; k++) {
      const m = new THREE.Mesh(puff, mat)
      const s = 0.035 + rnd() * 0.035
      m.scale.setScalar(s)
      m.position.set((k - n / 2) * 0.045, rnd() * 0.02, rnd() * 0.02)
      m.rotation.set(rnd() * 3, rnd() * 3, rnd() * 3)
      cloud.add(m)
    }
    const lat = (rnd() - 0.5) * 150
    const lon = rnd() * 360 - 180
    const p = latLonToVec(lat, lon, 1.13 + rnd() * 0.1)
    cloud.position.copy(p)
    cloud.lookAt(0, 0, 0)
    cloud.userData.bob = rnd() * Math.PI * 2
    group.add(cloud)
  }
  return group
}

function buildBits(count: number) {
  const group = new THREE.Group()
  const mats = [
    new THREE.MeshLambertMaterial({ color: '#ffffff', flatShading: true }),
    new THREE.MeshLambertMaterial({ color: '#dfe6ff', flatShading: true }),
    new THREE.MeshLambertMaterial({ color: '#cfe9a8', flatShading: true }),
  ]
  const geos = [new THREE.TetrahedronGeometry(1), new THREE.OctahedronGeometry(1)]
  const rnd = rand(42)
  for (let i = 0; i < count; i++) {
    const m = new THREE.Mesh(geos[i % 2], mats[i % 3])
    m.scale.setScalar(0.008 + rnd() * 0.018)
    const p = latLonToVec((rnd() - 0.5) * 170, rnd() * 360 - 180, 1.3 + rnd() * 0.45)
    m.position.copy(p)
    m.userData.spin = (rnd() - 0.5) * 2
    group.add(m)
  }
  return group
}

function buildPlane() {
  const plane = new THREE.Group()
  const white = new THREE.MeshLambertMaterial({ color: '#ffffff', flatShading: true })
  const accent = new THREE.MeshLambertMaterial({ color: '#ff7a45', flatShading: true })
  const glass = new THREE.MeshLambertMaterial({ color: '#2b3a8c', flatShading: true })

  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.022, 0.13, 3, 6), white)
  body.rotation.z = Math.PI / 2
  plane.add(body)
  const nose = new THREE.Mesh(new THREE.SphereGeometry(0.012, 6, 4), glass)
  nose.position.set(0.07, 0.009, 0)
  plane.add(nose)
  const wing = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.006, 0.2), accent)
  wing.position.set(0.005, -0.004, 0)
  plane.add(wing)
  const tail = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.006, 0.08), accent)
  tail.position.set(-0.075, 0.004, 0)
  plane.add(tail)
  const fin = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.045, 0.006), accent)
  fin.position.set(-0.078, 0.024, 0)
  plane.add(fin)
  plane.scale.setScalar(1.5)
  return plane
}

function buildPin(color: string) {
  const g = new THREE.Group()
  const mat = new THREE.MeshLambertMaterial({ color, flatShading: true })
  const stem = new THREE.Mesh(new THREE.ConeGeometry(0.018, 0.07, 6), mat)
  stem.rotation.x = Math.PI
  stem.position.y = 0.035
  g.add(stem)
  const head = new THREE.Mesh(new THREE.IcosahedronGeometry(0.03, 1), mat)
  head.position.y = 0.085
  g.add(head)
  return g
}

const prefersReducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

export function CartoonGlobe({ pins = [], focusId = null, onPinClick, className, compact = false, showPlane = true }: Props) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const labelRefs = useRef<Map<string, HTMLButtonElement>>(new Map())
  const focusRef = useRef<string | null>(focusId)
  focusRef.current = focusId
  const pinsKey = pins.map((p) => `${p.id}:${p.lat}:${p.lon}`).join('|')

  useEffect(() => {
    const wrap = wrapRef.current
    if (!wrap) return
    const reduced = prefersReducedMotion()

    let renderer: THREE.WebGLRenderer
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true })
    } catch {
      wrap.dataset.webgl = 'unavailable'
      return
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    renderer.outputColorSpace = THREE.SRGBColorSpace
    renderer.domElement.style.display = 'block'
    renderer.domElement.style.width = '100%'
    renderer.domElement.style.height = '100%'
    renderer.domElement.style.touchAction = 'pan-y'
    renderer.domElement.setAttribute('aria-hidden', 'true')
    wrap.insertBefore(renderer.domElement, wrap.firstChild)

    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 50)
    camera.position.set(0, 0.35, 5.2)
    camera.lookAt(0, 0, 0)

    scene.add(new THREE.HemisphereLight('#ffffff', '#3a4bd0', 1.6))
    const sun = new THREE.DirectionalLight('#fff6e0', 2.4)
    sun.position.set(-3, 3, 4)
    scene.add(sun)
    const rim = new THREE.DirectionalLight('#9fb4ff', 1.0)
    rim.position.set(4, -1, -3)
    scene.add(rim)

    const tilt = new THREE.Group()
    tilt.rotation.z = THREE.MathUtils.degToRad(-12)
    scene.add(tilt)

    const earth = new THREE.Group()
    tilt.add(earth)
    const earthGeo = buildEarth(compact ? 20 : 24)
    const earthMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true })
    earth.add(new THREE.Mesh(earthGeo, earthMat))

    const pinObjs = new Map<string, THREE.Object3D>()
    for (const p of pins) {
      const pin = buildPin(p.color)
      const at = latLonToVec(p.lat, p.lon, 1.06)
      pin.position.copy(at)
      pin.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), at.clone().normalize())
      earth.add(pin)
      const anchor = new THREE.Object3D()
      anchor.position.copy(latLonToVec(p.lat, p.lon, 1.2))
      earth.add(anchor)
      pinObjs.set(p.id, anchor)
    }

    const clouds = buildClouds(compact ? 14 : 26)
    earth.add(clouds)
    const bits = buildBits(compact ? 24 : 70)
    scene.add(bits)

    const orbit = new THREE.Group()
    orbit.rotation.x = THREE.MathUtils.degToRad(68)
    orbit.rotation.z = THREE.MathUtils.degToRad(18)
    const plane = buildPlane()
    const R = 1.34
    plane.position.set(0, 0, R)
    const trail = new THREE.Group()
    const trailMat = new THREE.MeshLambertMaterial({ color: '#ffffff', flatShading: true, transparent: true, opacity: 0.9 })
    const trailGeo = new THREE.IcosahedronGeometry(1, 0)
    for (let k = 1; k <= 9; k++) {
      const m = new THREE.Mesh(trailGeo, trailMat)
      const ang = -0.07 * k - 0.05
      m.position.set(R * Math.sin(ang), 0, R * Math.cos(ang))
      m.scale.setScalar(0.016 * (1 - k / 11))
      trail.add(m)
    }
    if (showPlane && !compact) {
      // The plane flies around the y axis of its own tilted frame.
      const flight = new THREE.Group()
      flight.add(plane)
      flight.add(trail)
      orbit.add(flight)
      orbit.userData.flight = flight
      scene.add(orbit)
    }

    // Size
    const resize = () => {
      const w = wrap.clientWidth || 1
      const h = wrap.clientHeight || 1
      renderer.setSize(w, h, false)
      camera.aspect = w / h
      // Keep the whole globe (with clouds) in frame on tall, narrow screens.
      const base = compact ? 6.4 : 5.2
      camera.position.z = w / h < 1 ? base / Math.max(0.62, w / h) : base
      camera.updateProjectionMatrix()
    }
    resize()
    const ro = new ResizeObserver(resize)
    ro.observe(wrap)

    // Drag to spin
    let dragging = false
    let lastX = 0
    let velocity = 0
    let userYaw = 0
    const onDown = (e: PointerEvent) => {
      dragging = true
      lastX = e.clientX
      renderer.domElement.setPointerCapture(e.pointerId)
    }
    const onMove = (e: PointerEvent) => {
      if (!dragging) return
      const dx = e.clientX - lastX
      lastX = e.clientX
      userYaw += dx * 0.008
      velocity = dx * 0.0008
    }
    const onUp = () => {
      dragging = false
    }
    renderer.domElement.addEventListener('pointerdown', onDown)
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)

    // Only animate while on screen.
    let visible = true
    const io = new IntersectionObserver(([entry]) => (visible = entry.isIntersecting))
    io.observe(wrap)

    const clock = new THREE.Clock()
    const tmp = new THREE.Vector3()
    const camDir = new THREE.Vector3()
    let yaw = -1.2
    let raf = 0
    let lastFocus: string | null = null

    const frame = () => {
      raf = requestAnimationFrame(frame)
      if (!visible) {
        clock.getDelta()
        return
      }
      const dt = Math.min(clock.getDelta(), 0.05)
      const t = clock.elapsedTime

      const focus = focusRef.current
      const target = focus ? pins.find((p) => p.id === focus) : undefined
      if (target) {
        if (lastFocus !== focus) {
          lastFocus = focus
          userYaw = 0
        }
        // Yaw that brings this longitude to face the camera.
        const p = latLonToVec(0, target.lon)
        const want = -Math.atan2(p.x, p.z)
        let diff = want - yaw
        diff = Math.atan2(Math.sin(diff), Math.cos(diff))
        yaw += diff * Math.min(1, dt * 3)
      } else {
        lastFocus = null
        if (!dragging) {
          velocity *= 0.95
          yaw += velocity + (reduced ? 0 : dt * 0.12)
        }
      }
      if (dragging || Math.abs(userYaw) > 0.0001) {
        yaw += userYaw
        userYaw = 0
      }
      earth.rotation.y = yaw

      if (!reduced) {
        clouds.rotation.y = t * 0.03
        clouds.children.forEach((cl) => {
          const s = 1 + Math.sin(t * 1.3 + cl.userData.bob) * 0.06
          cl.scale.setScalar(s)
        })
        bits.rotation.y = t * 0.05
        bits.children.forEach((m) => {
          m.rotation.x += dt * m.userData.spin
          m.rotation.y += dt * m.userData.spin * 0.7
        })
        const flight = orbit.userData.flight as THREE.Group | undefined
        if (flight) flight.rotation.y = t * 0.55
        tilt.position.y = Math.sin(t * 0.8) * 0.025
      }

      renderer.render(scene, camera)

      // Labels
      const w = wrap.clientWidth
      const h = wrap.clientHeight
      camera.getWorldDirection(camDir)
      for (const p of pins) {
        const el = labelRefs.current.get(p.id)
        const anchor = pinObjs.get(p.id)
        if (!el || !anchor) continue
        anchor.getWorldPosition(tmp)
        const facing = tmp.clone().normalize().dot(camDir.clone().negate())
        tmp.project(camera)
        const x = (tmp.x * 0.5 + 0.5) * w
        const y = (-tmp.y * 0.5 + 0.5) * h
        const show = facing > 0.25
        el.style.transform = `translate(-50%, -100%) translate(${x}px, ${y}px) scale(${show ? 1 : 0.6})`
        el.style.opacity = show ? String(Math.min(1, (facing - 0.25) * 4)) : '0'
        el.style.pointerEvents = show ? 'auto' : 'none'
        el.tabIndex = show ? 0 : -1
      }
    }
    frame()

    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
      io.disconnect()
      renderer.domElement.removeEventListener('pointerdown', onDown)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      scene.traverse((o) => {
        const mesh = o as THREE.Mesh
        if (mesh.geometry) mesh.geometry.dispose()
        const mat = mesh.material as THREE.Material | THREE.Material[] | undefined
        if (Array.isArray(mat)) mat.forEach((m) => m.dispose())
        else mat?.dispose()
      })
      renderer.dispose()
      renderer.domElement.remove()
    }
    // pinsKey captures the pin list; the rest are construction options.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pinsKey, compact, showPlane])

  return (
    <div ref={wrapRef} className={className?.includes('absolute') ? className : `relative ${className ?? ''}`}>
      {pins.map((p) => (
        <button
          key={p.id}
          type="button"
          ref={(el) => {
            if (el) labelRefs.current.set(p.id, el)
            else labelRefs.current.delete(p.id)
          }}
          onClick={() => onPinClick?.(p.id)}
          className={`absolute top-0 left-0 rounded-full px-3 py-1 text-[12px] font-bold whitespace-nowrap shadow-[0_6px_16px_rgb(20_30_90/0.25)] transition-[opacity,background-color] duration-200 ${
            focusId === p.id ? 'bg-white text-[#1b2559]' : 'bg-[#1b2559]/85 text-white hover:bg-[#1b2559]'
          }`}
          style={{ opacity: 0 }}
        >
          <span className="mr-1.5 inline-block size-2 rounded-full align-middle" style={{ background: p.color }} aria-hidden />
          {p.label}
        </button>
      ))}
    </div>
  )
}
