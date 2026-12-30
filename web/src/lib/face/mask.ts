import type { NormalizedLandmark } from '@mediapipe/tasks-vision'

// Closed polygon vertex rings derived from MediaPipe FaceLandmarker constants
// (FACE_LANDMARKS_FACE_OVAL, EYES, EYEBROWS, LIPS) ordered for clean Canvas2D fills.
export const FACE_OVAL_LOOP = [
  10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377,
  152, 148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109,
] as const

export const LEFT_EYE_LOOP = [
  263, 249, 390, 373, 374, 380, 381, 382, 362, 398, 384, 385, 386, 387, 388, 466,
] as const

export const RIGHT_EYE_LOOP = [
  33, 7, 163, 144, 145, 153, 154, 155, 133, 173, 157, 158, 159, 160, 161, 246,
] as const

export const LEFT_BROW_LOOP = [276, 283, 282, 295, 285, 336, 296, 334, 293, 300] as const
export const RIGHT_BROW_LOOP = [46, 53, 52, 65, 55, 107, 66, 105, 63, 70] as const

export const OUTER_LIPS_LOOP = [
  61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291, 409, 270, 269, 267, 0, 37, 39, 40, 185,
] as const

export const INNER_LIPS_LOOP = [
  78, 95, 88, 178, 87, 14, 317, 402, 318, 324, 308, 415, 310, 311, 312, 13, 82, 81, 80, 191,
] as const

export interface FaceLighting {
  /** Average sampled face light color tint (0..1 RGB). */
  r: number
  g: number
  b: number
  /** Mean luminance of the face ROI (0..1). */
  brightness: number
  /** Horizontal light bias (-1 = lit from left, +1 = lit from right). */
  dirX: number
}

export interface SkinMetrics {
  /** Estimated visual skin-protection & freshness index (0..100). */
  protection: number
  /** Visual harsh light / glare proxy on the face ROI (0..1). */
  exposure: number
  /** Skin tone smoothness / low-redness proxy (0..1). */
  evenness: number
  /** Human-readable status bucket. */
  status: 'Exposed' | 'Moderate' | 'Fresh' | 'Protected'
}

const MASK_SIZE = 256
const LIPS_SIZE = 128
const SAMPLE_SIZE = 48

/**
 * Shader-space anchors for the V-line geometric warp, plus a 2D jaw width
 * ratio used to auto-scale warp strength for rounder face silhouettes.
 * `face` = (centerX, browUvY, chinUvY) in the shader's flipped/mirrored UV space.
 */
export function faceWarpFrame(
  lm: NormalizedLandmark[],
  mirror: boolean,
): { face: [number, number, number]; jawRatio: number } | null {
  if (lm.length < 455) return null
  const cx = (lm[234].x + lm[454].x) * 0.5
  const browY = (lm[105].y + lm[334].y) * 0.5
  const chinY = lm[152].y
  const cheekW = Math.max(0.02, Math.abs(lm[454].x - lm[234].x))
  const jawRatio = Math.abs(lm[397].x - lm[172].x) / cheekW
  return {
    face: [mirror ? 1 - cx : cx, 1 - browY, 1 - chinY],
    jawRatio,
  }
}

/** Rounder jaws (higher ratio) get a modest auto boost; slider value stays the user cap. */
export function vlineShapeBoost(jawRatio: number): number {
  return Math.min(1.4, Math.max(0.6, 1 + (jawRatio - 0.62) * 2.2))
}

export const WARP_ANCHOR_COUNT = 11

function loopCentroid(
  lm: NormalizedLandmark[],
  indices: readonly number[],
): { x: number; y: number; r: number } {
  let x = 0
  let y = 0
  let minX = 1
  let maxX = 0
  for (const i of indices) {
    x += lm[i].x
    y += lm[i].y
    if (lm[i].x < minX) minX = lm[i].x
    if (lm[i].x > maxX) maxX = lm[i].x
  }
  return { x: x / indices.length, y: y / indices.length, r: Math.max(0.01, (maxX - minX) * 0.75) }
}

/**
 * Landmark-anchored warp & gloss zones in the shader's flipped/mirrored UV space.
 * Each anchor is (cx, cy, radius, unused); the GLSL loop applies a gaussian
 * radial contract (enlarge) / dilate (slim) per feature, and gaussian highlight
 * zones for the glass-skin specular. Layout:
 *   0-1: eye L/R   2: nose   3-4: cheek edge L/R
 *   5: nose tip    6: forehead   7-8: gloss cheekbone L/R   9-10: blush cheek L/R
 */
export function warpAnchors(
  lm: NormalizedLandmark[],
  mirror: boolean,
): Float32Array | null {
  if (lm.length < 455) return null
  const out = new Float32Array(WARP_ANCHOR_COUNT * 4)
  const ux = (x: number) => (mirror ? 1 - x : x)
  const uy = (y: number) => 1 - y
  const put = (i: number, x: number, y: number, r: number) => {
    out[i * 4] = ux(x)
    out[i * 4 + 1] = uy(y)
    out[i * 4 + 2] = r
  }

  const faceCx = (lm[234].x + lm[454].x) * 0.5
  const halfW = Math.max(0.03, Math.abs(lm[454].x - lm[234].x) * 0.5)
  const browY = (lm[105].y + lm[334].y) * 0.5

  const eyeL = loopCentroid(lm, LEFT_EYE_LOOP)
  const eyeR = loopCentroid(lm, RIGHT_EYE_LOOP)
  put(0, eyeL.x, eyeL.y, eyeL.r)
  put(1, eyeR.x, eyeR.y, eyeR.r)

  // Nose: convergence point mid-bridge; radius spans the nostril width
  const noseCx = (lm[49].x + lm[279].x) * 0.5
  put(2, noseCx, lm[6].y, Math.max(0.02, Math.abs(lm[279].x - lm[49].x) * 0.55))

  // Cheek edges pulled ~10% inward — the convergence point the edge warps toward
  put(3, faceCx + (lm[58].x - faceCx) * 0.9, lm[58].y, halfW * 0.24)
  put(4, faceCx + (lm[288].x - faceCx) * 0.9, lm[288].y, halfW * 0.24)

  // Gloss zones: nose tip, forehead between hairline and brows, cheekbones under eyes
  put(5, lm[4].x, lm[4].y, halfW * 0.13)
  put(6, faceCx, lm[10].y + (browY - lm[10].y) * 0.45, halfW * 0.32)
  put(7, eyeL.x + (eyeL.x - faceCx > 0 ? eyeL.r * 0.25 : -eyeL.r * 0.25), eyeL.y + eyeL.r * 1.15, halfW * 0.17)
  put(8, eyeR.x + (eyeR.x - faceCx > 0 ? eyeR.r * 0.25 : -eyeR.r * 0.25), eyeR.y + eyeR.r * 1.15, halfW * 0.17)

  // Blush zones: high lateral cheek, just above the cheek-slim anchors
  put(9, faceCx + (lm[58].x - faceCx) * 0.86, lm[58].y - halfW * 0.3, halfW * 0.3)
  put(10, faceCx + (lm[288].x - faceCx) * 0.86, lm[288].y - halfW * 0.3, halfW * 0.3)

  return out
}

function traceLoop(
  ctx: CanvasRenderingContext2D,
  landmarks: NormalizedLandmark[],
  indices: readonly number[],
  w: number,
  h: number,
): void {
  ctx.beginPath()
  for (let i = 0; i < indices.length; i++) {
    const lm = landmarks[indices[i]]
    const x = lm.x * w
    const y = lm.y * h
    if (i === 0) ctx.moveTo(x, y)
    else ctx.lineTo(x, y)
  }
  ctx.closePath()
}

/**
 * Generates a 256×256 tri-channel GPU mask from MediaPipe landmarks:
 *   R channel = feathered skin-only region (FACE_OVAL minus eyes, brows, lips)
 *   G channel = crisp feature region (eyes + lips) for clarity preservation
 *   B channel = structural contour & brow region (jawline/cheek perimeter + brows)
 *
 * Also performs a throttled visual exposure/tone sample on the face ROI so the
 * outdoor/public protection score reacts honestly to real frame lighting.
 */
export class SkinMask {
  readonly canvas: HTMLCanvasElement
  /** 128² single-channel texture: radial-gradient inner-lip fill (lip tint + teeth mask). */
  readonly lipsCanvas: HTMLCanvasElement
  private readonly ctx: CanvasRenderingContext2D
  private readonly lipsCtx: CanvasRenderingContext2D
  private readonly sampleCanvas: HTMLCanvasElement
  private readonly sampleCtx: CanvasRenderingContext2D
  private lastSampleAt = -1
  private rawExposure = 0.25
  private rawEvenness = 0.72
  private rawLighting: FaceLighting = { r: 0.92, g: 0.88, b: 0.84, brightness: 0.62, dirX: 0.15 }

  get lighting(): FaceLighting {
    return this.rawLighting
  }

  constructor() {
    this.canvas = document.createElement('canvas')
    this.canvas.width = MASK_SIZE
    this.canvas.height = MASK_SIZE
    this.ctx = this.canvas.getContext('2d')!

    this.lipsCanvas = document.createElement('canvas')
    this.lipsCanvas.width = LIPS_SIZE
    this.lipsCanvas.height = LIPS_SIZE
    this.lipsCtx = this.lipsCanvas.getContext('2d')!

    this.sampleCanvas = document.createElement('canvas')
    this.sampleCanvas.width = SAMPLE_SIZE
    this.sampleCanvas.height = SAMPLE_SIZE
    this.sampleCtx = this.sampleCanvas.getContext('2d', { willReadFrequently: true })!
  }

  /** Renders the R (skin) + G (eyes/lips) mask for all tracked faces. */
  update(faces: NormalizedLandmark[][]): void {
    const ctx = this.ctx
    const s = MASK_SIZE

    ctx.save()
    ctx.globalCompositeOperation = 'source-over'
    ctx.filter = 'none'
    ctx.fillStyle = '#000'
    ctx.fillRect(0, 0, s, s)

    if (faces.length === 0) {
      ctx.restore()
      return
    }

    // 1) Red channel: feathered face oval skin region
    ctx.filter = 'blur(5px)'
    ctx.fillStyle = '#ff0000'
    for (const lm of faces) {
      traceLoop(ctx, lm, FACE_OVAL_LOOP, s, s)
      ctx.fill()
    }

    // 2) Cut out eyes, brows, and lips so smoothing never blurs sharp features
    ctx.filter = 'blur(2.5px)'
    ctx.fillStyle = '#000'
    ctx.strokeStyle = '#000'
    ctx.lineJoin = 'round'
    for (const lm of faces) {
      ctx.lineWidth = 3.5
      for (const loop of [LEFT_EYE_LOOP, RIGHT_EYE_LOOP, LEFT_BROW_LOOP, RIGHT_BROW_LOOP]) {
        traceLoop(ctx, lm, loop, s, s)
        ctx.fill()
        ctx.stroke()
      }
      ctx.lineWidth = 1.5
      traceLoop(ctx, lm, OUTER_LIPS_LOOP, s, s)
      ctx.fill()
      ctx.stroke()
    }

    // 3) Green channel: eyes + lips clarity region (additive so R stays untouched)
    ctx.globalCompositeOperation = 'lighter'
    ctx.filter = 'blur(2px)'
    ctx.fillStyle = '#00ff00'
    for (const lm of faces) {
      for (const loop of [LEFT_EYE_LOOP, RIGHT_EYE_LOOP, OUTER_LIPS_LOOP]) {
        traceLoop(ctx, lm, loop, s, s)
        ctx.fill()
      }
    }

    // 4) Blue channel: jawline/cheekbone contour perimeter + eyebrows (used by Handsome/Editorial sculpt)
    ctx.filter = 'blur(5px)'
    ctx.strokeStyle = 'rgba(0, 0, 255, 0.85)'
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    for (const lm of faces) {
      // Lower-cheek & jawline contour arc along FACE_OVAL_LOOP indices 7..29
      ctx.lineWidth = 10
      ctx.beginPath()
      for (let i = 7; i <= 29; i++) {
        const pt = lm[FACE_OVAL_LOOP[i]]
        const x = pt.x * s
        const y = pt.y * s
        if (i === 7) ctx.moveTo(x, y)
        else ctx.lineTo(x, y)
      }
      ctx.stroke()

      // Eyebrow structural definition
      ctx.filter = 'blur(2px)'
      ctx.fillStyle = '#0000ff'
      for (const loop of [LEFT_BROW_LOOP, RIGHT_BROW_LOOP]) {
        traceLoop(ctx, lm, loop, s, s)
        ctx.fill()
      }
      ctx.filter = 'blur(5px)'
    }

    // 5) Inner-lip channel (own canvas): radial-gradient fill — center weight 1
    //    fading to 0 at the lip edge, so the shader gets a true gradient tint
    //    AND a brightness-gated teeth-whiten region for free.
    const lc = this.lipsCtx
    const ls = LIPS_SIZE
    lc.save()
    lc.filter = 'none'
    lc.fillStyle = '#000'
    lc.fillRect(0, 0, ls, ls)
    for (const lm of faces) {
      let cx = 0
      let cy = 0
      let minX = 1
      let maxX = 0
      let minY = 1
      let maxY = 0
      for (const i of INNER_LIPS_LOOP) {
        cx += lm[i].x
        cy += lm[i].y
        if (lm[i].x < minX) minX = lm[i].x
        if (lm[i].x > maxX) maxX = lm[i].x
        if (lm[i].y < minY) minY = lm[i].y
        if (lm[i].y > maxY) maxY = lm[i].y
      }
      cx /= INNER_LIPS_LOOP.length
      cy /= INNER_LIPS_LOOP.length
      const rad = Math.max(maxX - minX, maxY - minY) * 0.62 * ls
      const grad = lc.createRadialGradient(cx * ls, cy * ls, 0, cx * ls, cy * ls, rad)
      grad.addColorStop(0, 'rgba(255,255,255,1)')
      grad.addColorStop(0.55, 'rgba(255,255,255,0.55)')
      grad.addColorStop(1, 'rgba(255,255,255,0)')
      lc.filter = 'blur(1.5px)'
      lc.fillStyle = grad
      traceLoop(lc, lm, INNER_LIPS_LOOP, ls, ls)
      lc.fill()
    }
    lc.restore()

    ctx.restore()
  }

  /**
   * Computes an estimated visual protection & freshness score (100% local).
   * Throttles pixel readback to ~5 Hz so the 60 FPS render loop never stalls.
   */
  measure(
    source: HTMLVideoElement | HTMLImageElement,
    faces: NormalizedLandmark[][],
    smooth: number,
    fresh: number,
    shield: number,
    now: number,
  ): SkinMetrics {
    if (faces.length > 0 && (this.lastSampleAt < 0 || now - this.lastSampleAt >= 200)) {
      this.lastSampleAt = now
      this.sampleFaceLighting(source, faces[0])
    }

    // Active filter reduction offsets harsh outdoor glare and uneven redness
    const filterBoost = (smooth * 0.42 + fresh * 0.36 + shield * 0.22) * 0.52
    const ambientScore = (1 - this.rawExposure * 0.65) * 0.48 + this.rawEvenness * 0.52
    const raw = Math.min(1, Math.max(0.08, ambientScore * 0.62 + filterBoost))
    const protection = Math.round(raw * 100)

    const status: SkinMetrics['status'] =
      protection >= 80
        ? 'Protected'
        : protection >= 64
          ? 'Fresh'
          : protection >= 46
            ? 'Moderate'
            : 'Exposed'

    return {
      protection,
      exposure: this.rawExposure,
      evenness: this.rawEvenness,
      status,
    }
  }

  resetMetrics(): void {
    this.lastSampleAt = -1
  }

  private sampleFaceLighting(
    source: HTMLVideoElement | HTMLImageElement,
    landmarks: NormalizedLandmark[],
  ): void {
    const srcW = source instanceof HTMLVideoElement ? source.videoWidth : source.naturalWidth
    const srcH = source instanceof HTMLVideoElement ? source.videoHeight : source.naturalHeight
    if (!srcW || !srcH) return

    let minX = 1
    let minY = 1
    let maxX = 0
    let maxY = 0
    for (const idx of FACE_OVAL_LOOP) {
      const lm = landmarks[idx]
      if (lm.x < minX) minX = lm.x
      if (lm.x > maxX) maxX = lm.x
      if (lm.y < minY) minY = lm.y
      if (lm.y > maxY) maxY = lm.y
    }

    const sx = Math.max(0, minX * srcW)
    const sy = Math.max(0, minY * srcH)
    const sw = Math.max(1, (maxX - minX) * srcW)
    const sh = Math.max(1, (maxY - minY) * srcH)

    this.sampleCtx.drawImage(source, sx, sy, sw, sh, 0, 0, SAMPLE_SIZE, SAMPLE_SIZE)
    const { data } = this.sampleCtx.getImageData(0, 0, SAMPLE_SIZE, SAMPLE_SIZE)

    let hotPixels = 0
    let sumLuma = 0
    let sumLumaSq = 0
    let sumRedExcess = 0
    let sumR = 0
    let sumG = 0
    let sumB = 0
    let leftLuma = 0
    let leftCount = 0
    let rightLuma = 0
    let rightCount = 0
    let count = 0

    // Sample inner ellipse of the face crop (forehead, cheeks, nose)
    const half = SAMPLE_SIZE / 2
    for (let y = 4; y < SAMPLE_SIZE - 4; y += 2) {
      for (let x = 4; x < SAMPLE_SIZE - 4; x += 2) {
        const dx = (x - half) / (half * 0.8)
        const dy = (y - half) / (half * 0.85)
        if (dx * dx + dy * dy > 1) continue

        const i = (y * SAMPLE_SIZE + x) * 4
        const r = data[i] / 255
        const g = data[i + 1] / 255
        const b = data[i + 2] / 255
        const luma = 0.299 * r + 0.587 * g + 0.114 * b

        if (luma > 0.78) hotPixels++
        sumLuma += luma
        sumLumaSq += luma * luma
        sumRedExcess += Math.max(0, r - g - 0.14)
        sumR += r
        sumG += g
        sumB += b
        if (x < half) {
          leftLuma += luma
          leftCount++
        } else {
          rightLuma += luma
          rightCount++
        }
        count++
      }
    }

    if (count === 0) return
    const meanLuma = sumLuma / count
    const variance = Math.max(0, sumLumaSq / count - meanLuma * meanLuma)
    const glareRatio = hotPixels / count
    const redExcess = sumRedExcess / count

    // Smooth readings so HUD numbers don't flicker
    const nextExposure = Math.min(1, glareRatio * 1.45 + Math.sqrt(variance) * 0.85)
    const nextEvenness = Math.max(0.15, Math.min(1, 1 - redExcess * 3.2 - Math.sqrt(variance) * 0.9))

    this.rawExposure = this.rawExposure * 0.7 + nextExposure * 0.3
    this.rawEvenness = this.rawEvenness * 0.7 + nextEvenness * 0.3

    // Normalized neutral-biased light tint + left/right key light direction for 3D masks
    const avgR = sumR / count
    const avgG = sumG / count
    const avgB = sumB / count
    const maxC = Math.max(0.15, avgR, avgG, avgB)
    const nextDirX =
      leftCount > 0 && rightCount > 0
        ? Math.max(-1, Math.min(1, ((rightLuma / rightCount - leftLuma / leftCount) * 4.5)))
        : 0

    this.rawLighting = {
      r: this.rawLighting.r * 0.75 + (0.65 + 0.35 * (avgR / maxC)) * 0.25,
      g: this.rawLighting.g * 0.75 + (0.65 + 0.35 * (avgG / maxC)) * 0.25,
      b: this.rawLighting.b * 0.75 + (0.65 + 0.35 * (avgB / maxC)) * 0.25,
      brightness: this.rawLighting.brightness * 0.75 + Math.max(0.2, Math.min(1, meanLuma * 1.25)) * 0.25,
      dirX: this.rawLighting.dirX * 0.75 + nextDirX * 0.25,
    }
  }
}
