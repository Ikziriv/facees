/**
 * Runtime-baked 16³ color-grading LUTs (256×16 RGBA atlas) — filmic looks a
 * scalar grade can't express (split-tone shadows, highlight rolloff, S-curve).
 * Baked once per id at first use; ~16 KB GPU upload.
 */
export type LutId = 'glass' | 'idol' | 'kdrama'

export const LUT_IDS: readonly LutId[] = ['glass', 'idol', 'kdrama']

const LUT_SIZE = 16
const ATLAS_W = LUT_SIZE * LUT_SIZE // 256 = 16 tiles × 16 px
const ATLAS_H = LUT_SIZE

interface GradeParams {
  /** RGB added into shadows (fades out by mid-luma). */
  shadowTint: readonly [number, number, number]
  /** RGB added into the midtone band (peaks at ~0.5 luma). */
  midTint: readonly [number, number, number]
  /** S-curve contrast amount (0..1 of full smoothstep blend). */
  contrast: number
  /** Black-point lift (0..1). */
  lift: number
  /** Highlight rolloff compression above 0.85 luma (0..1). */
  rolloff: number
  /** Overall desaturation (0..1). */
  desat: number
  /** Blend amount exposed as u_lutAmt. */
  amount: number
}

const GRADES: Record<LutId, GradeParams> = {
  // K-beauty glass: high-key, lifted neutral blacks, soft pink-neutral mids,
  // gentle highlight compression — luminous, never crushed.
  glass: {
    shadowTint: [0.018, 0.014, 0.02],
    midTint: [0.014, 0.004, 0.008],
    contrast: 0.18,
    lift: 0.045,
    rolloff: 0.4,
    desat: 0.08,
    amount: 0.7,
  },
  // K-idol clean: cool matte — teal shadows, damped warmth, tighter contrast.
  idol: {
    shadowTint: [-0.012, 0.006, 0.022],
    midTint: [-0.006, 0.0, 0.01],
    contrast: 0.3,
    lift: 0.018,
    rolloff: 0.5,
    desat: 0.18,
    amount: 0.65,
  },
  // K-drama cinema: teal shadow / warm mid split-tone with a soft S-curve.
  kdrama: {
    shadowTint: [-0.02, 0.012, 0.03],
    midTint: [0.03, 0.008, -0.018],
    contrast: 0.38,
    lift: 0.01,
    rolloff: 0.55,
    desat: 0.1,
    amount: 0.65,
  },
}

const smoothstep = (e0: number, e1: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)))
  return t * t * (3 - 2 * t)
}

function gradePixel(r: number, g: number, b: number, p: GradeParams): [number, number, number] {
  const l = 0.299 * r + 0.587 * g + 0.114 * b
  const shadowW = 1 - smoothstep(0.05, 0.5, l)
  const midW = smoothstep(0.1, 0.42, l) * (1 - smoothstep(0.58, 0.9, l))

  r += p.shadowTint[0] * shadowW + p.midTint[0] * midW
  g += p.shadowTint[1] * shadowW + p.midTint[1] * midW
  b += p.shadowTint[2] * shadowW + p.midTint[2] * midW

  // black lift → gentle S-curve → highlight rolloff → desat
  const ch = (c: number) => {
    let v = c + p.lift * (1 - c)
    v += (v * v * (3 - 2 * v) - v) * p.contrast
    v -= Math.max(0, v - 0.85) * p.rolloff
    return Math.min(1, Math.max(0, v))
  }
  r = ch(r)
  g = ch(g)
  b = ch(b)

  const l2 = 0.299 * r + 0.587 * g + 0.114 * b
  return [
    r + (l2 - r) * p.desat,
    g + (l2 - g) * p.desat,
    b + (l2 - b) * p.desat,
  ]
}

const cache = new Map<LutId, Uint8Array>()
const amounts = new Map<LutId, number>()

export function getLutPixels(id: LutId): Uint8Array {
  const hit = cache.get(id)
  if (hit) return hit

  const p = GRADES[id]
  const px = new Uint8Array(ATLAS_W * ATLAS_H * 4)
  const max = LUT_SIZE - 1
  for (let bi = 0; bi < LUT_SIZE; bi++) {
    for (let gi = 0; gi < LUT_SIZE; gi++) {
      for (let ri = 0; ri < LUT_SIZE; ri++) {
        const [r, g, b] = gradePixel(ri / max, gi / max, bi / max, p)
        const x = bi * LUT_SIZE + ri
        const i = (gi * ATLAS_W + x) * 4
        px[i] = Math.round(r * 255)
        px[i + 1] = Math.round(g * 255)
        px[i + 2] = Math.round(b * 255)
        px[i + 3] = 255
      }
    }
  }
  cache.set(id, px)
  amounts.set(id, p.amount)
  return px
}

/** The per-LUT blend strength used as u_lutAmt. */
export function getLutAmount(id: LutId): number {
  getLutPixels(id)
  return amounts.get(id) ?? 0
}
