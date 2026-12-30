import type { FaceLighting, SkinMetrics } from './mask'
import type { LookGrade } from './attributes'

export interface AdviceInput {
  metrics: SkinMetrics
  lighting: FaceLighting
  grade: LookGrade
  /** Flattened blendshape scores by category name (e.g. eyeSquintLeft). */
  blend: Record<string, number>
  facePresent: boolean
}

export interface SkinAdvice {
  id: string
  level: 'warn' | 'tip' | 'ok'
  title: string
  detail: string
}

/**
 * Live skin & lighting recommendations derived from metrics the pipeline
 * already computes. Max 4 cards, warn > tip > ok, deterministic order.
 */
export function buildAdvice(input: AdviceInput): SkinAdvice[] {
  const { metrics, lighting, grade, blend, facePresent } = input
  if (!facePresent) {
    return [
      {
        id: 'no-face',
        level: 'tip',
        title: 'No face in frame',
        detail: 'Center your face in the camera to get live skin & lighting readings.',
      },
    ]
  }

  const squint = Math.max(
    blend['eyeSquintLeft'] ?? 0,
    blend['eyeSquintRight'] ?? 0,
    blend['browDownLeft'] ?? 0,
    blend['browDownRight'] ?? 0,
  )

  const out: SkinAdvice[] = []
  const push = (id: string, level: SkinAdvice['level'], title: string, detail: string) =>
    out.push({ id, level, title, detail })

  if (metrics.exposure > 0.55)
    push(
      'harsh-light',
      'warn',
      'Harsh light on face',
      'Strong glare or clipped highlights detected. Diffuse your key light or step out of direct sun — outdoors this means SPF territory.',
    )
  if (metrics.protection < 40)
    push(
      'exposed',
      'warn',
      'Skin reads exposed',
      'Protection score is low. Outdoors: SPF 30+ broad-spectrum, reapply every 2 hours, seek shade between 11:00 and 15:00.',
    )
  if (lighting.brightness < 0.35)
    push(
      'low-light',
      'warn',
      'Low light, noisy detail',
      'The face ROI is under-lit, which exaggerates texture and noise. Raise ambient light before adding more smoothing.',
    )
  if (Math.abs(lighting.dirX) > 0.6)
    push(
      'side-light',
      'tip',
      'Strong side lighting',
      'One side of your face is much brighter. Rotate toward the light source or add a fill for a more even read.',
    )
  if (metrics.evenness < 0.5)
    push(
      'uneven-tone',
      'tip',
      'Uneven tone detected',
      'Redness or tonal variation is elevated — could be lighting or skin irritation. Raise Tone Balance gradually instead of maxing Smooth.',
    )
  if (squint > 0.45)
    push(
      'squinting',
      'tip',
      'Squinting detected',
      'Your eyes are narrowed — the ambient light may be too bright or the screen too dim. Sustained squinting deepens expression lines.',
    )
  if (grade.smooth > 0.85 && grade.detailKeep < 0.15)
    push(
      'plastic-risk',
      'tip',
      'Plastic-look risk',
      'Smoothing is near max while Detail Retention is low — skin can look airbrushed on calls. Lift Detail Keep for realistic texture.',
    )

  const order = { warn: 0, tip: 1, ok: 2 }
  out.sort((a, b) => order[a.level] - order[b.level])

  if (out.length === 0)
    push(
      'looks-good',
      'ok',
      'Conditions look good',
      'Lighting is balanced and tone reads even. Keep the current setup — this is a good baseline for calls and capture.',
    )

  return out.slice(0, 4)
}

export interface GuideCard {
  k: string
  title: string
  body: string
  steps: string[]
}

/** Static healthy-skin reference — evidence-based, honest about limits. */
export const SKIN_GUIDE: readonly GuideCard[] = [
  {
    k: 'SPF',
    title: 'Daily sun protection',
    body: 'Daily broad-spectrum SPF 30+ is the single most effective skin-health habit — UV exposure drives most visible aging and pigmentation. Camera glare is not a UV measurement, but harsh visible light outdoors usually accompanies high UV.',
    steps: [
      'Apply ~2 mg/cm² (two finger-lengths for the face) every morning',
      'Reapply every 2 hours outdoors, and after sweating or toweling',
      'Shade, hats and sunglasses between 11:00–15:00 when UV peaks',
    ],
  },
  {
    k: 'HYD',
    title: 'Hydration & barrier',
    body: 'A healthy moisture barrier keeps skin resilient and visibly smoother. Apply moisturizer on slightly damp skin to lock in water; ceramides and glycerin are the most evidence-backed ingredients.',
    steps: [
      'Moisturize within 3 minutes of washing, on damp skin',
      'Look for ceramides, glycerin, hyaluronic acid on the label',
      'Drink water steadily — thirst lags behind need',
    ],
  },
  {
    k: 'CLN',
    title: 'Gentle cleansing',
    body: 'Over-washing strips the acid mantle and triggers the redness and oil rebound the camera reads as uneven tone. A pH-balanced cleanser (~pH 5.5) twice daily is enough for most skin.',
    steps: [
      'Lukewarm water — hot water strips lipids',
      'AM and PM only; rinse after heavy sweating',
      'Pat dry, never rub',
    ],
  },
  {
    k: 'SLP',
    title: 'Sleep & screen strain',
    body: '7–9 hours of sleep measurably improves skin recovery and under-eye appearance. Long screen sessions dry eyes and deepen squint lines — the app flags squinting in the advice strip when it detects it.',
    steps: [
      '20-20-20 rule: every 20 min, look 6 m away for 20 seconds',
      'Keep screen brightness near ambient, not max',
      'Dim blue-heavy light in the last hour before bed',
    ],
  },
  {
    k: 'LGT',
    title: 'Lighting for camera',
    body: 'Soft, frontal lighting genuinely improves how skin reads on camera — it reduces shadowed texture and glare hotspots more honestly than any filter. This is why the advice engine watches exposure and light direction.',
    steps: [
      'Face a window or soft lamp — never light from behind or directly above',
      'Move harsh point sources farther away or bounce them',
      'If one cheek is brighter, rotate toward the light (the app flags this)',
    ],
  },
  {
    k: 'MED',
    title: 'When to see a professional',
    body: 'Persistent redness, new moles, cystic acne, or sudden texture changes deserve a dermatologist, not a stronger filter. Visual estimates here describe lighting and tone on camera — they cannot assess skin health.',
    steps: [
      'Any mole that changes in size, color, or border — get it checked',
      'Breakouts lasting >3 months benefit from prescription options',
      'Chronic redness may be rosacea — treatable, but only diagnosed in person',
    ],
  },
] as const
