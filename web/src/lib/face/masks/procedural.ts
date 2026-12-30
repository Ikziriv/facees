import * as THREE from 'three'
import type { NormalizedLandmark } from '@mediapipe/tasks-vision'
import type { MaskAttributePreset, MaskId } from './catalog'
import { FACE_MESH_INDEX, FACE_MESH_REST, FACE_MESH_UV } from './canonical-face'
import { canonicalMaskHalfWidth, type DetectedFaceShape } from './shape'

const TEX_SIZE = 1024
const CANONICAL_EYE_V = 0.165
const FACE_MESH_VERTS = FACE_MESH_REST.length / 3

/** Per-geometry state for the landmark-following mask surface. */
interface MeshFollowMeta {
  /** Canonical rest positions — used for UV identity & relief blending. */
  rest: Float32Array
  /** EMA-smoothed canonical positions (no standoff) — the stable surface state. */
  state: Float32Array
  /** 0..1 proximity of each rest vertex to the painted silhouette edge — drives the rim tuck. */
  edge: Float32Array
  /** Raw radial distance to the silhouette (r=1 at the contour) — shapes the center dome. */
  radial: Float32Array
}

/**
 * Builds the mask shell directly on MediaPipe's canonical face topology (468 verts,
 * 898 tris, vertex i == landmark i). Every frame applyLandmarksToMask de-rotates the
 * wearer's real landmarks into this space, so the mask surface literally IS the face:
 * brow, lips, jaw and chin all track 1:1 and expressions flex the shell naturally.
 */
function createMeshFollowGeometry(): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(FACE_MESH_REST.slice(), 3))
  geo.setAttribute('uv', new THREE.BufferAttribute(FACE_MESH_UV.slice(), 2))
  geo.setIndex(new THREE.BufferAttribute(FACE_MESH_INDEX.slice(), 1))

  // Per-vertex proximity to the painted mask silhouette in a radial sense —
  // sqrt((x/hw(v))² + v²) reaches 1 at the side rims AND the crown/chin tips,
  // so the whole closed contour tucks, not just the temples
  const edge = new Float32Array(FACE_MESH_VERTS)
  const radial = new Float32Array(FACE_MESH_VERTS)
  for (let i = 0; i < FACE_MESH_VERTS; i++) {
    const i3 = i * 3
    const v = FACE_MESH_REST[i3 + 1] / 0.67
    const hw = Math.max(1e-3, canonicalMaskHalfWidth(v))
    const r = Math.sqrt(Math.pow(FACE_MESH_REST[i3] / hw, 2) + v * v)
    radial[i] = r
    const s = Math.min(1, Math.max(0, (r - 0.8) / 0.34))
    edge[i] = s * s * (3 - 2 * s)
  }

  geo.userData.meshFollow = { rest: FACE_MESH_REST, state: FACE_MESH_REST.slice(), edge, radial }
  geo.computeVertexNormals()
  return geo
}

/** Traces the exact smooth almond eye cutout path matching the reference mask (flat lower lid, arched upper lid). */
function traceAlmondEye(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  side: -1 | 1,
  scale = 1,
): void {
  const s = (TEX_SIZE / 512) * scale
  const innerX = cx - side * 46 * s
  const outerX = cx + side * 49 * s
  ctx.beginPath()
  ctx.moveTo(innerX, cy + 8 * s)
  // Gracefully arched upper lid
  ctx.bezierCurveTo(
    innerX + side * 18 * s,
    cy - 22 * s,
    outerX - side * 22 * s,
    cy - 22 * s,
    outerX,
    cy + 2 * s,
  )
  // Clean slightly flatter lower lid
  ctx.bezierCurveTo(
    outerX - side * 24 * s,
    cy + 14 * s,
    innerX + side * 22 * s,
    cy + 15 * s,
    innerX,
    cy + 8 * s,
  )
  ctx.closePath()
}

/** Traces the exact outer canonical silhouette path on the 1024×1024 canvas for crisp perimeter ink outlining. */
function traceCanonicalOutline(ctx: CanvasRenderingContext2D): void {
  const steps = 96
  ctx.beginPath()
  for (let i = 0; i <= steps; i++) {
    const v = 1 - (2 * i) / steps
    const hw = canonicalMaskHalfWidth(v)
    const x = (0.5 + hw / 1.08) * TEX_SIZE
    const y = (0.5 - v * 0.5) * TEX_SIZE
    if (i === 0) ctx.moveTo(x, y)
    else ctx.lineTo(x, y)
  }
  for (let i = steps; i >= 0; i--) {
    const v = 1 - (2 * i) / steps
    const hw = canonicalMaskHalfWidth(v)
    const x = (0.5 - hw / 1.08) * TEX_SIZE
    const y = (0.5 - v * 0.5) * TEX_SIZE
    ctx.lineTo(x, y)
  }
  ctx.closePath()
}

/** Twin curved Warrior God forehead horns extending cleanly from the canonical crown. */
function createWarriorGodHorns(): THREE.Group {
  const group = new THREE.Group()
  const hornMat = new THREE.MeshPhysicalMaterial({
    color: '#b8251e',
    roughness: 0.34,
    metalness: 0.14,
    clearcoat: 0.65,
    clearcoatRoughness: 0.24,
  })
  const ringMat = new THREE.MeshStandardMaterial({
    color: '#e6b84c',
    roughness: 0.28,
    metalness: 0.82,
  })

  for (const side of [-1, 1]) {
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(side * 0.21, 0.45, 0.18),
      new THREE.Vector3(side * 0.34, 0.67, 0.23),
      new THREE.Vector3(side * 0.4, 0.9, 0.17),
      new THREE.Vector3(side * 0.31, 1.07, 0.1),
    ])

    const segs = 22
    const radSegs = 12
    const frames = curve.computeFrenetFrames(segs, false)
    const verts: number[] = []
    const idx: number[] = []

    for (let i = 0; i <= segs; i++) {
      const t = i / segs
      const pt = curve.getPointAt(t)
      const r = 0.072 * Math.pow(1 - t, 0.82) + 0.004
      const N = frames.normals[i]
      const B = frames.binormals[i]
      for (let j = 0; j <= radSegs; j++) {
        const theta = (j / radSegs) * Math.PI * 2
        const cos = Math.cos(theta)
        const sin = Math.sin(theta)
        verts.push(
          pt.x + r * (cos * N.x + sin * B.x),
          pt.y + r * (cos * N.y + sin * B.y),
          pt.z + r * (cos * N.z + sin * B.z),
        )
      }
    }

    const stride = radSegs + 1
    for (let i = 0; i < segs; i++) {
      for (let j = 0; j < radSegs; j++) {
        const a = i * stride + j
        const b = (i + 1) * stride + j
        const c = (i + 1) * stride + (j + 1)
        const d = i * stride + (j + 1)
        idx.push(a, b, d, b, c, d)
      }
    }

    const hornGeo = new THREE.BufferGeometry()
    hornGeo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3))
    hornGeo.setIndex(idx)
    hornGeo.computeVertexNormals()

    const horn = new THREE.Mesh(hornGeo, hornMat)
    horn.renderOrder = 2
    group.add(horn)

    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.074, 0.015, 10, 20), ringMat)
    ring.position.set(side * 0.23, 0.49, 0.19)
    ring.rotation.set(Math.PI * 0.35, side * -0.35, 0)
    ring.renderOrder = 2
    group.add(ring)
  }

  return group
}

/** Sculpted 3D pointed cat ears mounted above the canonical crown for Mask of Cat. */
function createCatEars(): THREE.Group {
  const group = new THREE.Group()
  const outerMat = new THREE.MeshPhysicalMaterial({
    color: '#f8f4ec',
    roughness: 0.28,
    metalness: 0.04,
    clearcoat: 0.82,
    clearcoatRoughness: 0.16,
  })
  const innerMat = new THREE.MeshStandardMaterial({
    color: '#d9281f',
    roughness: 0.36,
    metalness: 0.06,
  })

  for (const side of [-1, 1]) {
    const ear = new THREE.Group()
    const outer = new THREE.Mesh(new THREE.ConeGeometry(0.155, 0.36, 4), outerMat)
    outer.scale.set(1.05, 1, 0.46)
    outer.rotation.y = Math.PI * 0.25
    outer.renderOrder = 2
    ear.add(outer)

    const inner = new THREE.Mesh(new THREE.ConeGeometry(0.095, 0.24, 3), innerMat)
    inner.scale.set(1, 1, 0.35)
    inner.position.set(0, -0.03, 0.046)
    inner.renderOrder = 2
    ear.add(inner)

    ear.position.set(side * 0.31, 0.66, 0.12)
    ear.rotation.set(0.16, side * -0.18, side * -0.26)
    group.add(ear)
  }

  return group
}

/**
 * Paints crisp 1024×1024 albedo, bump, and anti-aliased Bezier alphaMap textures.
 * Using an anti-aliased Bezier alphaMap gives razor-smooth almond eye cutouts and clean
 * fractured half-mask edges with zero triangle sawtoothing.
 */
function createMaskTextures(
  id: MaskId,
  eyeCutouts: boolean,
): {
  map: THREE.CanvasTexture
  bumpMap: THREE.CanvasTexture
  alphaMap: THREE.CanvasTexture
} {
  const albedoCanvas = document.createElement('canvas')
  albedoCanvas.width = TEX_SIZE
  albedoCanvas.height = TEX_SIZE
  const ctx = albedoCanvas.getContext('2d')!

  const bumpCanvas = document.createElement('canvas')
  bumpCanvas.width = TEX_SIZE
  bumpCanvas.height = TEX_SIZE
  const bctx = bumpCanvas.getContext('2d')!

  const alphaCanvas = document.createElement('canvas')
  alphaCanvas.width = TEX_SIZE
  alphaCanvas.height = TEX_SIZE
  const actx = alphaCanvas.getContext('2d')!

  // Default opaque white alpha & neutral gray bump
  actx.fillStyle = '#ffffff'
  actx.fillRect(0, 0, TEX_SIZE, TEX_SIZE)
  bctx.fillStyle = '#808080'
  bctx.fillRect(0, 0, TEX_SIZE, TEX_SIZE)

  // Scale drawing helpers from 512 design space to 1024 resolution
  const S = TEX_SIZE / 512
  const cx = TEX_SIZE / 2
  const eyeY = TEX_SIZE * (0.5 - CANONICAL_EYE_V * 0.5) // exact 1:1 match with canonical eye line
  const eyeOffsetX = TEX_SIZE * 0.185

  const drawSubtleEdgeShade = (rgba: string) => {
    const g = ctx.createRadialGradient(
      cx,
      TEX_SIZE * 0.46,
      TEX_SIZE * 0.14,
      cx,
      TEX_SIZE * 0.5,
      TEX_SIZE * 0.54,
    )
    g.addColorStop(0, 'rgba(0,0,0,0)')
    g.addColorStop(0.76, 'rgba(0,0,0,0)')
    g.addColorStop(1, rgba)
    ctx.fillStyle = g
    ctx.fillRect(0, 0, TEX_SIZE, TEX_SIZE)
  }

  // Punch razor-smooth Bezier almond eye cutouts into alphaMap when eyeCutouts is active
  const cutSmoothEyes = (which: 'both' | 'left-only' = 'both') => {
    if (!eyeCutouts) return
    actx.save()
    actx.fillStyle = '#000000'
    const sides: (-1 | 1)[] = which === 'left-only' ? [-1] : [-1, 1]
    for (const side of sides) {
      traceAlmondEye(actx, cx + side * eyeOffsetX, eyeY, side, 1.1)
      actx.fill()
    }
    actx.restore()
  }

  if (id === 'vermilion-courage') {
    // The Mask of Courage (mask_08): exact porcelain off-white + crimson curling tendrils & ink hatching
    const baseGrad = ctx.createLinearGradient(0, 0, TEX_SIZE, TEX_SIZE)
    baseGrad.addColorStop(0, '#eef0f4')
    baseGrad.addColorStop(0.65, '#e3e6ec')
    baseGrad.addColorStop(1, '#d3d7e0')
    ctx.fillStyle = baseGrad
    ctx.fillRect(0, 0, TEX_SIZE, TEX_SIZE)
    drawSubtleEdgeShade('rgba(16, 18, 24, 0.12)')

    ctx.save()
    ctx.fillStyle = '#a82024'
    ctx.strokeStyle = '#180c0d'
    ctx.lineWidth = 2.8 * S
    ctx.lineJoin = 'round'
    ctx.lineCap = 'round'

    // Asymmetric crimson curling tendril artwork matching reference mask_08
    ctx.beginPath()
    ctx.moveTo(cx + 8 * S, TEX_SIZE * 0.03)
    ctx.bezierCurveTo(
      cx + 56 * S,
      TEX_SIZE * 0.08,
      cx + 46 * S,
      TEX_SIZE * 0.16,
      cx + 2 * S,
      TEX_SIZE * 0.15,
    )
    ctx.bezierCurveTo(
      cx - 28 * S,
      TEX_SIZE * 0.14,
      cx - 26 * S,
      TEX_SIZE * 0.21,
      cx + 12 * S,
      TEX_SIZE * 0.21,
    )
    ctx.bezierCurveTo(
      cx + 68 * S,
      TEX_SIZE * 0.21,
      cx + 60 * S,
      TEX_SIZE * 0.28,
      cx + 16 * S,
      TEX_SIZE * 0.34,
    )
    // Upper-right sweeping arch
    ctx.bezierCurveTo(
      cx + 88 * S,
      TEX_SIZE * 0.28,
      cx + 150 * S,
      TEX_SIZE * 0.31,
      cx + 140 * S,
      TEX_SIZE * 0.38,
    )
    ctx.bezierCurveTo(
      cx + 132 * S,
      TEX_SIZE * 0.41,
      cx + 114 * S,
      TEX_SIZE * 0.39,
      cx + 124 * S,
      TEX_SIZE * 0.36,
    )
    ctx.bezierCurveTo(
      cx + 108 * S,
      TEX_SIZE * 0.33,
      cx + 60 * S,
      TEX_SIZE * 0.35,
      cx + 96 * S,
      eyeY + 2 * S,
    )
    // Lower-right spiral cheek tendril
    ctx.lineTo(cx + 134 * S, eyeY + 14 * S)
    ctx.bezierCurveTo(
      cx + 132 * S,
      eyeY + 62 * S,
      cx + 104 * S,
      eyeY + 102 * S,
      cx + 68 * S,
      eyeY + 95 * S,
    )
    ctx.bezierCurveTo(
      cx + 46 * S,
      eyeY + 90 * S,
      cx + 50 * S,
      eyeY + 62 * S,
      cx + 72 * S,
      eyeY + 68 * S,
    )
    ctx.bezierCurveTo(
      cx + 66 * S,
      eyeY + 78 * S,
      cx + 78 * S,
      eyeY + 84 * S,
      cx + 88 * S,
      eyeY + 75 * S,
    )
    ctx.bezierCurveTo(
      cx + 102 * S,
      eyeY + 62 * S,
      cx + 92 * S,
      eyeY + 34 * S,
      cx + 42 * S,
      eyeY + 46 * S,
    )
    // Lower-right cheek spur & jaw wrap
    ctx.bezierCurveTo(
      cx + 36 * S,
      TEX_SIZE * 0.58,
      cx + 70 * S,
      TEX_SIZE * 0.63,
      cx + 112 * S,
      TEX_SIZE * 0.63,
    )
    ctx.bezierCurveTo(
      cx + 104 * S,
      TEX_SIZE * 0.68,
      cx + 68 * S,
      TEX_SIZE * 0.68,
      cx + 44 * S,
      TEX_SIZE * 0.7,
    )
    // Lips & chin spiral
    ctx.bezierCurveTo(
      cx + 56 * S,
      TEX_SIZE * 0.74,
      cx + 52 * S,
      TEX_SIZE * 0.8,
      cx + 22 * S,
      TEX_SIZE * 0.8,
    )
    ctx.bezierCurveTo(
      cx + 4 * S,
      TEX_SIZE * 0.8,
      cx + 12 * S,
      TEX_SIZE * 0.88,
      cx + 40 * S,
      TEX_SIZE * 0.86,
    )
    ctx.bezierCurveTo(
      cx + 56 * S,
      TEX_SIZE * 0.85,
      cx + 42 * S,
      TEX_SIZE * 0.96,
      cx - 8 * S,
      TEX_SIZE * 0.95,
    )
    ctx.bezierCurveTo(
      cx - 38 * S,
      TEX_SIZE * 0.95,
      cx - 32 * S,
      TEX_SIZE * 0.88,
      cx - 56 * S,
      TEX_SIZE * 0.87,
    )
    ctx.bezierCurveTo(
      cx - 74 * S,
      TEX_SIZE * 0.86,
      cx - 70 * S,
      TEX_SIZE * 0.79,
      cx - 42 * S,
      TEX_SIZE * 0.78,
    )
    ctx.bezierCurveTo(
      cx - 26 * S,
      TEX_SIZE * 0.77,
      cx - 40 * S,
      TEX_SIZE * 0.73,
      cx - 50 * S,
      TEX_SIZE * 0.69,
    )
    // Lower-left forked tendril
    ctx.bezierCurveTo(
      cx - 76 * S,
      TEX_SIZE * 0.69,
      cx - 96 * S,
      TEX_SIZE * 0.74,
      cx - 78 * S,
      TEX_SIZE * 0.81,
    )
    ctx.bezierCurveTo(
      cx - 104 * S,
      TEX_SIZE * 0.75,
      cx - 100 * S,
      TEX_SIZE * 0.65,
      cx - 80 * S,
      TEX_SIZE * 0.62,
    )
    ctx.bezierCurveTo(
      cx - 90 * S,
      TEX_SIZE * 0.6,
      cx - 92 * S,
      TEX_SIZE * 0.56,
      cx - 84 * S,
      TEX_SIZE * 0.54,
    )
    ctx.bezierCurveTo(
      cx - 72 * S,
      TEX_SIZE * 0.6,
      cx - 54 * S,
      TEX_SIZE * 0.58,
      cx - 38 * S,
      TEX_SIZE * 0.55,
    )
    // Left cheek curl up to upper-left spiral horn
    ctx.bezierCurveTo(
      cx - 34 * S,
      TEX_SIZE * 0.5,
      cx - 46 * S,
      eyeY + 32 * S,
      cx - 94 * S,
      eyeY + 26 * S,
    )
    ctx.bezierCurveTo(
      cx - 122 * S,
      eyeY + 46 * S,
      cx - 124 * S,
      eyeY + 78 * S,
      cx - 100 * S,
      eyeY + 94 * S,
    )
    ctx.bezierCurveTo(
      cx - 138 * S,
      eyeY + 78 * S,
      cx - 142 * S,
      eyeY + 36 * S,
      cx - 118 * S,
      eyeY + 10 * S,
    )
    ctx.bezierCurveTo(
      cx - 148 * S,
      eyeY - 14 * S,
      cx - 154 * S,
      TEX_SIZE * 0.24,
      cx - 98 * S,
      TEX_SIZE * 0.24,
    )
    ctx.bezierCurveTo(
      cx - 64 * S,
      TEX_SIZE * 0.24,
      cx - 62 * S,
      TEX_SIZE * 0.31,
      cx - 84 * S,
      TEX_SIZE * 0.32,
    )
    ctx.bezierCurveTo(
      cx - 98 * S,
      TEX_SIZE * 0.32,
      cx - 96 * S,
      TEX_SIZE * 0.28,
      cx - 108 * S,
      TEX_SIZE * 0.31,
    )
    ctx.bezierCurveTo(
      cx - 118 * S,
      TEX_SIZE * 0.35,
      cx - 98 * S,
      TEX_SIZE * 0.38,
      cx - 62 * S,
      TEX_SIZE * 0.35,
    )
    // Back up to top S-flame
    ctx.bezierCurveTo(
      cx - 26 * S,
      TEX_SIZE * 0.33,
      cx - 4 * S,
      TEX_SIZE * 0.29,
      cx + 16 * S,
      TEX_SIZE * 0.24,
    )
    ctx.bezierCurveTo(
      cx - 44 * S,
      TEX_SIZE * 0.24,
      cx - 64 * S,
      TEX_SIZE * 0.16,
      cx - 34 * S,
      TEX_SIZE * 0.1,
    )
    ctx.bezierCurveTo(
      cx - 12 * S,
      TEX_SIZE * 0.07,
      cx + 22 * S,
      TEX_SIZE * 0.12,
      cx + 8 * S,
      TEX_SIZE * 0.03,
    )
    ctx.closePath()
    ctx.fill()
    ctx.stroke()

    // Signature cel-shaded deep shadow down viewer-left side of nose bridge
    ctx.fillStyle = 'rgba(42, 8, 10, 0.46)'
    ctx.beginPath()
    ctx.moveTo(cx - 40 * S, eyeY - 22 * S)
    ctx.quadraticCurveTo(cx - 14 * S, eyeY + 26 * S, cx - 22 * S, TEX_SIZE * 0.61)
    ctx.quadraticCurveTo(cx - 4 * S, TEX_SIZE * 0.64, cx + 18 * S, TEX_SIZE * 0.61)
    ctx.quadraticCurveTo(cx - 4 * S, TEX_SIZE * 0.66, cx - 38 * S, TEX_SIZE * 0.63)
    ctx.quadraticCurveTo(cx - 46 * S, TEX_SIZE * 0.52, cx - 30 * S, eyeY + 18 * S)
    ctx.closePath()
    ctx.fill()

    // Subtle delicate anime brow arcs & crisp almond eye borders
    for (const side of [-1, 1] as const) {
      const ex = cx + side * eyeOffsetX
      ctx.strokeStyle = '#1c1b22'
      ctx.lineWidth = 2.0 * S
      ctx.beginPath()
      ctx.moveTo(ex - side * 52 * S, eyeY - 28 * S)
      ctx.quadraticCurveTo(ex, eyeY - 42 * S, ex + side * 46 * S, eyeY - 22 * S)
      ctx.stroke()

      // Subtle shaded corner bevel + sharp cel-ink border framing the almond eye cutout
      traceAlmondEye(ctx, ex, eyeY, side, 1.03)
      ctx.strokeStyle = '#16151c'
      ctx.lineWidth = 4.2 * S
      ctx.stroke()
    }

    // Closed stern sculpted anime lips
    ctx.strokeStyle = '#220b0d'
    ctx.lineWidth = 3.0 * S
    ctx.beginPath()
    ctx.moveTo(cx - 48 * S, TEX_SIZE * 0.74)
    ctx.quadraticCurveTo(cx - 14 * S, TEX_SIZE * 0.735, cx, TEX_SIZE * 0.744)
    ctx.quadraticCurveTo(cx + 14 * S, TEX_SIZE * 0.735, cx + 48 * S, TEX_SIZE * 0.74)
    ctx.stroke()
    ctx.lineWidth = 1.8 * S
    ctx.beginPath()
    ctx.moveTo(cx - 26 * S, TEX_SIZE * 0.774)
    ctx.quadraticCurveTo(cx, TEX_SIZE * 0.784, cx + 26 * S, TEX_SIZE * 0.774)
    ctx.stroke()

    // Manga pen hatching strokes along the viewer-right cheek & lower jaw
    ctx.strokeStyle = 'rgba(20, 22, 28, 0.74)'
    ctx.lineWidth = 1.6 * S
    for (let i = 0; i < 16; i++) {
      const hy = TEX_SIZE * (0.37 + i * 0.025)
      const hx = cx + (134 + Math.sin(i * 0.45) * 14) * S
      ctx.beginPath()
      ctx.moveTo(hx, hy)
      ctx.lineTo(hx + 36 * S, hy + 14 * S)
      ctx.stroke()
    }
    for (let i = 0; i < 10; i++) {
      const hx = cx + (48 + i * 9) * S
      const hy = TEX_SIZE * 0.89 - i * 4 * S
      ctx.beginPath()
      ctx.moveTo(hx, hy)
      ctx.lineTo(hx - 14 * S, hy - 34 * S)
      ctx.stroke()
    }
    ctx.restore()

    cutSmoothEyes('both')
  } else if (id === 'vermilion-core') {
    // The Vermilion Mask (mask_01): fractured terracotta half-face mask on the unified silhouette
    const grad = ctx.createLinearGradient(0, 0, TEX_SIZE * 0.75, TEX_SIZE)
    grad.addColorStop(0, '#d45c42')
    grad.addColorStop(0.55, '#c24a32')
    grad.addColorStop(1, '#8c2d1e')
    ctx.fillStyle = grad
    ctx.fillRect(0, 0, TEX_SIZE, TEX_SIZE)

    ctx.fillStyle = 'rgba(72, 20, 14, 0.58)'
    ctx.beginPath()
    ctx.moveTo(cx - 10 * S, eyeY - 26 * S)
    ctx.lineTo(cx + 38 * S, eyeY - 12 * S)
    ctx.lineTo(cx + 52 * S, TEX_SIZE * 0.61)
    ctx.lineTo(cx + 6 * S, TEX_SIZE * 0.63)
    ctx.lineTo(cx - 16 * S, eyeY + 12 * S)
    ctx.closePath()
    ctx.fill()

    ctx.strokeStyle = '#1b0a08'
    ctx.lineCap = 'round'
    ctx.lineWidth = 3.8 * S
    ctx.beginPath()
    ctx.moveTo(cx - 150 * S, eyeY - 54 * S)
    ctx.quadraticCurveTo(cx - 65 * S, eyeY - 68 * S, cx + 18 * S, eyeY - 40 * S)
    ctx.moveTo(cx - 148 * S, eyeY - 18 * S)
    ctx.quadraticCurveTo(cx - 88 * S, eyeY - 36 * S, cx - 18 * S, eyeY - 10 * S)
    ctx.moveTo(cx - 120 * S, eyeY + 56 * S)
    ctx.lineTo(cx - 38 * S, eyeY + 26 * S)
    ctx.stroke()

    ctx.strokeStyle = 'rgba(26, 10, 8, 0.78)'
    ctx.lineWidth = 2.0 * S
    for (let i = 0; i < 18; i++) {
      const hx = cx - (110 - i * 9) * S
      ctx.beginPath()
      ctx.moveTo(hx, eyeY - 82 * S)
      ctx.lineTo(hx - 10 * S, eyeY - 62 * S)
      ctx.stroke()
    }
    for (let i = 0; i < 14; i++) {
      const hy = eyeY + (34 + i * 11) * S
      ctx.beginPath()
      ctx.moveTo(cx - 135 * S, hy)
      ctx.lineTo(cx - 112 * S, hy + 22 * S)
      ctx.stroke()
    }

    traceAlmondEye(ctx, cx - eyeOffsetX, eyeY, -1, 1.03)
    ctx.strokeStyle = '#190908'
    ctx.lineWidth = 4.6 * S
    ctx.stroke()

    // Smooth razor-crisp fracture cutout in alphaMap + matching ink fracture line
    const traceFractureKeep = (c: CanvasRenderingContext2D) => {
      c.beginPath()
      c.moveTo(0, 0)
      c.lineTo(cx + 56 * S, 0)
      c.lineTo(cx + 62 * S, TEX_SIZE * 0.24)
      c.lineTo(cx + 34 * S, TEX_SIZE * 0.36)
      c.lineTo(cx + 42 * S, TEX_SIZE * 0.56)
      c.lineTo(cx + 12 * S, TEX_SIZE * 0.65)
      c.lineTo(cx - 56 * S, TEX_SIZE * 0.76)
      c.lineTo(cx - 98 * S, TEX_SIZE * 0.88)
      c.lineTo(0, TEX_SIZE)
      c.closePath()
    }
    actx.fillStyle = '#000000'
    actx.fillRect(0, 0, TEX_SIZE, TEX_SIZE)
    actx.fillStyle = '#ffffff'
    traceFractureKeep(actx)
    actx.fill()

    // Crisp black ink edge along the fracture break
    ctx.strokeStyle = '#1a0908'
    ctx.lineWidth = 5.5 * S
    traceFractureKeep(ctx)
    ctx.stroke()

    cutSmoothEyes('left-only')
  } else if (id === 'sniper-smile' || id === 'sniper-cracked') {
    // High-Rise Invasion smooth porcelain/resin white mask on the unified canonical silhouette
    const baseGrad = ctx.createLinearGradient(0, 0, 0, TEX_SIZE)
    baseGrad.addColorStop(0, '#fbfaf7')
    baseGrad.addColorStop(0.55, '#f2f0ea')
    baseGrad.addColorStop(1, '#e4e1d8')
    ctx.fillStyle = baseGrad
    ctx.fillRect(0, 0, TEX_SIZE, TEX_SIZE)
    drawSubtleEdgeShade('rgba(40, 44, 58, 0.16)')

    for (const side of [-1, 1]) {
      const ex = cx + side * eyeOffsetX
      ctx.save()
      ctx.strokeStyle = '#0e1015'
      ctx.lineWidth = 12 * S
      ctx.lineCap = 'round'
      ctx.beginPath()
      ctx.moveTo(ex - 42 * S, eyeY + 10 * S)
      ctx.quadraticCurveTo(ex, eyeY - 20 * S, ex + 42 * S, eyeY + 10 * S)
      ctx.stroke()

      ctx.strokeStyle = '#030406'
      ctx.lineWidth = 4.8 * S
      ctx.beginPath()
      ctx.moveTo(ex - 36 * S, eyeY + 8 * S)
      ctx.quadraticCurveTo(ex, eyeY - 14 * S, ex + 36 * S, eyeY + 8 * S)
      ctx.stroke()
      ctx.restore()

      bctx.strokeStyle = '#252525'
      bctx.lineWidth = 15 * S
      bctx.lineCap = 'round'
      bctx.beginPath()
      bctx.moveTo(ex - 42 * S, eyeY + 10 * S)
      bctx.quadraticCurveTo(ex, eyeY - 20 * S, ex + 42 * S, eyeY + 10 * S)
      bctx.stroke()
    }

    const mouthY = TEX_SIZE * 0.685
    ctx.save()
    ctx.strokeStyle = '#11131a'
    ctx.lineWidth = 13 * S
    ctx.lineCap = 'round'
    ctx.beginPath()
    ctx.moveTo(cx - 106 * S, mouthY - 24 * S)
    ctx.quadraticCurveTo(cx, mouthY + 56 * S, cx + 106 * S, mouthY - 24 * S)
    ctx.stroke()

    ctx.lineWidth = 7.5 * S
    for (const side of [-1, 1]) {
      ctx.beginPath()
      ctx.moveTo(cx + side * 100 * S, mouthY - 20 * S)
      ctx.quadraticCurveTo(
        cx + side * 114 * S,
        mouthY - 32 * S,
        cx + side * 116 * S,
        mouthY - 44 * S,
      )
      ctx.stroke()
    }

    for (const side of [-1, 1]) {
      const bx = cx + side * (eyeOffsetX + 20 * S)
      const blush = ctx.createRadialGradient(bx, eyeY + 48 * S, 2 * S, bx, eyeY + 48 * S, 32 * S)
      blush.addColorStop(0, 'rgba(218, 86, 98, 0.14)')
      blush.addColorStop(1, 'rgba(218, 86, 98, 0)')
      ctx.fillStyle = blush
      ctx.fillRect(bx - 36 * S, eyeY + 12 * S, 72 * S, 72 * S)
    }
    ctx.restore()

    bctx.strokeStyle = '#303030'
    bctx.lineWidth = 15 * S
    bctx.lineCap = 'round'
    bctx.beginPath()
    bctx.moveTo(cx - 106 * S, mouthY - 24 * S)
    bctx.quadraticCurveTo(cx, mouthY + 56 * S, cx + 106 * S, mouthY - 24 * S)
    bctx.stroke()

    if (id === 'sniper-cracked') {
      const drawCrack = (c: CanvasRenderingContext2D, color: string, width: number) => {
        c.save()
        c.strokeStyle = color
        c.lineWidth = width * S
        c.lineJoin = 'miter'
        c.lineCap = 'round'
        c.beginPath()
        c.moveTo(cx + 86 * S, TEX_SIZE * 0.09)
        c.lineTo(cx + 74 * S, TEX_SIZE * 0.24)
        c.lineTo(cx + 98 * S, TEX_SIZE * 0.34)
        c.lineTo(cx + 80 * S, eyeY + 4 * S)
        c.lineTo(cx + 112 * S, eyeY + 54 * S)
        c.lineTo(cx + 94 * S, TEX_SIZE * 0.63)
        c.lineTo(cx + 130 * S, TEX_SIZE * 0.73)
        c.stroke()

        c.lineWidth = width * 0.55 * S
        c.beginPath()
        c.moveTo(cx + 74 * S, TEX_SIZE * 0.24)
        c.lineTo(cx + 40 * S, TEX_SIZE * 0.3)
        c.moveTo(cx + 80 * S, eyeY + 4 * S)
        c.lineTo(cx + 44 * S, eyeY + 26 * S)
        c.moveTo(cx + 112 * S, eyeY + 54 * S)
        c.lineTo(cx + 156 * S, eyeY + 40 * S)
        c.stroke()
        c.restore()
      }
      drawCrack(ctx, 'rgba(20, 22, 28, 0.26)', 12)
      drawCrack(ctx, '#121318', 5)
      drawCrack(ctx, 'rgba(255, 65, 85, 0.45)', 1.8)
      drawCrack(bctx, '#0a0a0a', 9)
    }
  } else if (id === 'vermilion-wargod') {
    const grad = ctx.createRadialGradient(
      cx,
      TEX_SIZE * 0.45,
      30 * S,
      cx,
      TEX_SIZE * 0.5,
      TEX_SIZE * 0.58,
    )
    grad.addColorStop(0, '#e8dcc8')
    grad.addColorStop(0.68, '#cbb99e')
    grad.addColorStop(1, '#7a5d48')
    ctx.fillStyle = grad
    ctx.fillRect(0, 0, TEX_SIZE, TEX_SIZE)

    ctx.fillStyle = '#b91c18'
    ctx.beginPath()
    ctx.moveTo(cx, TEX_SIZE * 0.07)
    ctx.lineTo(cx + 56 * S, TEX_SIZE * 0.25)
    ctx.lineTo(cx, TEX_SIZE * 0.34)
    ctx.lineTo(cx - 56 * S, TEX_SIZE * 0.25)
    ctx.closePath()
    ctx.fill()

    for (const side of [-1, 1] as const) {
      ctx.strokeStyle = '#b51b17'
      ctx.lineWidth = 15 * S
      ctx.lineCap = 'round'
      ctx.beginPath()
      ctx.moveTo(cx + side * 66 * S, eyeY + 42 * S)
      ctx.quadraticCurveTo(
        cx + side * 124 * S,
        eyeY + 62 * S,
        cx + side * 160 * S,
        eyeY + 108 * S,
      )
      ctx.stroke()

      ctx.strokeStyle = '#191210'
      ctx.lineWidth = 16 * S
      ctx.beginPath()
      ctx.moveTo(cx + side * 16 * S, eyeY - 26 * S)
      ctx.lineTo(cx + side * 88 * S, eyeY - 70 * S)
      ctx.lineTo(cx + side * 156 * S, eyeY - 46 * S)
      ctx.stroke()

      traceAlmondEye(ctx, cx + side * eyeOffsetX, eyeY, side, 1.04)
      ctx.strokeStyle = '#e5b242'
      ctx.lineWidth = 6 * S
      ctx.stroke()
    }

    const my = TEX_SIZE * 0.73
    ctx.fillStyle = '#240808'
    ctx.strokeStyle = '#8d1612'
    ctx.lineWidth = 9 * S
    ctx.beginPath()
    ctx.moveTo(cx - 86 * S, my + 8 * S)
    ctx.quadraticCurveTo(cx, my - 36 * S, cx + 86 * S, my + 8 * S)
    ctx.quadraticCurveTo(cx, my + 42 * S, cx - 86 * S, my + 8 * S)
    ctx.closePath()
    ctx.fill()
    ctx.stroke()

    ctx.fillStyle = '#f7efe2'
    for (const side of [-1, 1]) {
      ctx.beginPath()
      ctx.moveTo(cx + side * 50 * S, my + 10 * S)
      ctx.lineTo(cx + side * 38 * S, my - 20 * S)
      ctx.lineTo(cx + side * 26 * S, my + 10 * S)
      ctx.closePath()
      ctx.fill()
    }

    cutSmoothEyes('both')
  } else if (id === 'vermilion-cat') {
    const grad = ctx.createRadialGradient(
      cx,
      TEX_SIZE * 0.44,
      30 * S,
      cx,
      TEX_SIZE * 0.5,
      TEX_SIZE * 0.58,
    )
    grad.addColorStop(0, '#fffdf9')
    grad.addColorStop(0.7, '#f4efe4')
    grad.addColorStop(1, '#dfd6c7')
    ctx.fillStyle = grad
    ctx.fillRect(0, 0, TEX_SIZE, TEX_SIZE)

    ctx.strokeStyle = '#d9281f'
    ctx.lineWidth = 11 * S
    ctx.lineCap = 'round'
    ctx.beginPath()
    ctx.arc(cx, TEX_SIZE * 0.21, 34 * S, Math.PI * 0.15, Math.PI * 0.85)
    ctx.stroke()

    for (const side of [-1, 1] as const) {
      ctx.strokeStyle = '#d9281f'
      ctx.lineWidth = 11 * S
      ctx.beginPath()
      ctx.moveTo(cx + side * (eyeOffsetX - 38 * S), eyeY + 8 * S)
      ctx.quadraticCurveTo(
        cx + side * (eyeOffsetX + 10 * S),
        eyeY - 26 * S,
        cx + side * (eyeOffsetX + 68 * S),
        eyeY - 18 * S,
      )
      ctx.stroke()

      traceAlmondEye(ctx, cx + side * eyeOffsetX, eyeY, side, 1.03)
      ctx.strokeStyle = '#151215'
      ctx.lineWidth = 4.6 * S
      ctx.stroke()

      ctx.strokeStyle = '#d9281f'
      ctx.lineWidth = 6.5 * S
      for (let w = 0; w < 3; w++) {
        const wy = TEX_SIZE * (0.56 + w * 0.055)
        ctx.beginPath()
        ctx.moveTo(cx + side * 82 * S, wy)
        ctx.quadraticCurveTo(
          cx + side * 132 * S,
          wy + (-6 + w * 6) * S,
          cx + side * 172 * S,
          wy + (-10 + w * 14) * S,
        )
        ctx.stroke()
      }
    }

    ctx.fillStyle = '#d9281f'
    ctx.beginPath()
    ctx.moveTo(cx - 16 * S, TEX_SIZE * 0.565)
    ctx.lineTo(cx + 16 * S, TEX_SIZE * 0.565)
    ctx.lineTo(cx, TEX_SIZE * 0.6)
    ctx.closePath()
    ctx.fill()

    ctx.strokeStyle = '#181416'
    ctx.lineWidth = 7.5 * S
    ctx.beginPath()
    ctx.moveTo(cx, TEX_SIZE * 0.6)
    ctx.lineTo(cx, TEX_SIZE * 0.655)
    ctx.moveTo(cx - 50 * S, TEX_SIZE * 0.665)
    ctx.quadraticCurveTo(cx - 24 * S, TEX_SIZE * 0.715, cx, TEX_SIZE * 0.655)
    ctx.quadraticCurveTo(cx + 24 * S, TEX_SIZE * 0.715, cx + 50 * S, TEX_SIZE * 0.665)
    ctx.stroke()

    cutSmoothEyes('both')
  } else if (id === 'anon-fawkes') {
    // Guy Fawkes: warm porcelain base, high-arched brows, thin moustache, pointed goatee, cheek blush
    const baseGrad = ctx.createLinearGradient(0, 0, 0, TEX_SIZE)
    baseGrad.addColorStop(0, '#fbf8f1')
    baseGrad.addColorStop(0.55, '#f0ebe0')
    baseGrad.addColorStop(1, '#ddd6c6')
    ctx.fillStyle = baseGrad
    ctx.fillRect(0, 0, TEX_SIZE, TEX_SIZE)
    drawSubtleEdgeShade('rgba(58, 52, 44, 0.15)')

    // Signature high-arched brow wedges tapering toward the temples
    ctx.fillStyle = '#1a181d'
    for (const side of [-1, 1]) {
      const ex = cx + side * eyeOffsetX
      const innerX = ex - side * 42 * S
      const outerX = ex + side * 58 * S
      ctx.beginPath()
      ctx.moveTo(innerX, eyeY - 26 * S)
      ctx.quadraticCurveTo(ex, eyeY - 84 * S, outerX, eyeY - 58 * S)
      ctx.quadraticCurveTo(ex, eyeY - 64 * S, innerX, eyeY - 34 * S)
      ctx.closePath()
      ctx.fill()
    }

    // Rosy cheek discs
    for (const side of [-1, 1]) {
      const bx = cx + side * (eyeOffsetX + 34 * S)
      const by = eyeY + 56 * S
      const blush = ctx.createRadialGradient(bx, by, 2 * S, bx, by, 30 * S)
      blush.addColorStop(0, 'rgba(216, 108, 112, 0.22)')
      blush.addColorStop(1, 'rgba(216, 108, 112, 0)')
      ctx.fillStyle = blush
      ctx.fillRect(bx - 34 * S, by - 34 * S, 68 * S, 68 * S)
    }

    // Thin moustache band with downward-angled tips
    const my = TEX_SIZE * 0.655
    ctx.fillStyle = '#1a181d'
    ctx.beginPath()
    ctx.moveTo(cx - 96 * S, my)
    ctx.quadraticCurveTo(cx, my + 18 * S, cx + 96 * S, my)
    ctx.quadraticCurveTo(cx, my + 4 * S, cx - 96 * S, my)
    ctx.closePath()
    ctx.fill()
    ctx.strokeStyle = '#1a181d'
    ctx.lineWidth = 5 * S
    ctx.lineCap = 'round'
    for (const side of [-1, 1]) {
      ctx.beginPath()
      ctx.moveTo(cx + side * 94 * S, my + 1 * S)
      ctx.lineTo(cx + side * 106 * S, my + 14 * S)
      ctx.stroke()
    }

    // Faint lip crease beneath the moustache
    ctx.lineWidth = 2.6 * S
    ctx.beginPath()
    ctx.moveTo(cx - 58 * S, TEX_SIZE * 0.715)
    ctx.quadraticCurveTo(cx, TEX_SIZE * 0.732, cx + 58 * S, TEX_SIZE * 0.715)
    ctx.stroke()

    // Pointed goatee tuft under the chin
    ctx.fillStyle = '#1a181d'
    ctx.beginPath()
    ctx.moveTo(cx - 30 * S, TEX_SIZE * 0.8)
    ctx.quadraticCurveTo(cx - 34 * S, TEX_SIZE * 0.885, cx, TEX_SIZE * 0.935)
    ctx.quadraticCurveTo(cx + 34 * S, TEX_SIZE * 0.885, cx + 30 * S, TEX_SIZE * 0.8)
    ctx.quadraticCurveTo(cx, TEX_SIZE * 0.845, cx - 30 * S, TEX_SIZE * 0.8)
    ctx.closePath()
    ctx.fill()
    bctx.fillStyle = '#9a9a9a'
    bctx.beginPath()
    bctx.moveTo(cx - 30 * S, TEX_SIZE * 0.8)
    bctx.quadraticCurveTo(cx - 34 * S, TEX_SIZE * 0.885, cx, TEX_SIZE * 0.935)
    bctx.quadraticCurveTo(cx + 34 * S, TEX_SIZE * 0.885, cx + 30 * S, TEX_SIZE * 0.8)
    bctx.quadraticCurveTo(cx, TEX_SIZE * 0.845, cx - 30 * S, TEX_SIZE * 0.8)
    bctx.closePath()
    bctx.fill()

    // Cel-ink almond eye borders
    for (const side of [-1, 1] as const) {
      traceAlmondEye(ctx, cx + side * eyeOffsetX, eyeY, side, 1.03)
      ctx.strokeStyle = '#16151c'
      ctx.lineWidth = 4.2 * S
      ctx.stroke()
    }

    cutSmoothEyes('both')
  } else if (id === 'anon-glitch') {
    // Cipher Mask: obsidian shell etched with cascading ASCII glyph streams & teal eye rims
    const grad = ctx.createRadialGradient(
      cx,
      TEX_SIZE * 0.42,
      30 * S,
      cx,
      TEX_SIZE * 0.5,
      TEX_SIZE * 0.6,
    )
    grad.addColorStop(0, '#1b212e')
    grad.addColorStop(0.62, '#11151f')
    grad.addColorStop(1, '#080a10')
    ctx.fillStyle = grad
    ctx.fillRect(0, 0, TEX_SIZE, TEX_SIZE)
    drawSubtleEdgeShade('rgba(0, 0, 0, 0.42)')

    const G = '01{}[]<>/\\=+*#:;$&'.split('')
    const glyph = () => G[(Math.random() * G.length) | 0]
    const cellPx = 11 * S
    ctx.font = `600 ${8.5 * S}px ui-monospace, Menlo, Consolas, monospace`
    ctx.textBaseline = 'middle'
    bctx.font = ctx.font
    bctx.textBaseline = 'middle'

    // Sparse ambient glyph field + embossed bump so the code is etched, not printed
    const cols = Math.ceil(TEX_SIZE / cellPx)
    const rows = Math.ceil(TEX_SIZE / cellPx)
    for (let gx = 0; gx < cols; gx++) {
      for (let gy = 0; gy < rows; gy++) {
        if (Math.random() < 0.085) {
          const a = 0.04 + Math.random() * 0.08
          ctx.fillStyle =
            Math.random() < 0.3 ? `rgba(94, 234, 212, ${a})` : `rgba(148, 163, 184, ${a})`
          ctx.fillText(glyph(), gx * cellPx, gy * cellPx)
          bctx.fillStyle = 'rgba(255,255,255,0.55)'
          bctx.fillText(glyph(), gx * cellPx, gy * cellPx)
        }
      }
    }
    // Brighter vertical code streams running crown → chin
    for (let s = 0; s < 14; s++) {
      const sx = (4 + Math.random() * (cols - 8)) | 0
      const sy = (Math.random() * rows * 0.6) | 0
      const len = 4 + ((Math.random() * 9) | 0)
      for (let i = 0; i < len; i++) {
        const t = 1 - i / len
        ctx.fillStyle =
          i === 0 ? `rgba(94, 234, 212, ${0.42 * t})` : `rgba(45, 212, 191, ${0.22 * t})`
        ctx.fillText(glyph(), sx * cellPx, (sy + i) * cellPx)
        bctx.fillStyle = 'rgba(255,255,255,0.7)'
        bctx.fillText(glyph(), sx * cellPx, (sy + i) * cellPx)
      }
    }

    // Glowing teal eye rims with soft outer halo
    for (const side of [-1, 1] as const) {
      traceAlmondEye(ctx, cx + side * eyeOffsetX, eyeY, side, 1.06)
      ctx.strokeStyle = 'rgba(45, 212, 191, 0.28)'
      ctx.lineWidth = 10 * S
      ctx.stroke()
      traceAlmondEye(ctx, cx + side * eyeOffsetX, eyeY, side, 1.03)
      ctx.strokeStyle = '#5eead4'
      ctx.lineWidth = 4.4 * S
      ctx.stroke()
    }

    // Terminal tick marks where a mouth would sit
    ctx.strokeStyle = 'rgba(94, 234, 212, 0.5)'
    ctx.lineWidth = 4.5 * S
    ctx.lineCap = 'round'
    for (let i = -2; i <= 2; i++) {
      ctx.beginPath()
      ctx.moveTo(cx + i * 26 * S, TEX_SIZE * 0.7)
      ctx.lineTo(cx + i * 26 * S, TEX_SIZE * 0.755)
      ctx.stroke()
    }

    cutSmoothEyes('both')
  } else if (id !== 'mech-sentinel' && id !== 'mech-vanguard') {
    // Mask of Smoke on the unified canonical silhouette
    const grad = ctx.createRadialGradient(
      cx,
      TEX_SIZE * 0.44,
      30 * S,
      cx,
      TEX_SIZE * 0.5,
      TEX_SIZE * 0.58,
    )
    grad.addColorStop(0, '#3a414f')
    grad.addColorStop(0.65, '#222631')
    grad.addColorStop(1, '#101218')
    ctx.fillStyle = grad
    ctx.fillRect(0, 0, TEX_SIZE, TEX_SIZE)

    ctx.strokeStyle = 'rgba(205, 218, 238, 0.58)'
    ctx.lineCap = 'round'
    for (const side of [-1, 1] as const) {
      ctx.lineWidth = 8.5 * S
      ctx.beginPath()
      ctx.moveTo(cx + side * 20 * S, TEX_SIZE * 0.22)
      ctx.bezierCurveTo(
        cx + side * 120 * S,
        TEX_SIZE * 0.14,
        cx + side * 158 * S,
        TEX_SIZE * 0.34,
        cx + side * 88 * S,
        TEX_SIZE * 0.34,
      )
      ctx.stroke()

      ctx.lineWidth = 6.5 * S
      ctx.beginPath()
      ctx.moveTo(cx + side * 152 * S, TEX_SIZE * 0.54)
      ctx.bezierCurveTo(
        cx + side * 118 * S,
        TEX_SIZE * 0.62,
        cx + side * 132 * S,
        TEX_SIZE * 0.75,
        cx + side * 64 * S,
        TEX_SIZE * 0.77,
      )
      ctx.stroke()

      traceAlmondEye(ctx, cx + side * eyeOffsetX, eyeY, side, 1.03)
      ctx.strokeStyle = '#ff5e4d'
      ctx.lineWidth = 5 * S
      ctx.stroke()
      ctx.strokeStyle = 'rgba(205, 218, 238, 0.58)'
    }

    ctx.strokeStyle = '#9aa8bf'
    ctx.lineWidth = 5.5 * S
    for (let i = -2; i <= 2; i++) {
      ctx.beginPath()
      ctx.moveTo(cx + i * 24 * S, TEX_SIZE * 0.7)
      ctx.lineTo(cx + i * 24 * S, TEX_SIZE * 0.76)
      ctx.stroke()
    }

    cutSmoothEyes('both')
  } else if (id === 'mech-sentinel' || id === 'mech-vanguard') {
    // Robot helm: brushed alloy plate, machined panel seams, emissive accent
    // grooves, rivets & a chin vent grille — face stays open (eyes + window cut)
    const vanguard = id === 'mech-vanguard'
    const accent = vanguard ? '#fdba74' : '#7df4ff'
    const accentDim = vanguard ? 'rgba(251, 146, 60, 0.55)' : 'rgba(125, 244, 255, 0.55)'

    const grad = ctx.createLinearGradient(0, 0, TEX_SIZE * 0.25, TEX_SIZE)
    if (vanguard) {
      grad.addColorStop(0, '#4a5364')
      grad.addColorStop(0.55, '#343b49')
      grad.addColorStop(1, '#20242e')
    } else {
      grad.addColorStop(0, '#eef3f8')
      grad.addColorStop(0.55, '#c3ccd7')
      grad.addColorStop(1, '#93a1b1')
    }
    ctx.fillStyle = grad
    ctx.fillRect(0, 0, TEX_SIZE, TEX_SIZE)
    drawSubtleEdgeShade('rgba(8, 12, 18, 0.3)')

    // Fine horizontal brushing so the plate reads as machined metal
    ctx.strokeStyle = vanguard ? 'rgba(255,255,255,0.045)' : 'rgba(30,50,70,0.05)'
    ctx.lineWidth = 1.2 * S
    for (let y = 0; y < TEX_SIZE; y += 7 * S) {
      ctx.beginPath()
      ctx.moveTo(0, y)
      ctx.lineTo(TEX_SIZE, y)
      ctx.stroke()
    }

    // Panel seam paths — shared by albedo (dark groove + glow) and bump (recess)
    const seamPath = (c2: CanvasRenderingContext2D) => {
      // Brow seam sweeping across the forehead above the eyes
      c2.moveTo(cx - 165 * S, eyeY - 62 * S)
      c2.bezierCurveTo(
        cx - 80 * S,
        eyeY - 96 * S,
        cx + 80 * S,
        eyeY - 96 * S,
        cx + 165 * S,
        eyeY - 62 * S,
      )
      // Cheek seams angling down from the outer eye corners to the jaw rim
      c2.moveTo(cx - 172 * S, eyeY + 6 * S)
      c2.bezierCurveTo(
        cx - 190 * S,
        eyeY + 90 * S,
        cx - 150 * S,
        eyeY + 190 * S,
        cx - 96 * S,
        eyeY + 260 * S,
      )
      c2.moveTo(cx + 172 * S, eyeY + 6 * S)
      c2.bezierCurveTo(
        cx + 190 * S,
        eyeY + 90 * S,
        cx + 150 * S,
        eyeY + 190 * S,
        cx + 96 * S,
        eyeY + 260 * S,
      )
      // Jaw seam wrapping the lower plate above the chin tip
      c2.moveTo(cx - 96 * S, eyeY + 268 * S)
      c2.bezierCurveTo(
        cx - 40 * S,
        eyeY + 296 * S,
        cx + 40 * S,
        eyeY + 296 * S,
        cx + 96 * S,
        eyeY + 268 * S,
      )
    }

    // Groove pass — dark recessed seams on both albedo & bump
    for (const c2 of [ctx, bctx] as const) {
      c2.beginPath()
      seamPath(c2)
      c2.strokeStyle = 'rgba(12, 16, 22, 0.85)'
      c2.lineWidth = 3.4 * S
      c2.lineJoin = 'round'
      c2.stroke()
    }
    // Emissive accent — thin glow line offset just inside each seam
    ctx.save()
    ctx.translate(0, 2.2 * S)
    ctx.beginPath()
    seamPath(ctx)
    ctx.strokeStyle = accentDim
    ctx.lineWidth = 1.6 * S
    ctx.stroke()
    ctx.restore()

    // Rivets at the seam junctions (albedo dots + raised bump caps)
    for (const [rx, ry] of [
      [cx - 165 * S, eyeY - 62 * S],
      [cx + 165 * S, eyeY - 62 * S],
      [cx - 172 * S, eyeY + 6 * S],
      [cx + 172 * S, eyeY + 6 * S],
      [cx - 96 * S, eyeY + 268 * S],
      [cx + 96 * S, eyeY + 268 * S],
      [cx, eyeY - 92 * S],
    ] as const) {
      ctx.beginPath()
      ctx.arc(rx, ry, 3.2 * S, 0, Math.PI * 2)
      ctx.fillStyle = vanguard ? '#181c24' : '#5d6b7d'
      ctx.fill()
      bctx.beginPath()
      bctx.arc(rx, ry, 3.2 * S, 0, Math.PI * 2)
      bctx.fillStyle = '#c8c8c8'
      bctx.fill()
    }

    // Chin vent grille — short machined slots under the mouth window
    ctx.strokeStyle = 'rgba(10, 14, 20, 0.8)'
    ctx.lineWidth = 4.5 * S
    ctx.lineCap = 'round'
    for (let i = -2; i <= 2; i++) {
      ctx.beginPath()
      ctx.moveTo(cx + i * 22 * S, eyeY + 222 * S)
      ctx.lineTo(cx + i * 22 * S, eyeY + 246 * S)
      ctx.stroke()
    }
    // Power-core dot between the brows on the brow seam
    ctx.beginPath()
    ctx.arc(cx, eyeY - 92 * S, 5 * S, 0, Math.PI * 2)
    ctx.fillStyle = accent
    ctx.fill()

    // Open-face cut: generous almond eye openings + a nose/mouth window so the
    // wearer's real features show through like the reference helm
    cutSmoothEyes('both')
    actx.save()
    actx.fillStyle = '#000000'
    const wHalf = 72 * S
    const winTop = eyeY + 6 * S
    const winBot = eyeY + 152 * S
    actx.beginPath()
    actx.moveTo(cx - wHalf * 0.6, winTop)
    actx.bezierCurveTo(cx - wHalf, winTop + 8 * S, cx - wHalf, winBot - 30 * S, cx - wHalf * 0.72, winBot)
    actx.bezierCurveTo(
      cx - wHalf * 0.34,
      winBot + 16 * S,
      cx + wHalf * 0.34,
      winBot + 16 * S,
      cx + wHalf * 0.72,
      winBot,
    )
    actx.bezierCurveTo(cx + wHalf, winBot - 30 * S, cx + wHalf, winTop + 8 * S, cx + wHalf * 0.6, winTop)
    actx.closePath()
    actx.fill()
    actx.restore()
  }

  // Crisp unified dark cel-ink outer perimeter line on every full mask (matching the reference ink edge)
  if (id !== 'vermilion-core') {
    ctx.save()
    traceCanonicalOutline(ctx)
    ctx.strokeStyle = '#16161c'
    ctx.lineWidth = 5.5 * S
    ctx.stroke()
    ctx.restore()
  }

  const map = new THREE.CanvasTexture(albedoCanvas)
  map.colorSpace = THREE.SRGBColorSpace
  map.anisotropy = 4
  map.needsUpdate = true

  const bumpMap = new THREE.CanvasTexture(bumpCanvas)
  bumpMap.anisotropy = 4
  bumpMap.needsUpdate = true

  const alphaMap = new THREE.CanvasTexture(alphaCanvas)
  alphaMap.anisotropy = 4
  alphaMap.needsUpdate = true

  return { map, bumpMap, alphaMap }
}

/**
 * Robot helm armor attachments in canonical face space (cheek span 1.0, +z out):
 * cranium dome cap, temple power pods and angled jaw guards — the pieces that
 * read as "helmet" beyond the landmark-following face shell.
 */
function createMechAttachments(preset: MaskAttributePreset): THREE.Group {
  const group = new THREE.Group()
  const vanguard = preset.id === 'mech-vanguard'
  const plateMat = new THREE.MeshPhysicalMaterial({
    color: preset.material.baseColor,
    roughness: preset.material.roughness,
    metalness: preset.material.metalness,
    clearcoat: preset.material.clearcoat,
    clearcoatRoughness: preset.material.clearcoatRoughness,
  })
  const darkMat = new THREE.MeshStandardMaterial({
    color: vanguard ? '#171b22' : '#4a5563',
    roughness: 0.55,
    metalness: 0.75,
  })
  const glowMat = new THREE.MeshStandardMaterial({
    color: vanguard ? '#2a150a' : '#0a2a30',
    emissive: vanguard ? '#fb923c' : '#22d3ee',
    emissiveIntensity: 1.6,
    roughness: 0.4,
    metalness: 0.2,
  })

  // Cranium dome — sphere cap floating over & behind the crown
  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(0.6, 30, 14, 0, Math.PI * 2, 0, Math.PI * 0.52),
    plateMat,
  )
  dome.position.set(0, 0.58, -0.08)
  dome.rotation.x = -0.22
  dome.renderOrder = 1
  group.add(dome)

  // Crown crest fin — thin sensor ridge along the top of the dome
  const crest = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.22, 0.42), plateMat)
  crest.position.set(0, 0.82, -0.16)
  crest.rotation.x = -0.3
  crest.renderOrder = 1
  group.add(crest)

  for (const side of [-1, 1]) {
    // Temple power pod — barrel housing + emissive core ring (ear gear in the reference)
    const pod = new THREE.Group()
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.105, 0.105, 0.13, 20), plateMat)
    barrel.rotation.z = Math.PI / 2
    barrel.renderOrder = 2
    pod.add(barrel)
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.075, 0.016, 10, 24), glowMat)
    ring.rotation.y = Math.PI / 2
    ring.position.x = side * 0.07
    ring.renderOrder = 2
    pod.add(ring)
    pod.position.set(side * 0.56, 0.1, 0.04)
    group.add(pod)

    // Jaw guard — angled cheek/jaw plate flanking the lower face
    const jaw = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.4, 0.26), plateMat)
    jaw.position.set(side * 0.44, -0.34, 0.02)
    jaw.rotation.set(0.1, side * 0.55, side * -0.12)
    jaw.renderOrder = 1
    group.add(jaw)

    const jawTrim = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.3, 0.2), darkMat)
    jawTrim.position.set(side * 0.47, -0.36, 0.09)
    jawTrim.rotation.set(0.1, side * 0.55, side * -0.12)
    jawTrim.renderOrder = 2
    group.add(jawTrim)
  }

  return group
}

/**
 * Builds a complete, pure mask-only 3D mesh group sharing the exact canonical mask silhouette.
 * No head straps or rear tails — just the contoured mask plate (+ subtle anime ink rim
 * and any preset-specific 3D reliefs such as horns or cat ears).
 */
export function buildProceduralMask(preset: MaskAttributePreset): THREE.Group {
  const group = new THREE.Group()
  if (preset.id === 'none') return group

  const shellGeo = createMeshFollowGeometry()

  const { map, bumpMap, alphaMap } = createMaskTextures(preset.id, preset.eyeCutouts)
  const usesCutout = preset.eyeCutouts || preset.id === 'vermilion-core'

  const mat = new THREE.MeshPhysicalMaterial({
    color: '#ffffff',
    map,
    bumpMap,
    bumpScale: 0.016,
    alphaMap: usesCutout ? alphaMap : null,
    alphaTest: usesCutout ? 0.5 : 0,
    roughness: preset.material.roughness,
    metalness: preset.material.metalness,
    clearcoat: preset.material.clearcoat,
    clearcoatRoughness: preset.material.clearcoatRoughness,
    emissive: preset.material.emissive
      ? new THREE.Color(preset.material.emissive)
      : new THREE.Color(0x000000),
    emissiveIntensity: preset.material.emissiveIntensity ?? 0,
    side: THREE.FrontSide,
  })

  const shell = new THREE.Mesh(shellGeo, mat)
  shell.renderOrder = 2
  group.add(shell)

  // Thin dark cel-ink outline hull hugging the exact smooth contour (honors alphaMap for eye cutouts & half-mask)
  const rimMat = new THREE.MeshBasicMaterial({
    color: '#14141a',
    alphaMap: usesCutout ? alphaMap : null,
    alphaTest: usesCutout ? 0.5 : 0,
    side: THREE.BackSide,
  })
  const rimShell = new THREE.Mesh(shellGeo, rimMat)
  rimShell.scale.set(1.015, 1.014, 0.96)
  rimShell.position.z = -0.01
  rimShell.renderOrder = 1
  group.add(rimShell)

  if (preset.id === 'vermilion-wargod') {
    const horns = createWarriorGodHorns()
    horns.userData.crownAttachment = true
    group.add(horns)
  } else if (preset.id === 'vermilion-cat') {
    const ears = createCatEars()
    ears.userData.crownAttachment = true
    group.add(ears)
  } else if (preset.collection === 'mech') {
    const gear = createMechAttachments(preset)
    gear.userData.crownAttachment = true
    group.add(gear)
  }

  return group
}

/**
 * Clones a mask template for an individual face slot while cloning only the morphable
 * shell BufferGeometry (textures & materials remain shared across slots).
 */
export function cloneMaskForSlot(template: THREE.Group): THREE.Group {
  const clone = template.clone(true)
  const clonedGeos = new Map<THREE.BufferGeometry, THREE.BufferGeometry>()

  clone.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return
    const followMeta = obj.geometry.userData.meshFollow as MeshFollowMeta | undefined
    if (!followMeta) return
    const existing = clonedGeos.get(obj.geometry)
    if (existing) {
      obj.geometry = existing
    } else {
      const cloned = obj.geometry.clone()
      // geometry.clone() shares the userData object — re-own it with a fresh smoothing state
      cloned.userData = { ...cloned.userData, meshFollow: { ...followMeta, state: followMeta.state.slice() } }
      clonedGeos.set(obj.geometry, cloned)
      obj.geometry = cloned
    }
  })

  return clone
}

/** Resizes crown attachments (horns, ears) to the measured forehead width. */
export function applyCrownAttachments(group: THREE.Group, shape: DetectedFaceShape): void {
  group.traverse((obj) => {
    if (obj.userData.crownAttachment) {
      obj.scale.set(0.76 + 0.28 * shape.foreheadW, 1, 1)
    }
  })
}

const _warpVec = new THREE.Vector3()
const _warpCenter = new THREE.Vector3()
const _smoothBuf = new Float32Array(FACE_MESH_REST.length)

// Adjacency graph from the mesh triangulation — for the Laplacian smoothing pass
const NEIGHBOR_OFFSET = new Uint16Array(FACE_MESH_VERTS + 1)
const NEIGHBOR_INDEX = (() => {
  const sets: Set<number>[] = Array.from({ length: FACE_MESH_VERTS }, () => new Set<number>())
  for (let t = 0; t < FACE_MESH_INDEX.length; t += 3) {
    const a = FACE_MESH_INDEX[t]
    const b = FACE_MESH_INDEX[t + 1]
    const c = FACE_MESH_INDEX[t + 2]
    sets[a].add(b).add(c)
    sets[b].add(a).add(c)
    sets[c].add(a).add(b)
  }
  let total = 0
  for (let i = 0; i < FACE_MESH_VERTS; i++) {
    NEIGHBOR_OFFSET[i] = total
    total += sets[i].size
  }
  NEIGHBOR_OFFSET[FACE_MESH_VERTS] = total
  const idx = new Uint16Array(total)
  for (let i = 0; i < FACE_MESH_VERTS; i++) {
    let p = NEIGHBOR_OFFSET[i]
    for (const j of sets[i]) idx[p++] = j
  }
  return idx
})()

// Temporal EMA kills jitter over time but each landmark jitters *independently*, leaving
// micro-bumps between neighbors — a Laplacian pass pulls each vertex toward its ring
// average so the surface reads manufactured-smooth. Rim verts are protected so the
// silhouette doesn't creep inward.
const MESH_LAPLACIAN = 0.45

// Live landmark depth is MediaPipe's weakest channel — blend it toward the canonical
// relief. ~45% keeps the mask's manufactured sculpt (nose, lips) dominant so artwork
// doesn't smear over the wearer's nose, while x/y still tracks the face exactly
const MESH_Z_FOLLOW = 0.45
// Silhouette rim tuck: edge verts curl inward & back so the mask wraps the face
const EDGE_TUCK_XY = 0.02
const EDGE_TUCK_Z = 0.045

/** User-tunable rigid-shell parameters (live sliders in the Mask panel). */
export interface ShellTune {
  /** Face-depth compression: 0 = flat plate, 1 = full skin relief. Default 0.5. */
  flat: number
  /** Plate standoff off the skin along the surface normal (canonical). Default 0.085. */
  lift: number
  /** Forward dome bow at the mask centre — cast-shell convexity. Default 0.055. */
  dome: number
}

export const DEFAULT_SHELL_TUNE: ShellTune = { flat: 0.5, lift: 0.085, dome: 0.055 }

/**
 * Warps every mesh vertex onto the wearer's actual 468-landmark surface.
 * Each landmark is de-rotated into the same face-local frame measureFaceShape uses,
 * expressed in canonical units by dividing by the applied root scale (so cheek
 * landmarks land at x = +/-0.5, forehead/chin at y = +/-0.67), then EMA-smoothed
 * and offset outward by MESH_STANDOFF along the surface normal. Expressions move
 * the shell for free — jaw, lips and eyelids are tracked landmarks.
 */
export function applyLandmarksToMask(
  group: THREE.Group,
  landmarks: NormalizedLandmark[],
  invQuat: THREE.Quaternion,
  aspect: number,
  scale: THREE.Vector3,
  alpha: number,
  tune: ShellTune = DEFAULT_SHELL_TUNE,
): void {
  if (landmarks.length < FACE_MESH_VERTS) return

  // Same center convention as measureFaceShape: cheek midpoint x/z, forehead-chin midpoint y
  _warpCenter.set(
    ((landmarks[234].x + landmarks[454].x) * 0.5 * 2 - 1) * aspect,
    1 - (landmarks[10].y + landmarks[152].y) * 0.5 * 2,
    -(landmarks[234].z + landmarks[454].z) * 0.5 * 2 * aspect,
  )
  const invX = 1 / scale.x
  const invY = 1 / scale.y
  const invZ = 1 / scale.z

  const geos = new Set<THREE.BufferGeometry>()
  group.traverse((obj) => {
    if (obj instanceof THREE.Mesh && obj.geometry.userData.meshFollow) {
      geos.add(obj.geometry)
    }
  })

  for (const geo of geos) {
    const meta = geo.userData.meshFollow as MeshFollowMeta
    const { state, rest } = meta
    const pos = geo.getAttribute('position') as THREE.BufferAttribute
    const arr = pos.array as Float32Array

    for (let i = 0; i < FACE_MESH_VERTS; i++) {
      const lm = landmarks[i]
      _warpVec
        .set((lm.x * 2 - 1) * aspect, 1 - lm.y * 2, -lm.z * 2 * aspect)
        .sub(_warpCenter)
        .applyQuaternion(invQuat)
      const i3 = i * 3
      const tx = _warpVec.x * invX
      const ty = _warpVec.y * invY
      const depth = _warpVec.z * invZ * MESH_Z_FOLLOW + rest[i3 + 2] * (1 - MESH_Z_FOLLOW)
      // Rigid plate: face relief compressed + manufactured centre dome
      const r = meta.radial[i]
      const tz = depth * tune.flat + tune.dome * Math.max(0, 1 - r * r)
      state[i3] += (tx - state[i3]) * alpha
      state[i3 + 1] += (ty - state[i3 + 1]) * alpha
      state[i3 + 2] += (tz - state[i3 + 2]) * alpha
    }

    // Laplacian pass: pull each vertex toward its neighbor-ring average to kill
    // independent per-landmark jitter. Rim verts damped so the edge stays put.
    for (let i = 0; i < FACE_MESH_VERTS; i++) {
      const i3 = i * 3
      const begin = NEIGHBOR_OFFSET[i]
      const deg = NEIGHBOR_OFFSET[i + 1] - begin
      let sx = 0
      let sy = 0
      let sz = 0
      for (let n = begin; n < begin + deg; n++) {
        const j3 = NEIGHBOR_INDEX[n] * 3
        sx += state[j3]
        sy += state[j3 + 1]
        sz += state[j3 + 2]
      }
      const lambda = (MESH_LAPLACIAN * (1 - meta.edge[i] * 0.6)) / Math.max(1, deg)
      _smoothBuf[i3] = state[i3] + (sx - state[i3] * deg) * lambda
      _smoothBuf[i3 + 1] = state[i3 + 1] + (sy - state[i3 + 1] * deg) * lambda
      _smoothBuf[i3 + 2] = state[i3 + 2] + (sz - state[i3 + 2] * deg) * lambda
    }
    state.set(_smoothBuf)
    for (let i = 0; i < FACE_MESH_VERTS; i++) {
      const i3 = i * 3
      arr[i3] = state[i3]
      arr[i3 + 1] = state[i3 + 1]
      arr[i3 + 2] = state[i3 + 2]
    }

    pos.needsUpdate = true
    geo.computeVertexNormals()

    // Lift the smoothed surface off the skin along its normal — a mask plate, not a
    // decal. Standoff thins over protruding features (nose stays snug) and the rim
    // tucks inward/back near the painted edge so the silhouette wraps the face.
    const nor = (geo.getAttribute('normal') as THREE.BufferAttribute).array as Float32Array
    for (let i = 0; i < FACE_MESH_VERTS; i++) {
      const i3 = i * 3
      const tuck = meta.edge[i]
      const shrink = 1 - EDGE_TUCK_XY * tuck
      const standoff = tune.lift * (1 - Math.min(0.4, rest[i3 + 2] * 0.55))
      arr[i3] = state[i3] * shrink + nor[i3] * standoff
      arr[i3 + 1] = state[i3 + 1] * shrink + nor[i3 + 1] * standoff
      arr[i3 + 2] = state[i3 + 2] + nor[i3 + 2] * standoff - EDGE_TUCK_Z * tuck
    }
    pos.needsUpdate = true
  }
}

/** Disposes only per-slot cloned morphable geometries (leaving shared template textures intact). */
export function disposeSlotGeometries(group: THREE.Object3D): void {
  const geos = new Set<THREE.BufferGeometry>()
  group.traverse((obj) => {
    if (obj instanceof THREE.Mesh && obj.geometry.userData.meshFollow) {
      geos.add(obj.geometry)
    }
  })
  geos.forEach((g) => g.dispose())
}

/** Disposes geometries, materials, and canvas textures inside a procedural or loaded mask group. */
export function disposeMaskGroup(group: THREE.Object3D): void {
  const geometries = new Set<THREE.BufferGeometry>()
  const materials = new Set<THREE.Material>()
  const textures = new Set<THREE.Texture>()

  group.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      geometries.add(obj.geometry)
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material]
      for (const m of mats) {
        materials.add(m)
        const std = m as THREE.MeshPhysicalMaterial
        if (std.map) textures.add(std.map)
        if (std.bumpMap) textures.add(std.bumpMap)
        if (std.alphaMap) textures.add(std.alphaMap)
        if (std.normalMap) textures.add(std.normalMap)
        if (std.roughnessMap) textures.add(std.roughnessMap)
      }
    }
  })

  textures.forEach((t) => t.dispose())
  materials.forEach((m) => m.dispose())
  geometries.forEach((g) => g.dispose())
}
