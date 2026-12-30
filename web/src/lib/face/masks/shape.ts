import * as THREE from 'three'
import type { NormalizedLandmark } from '@mediapipe/tasks-vision'

/**
 * Pose-invariant anatomical silhouette profile measured directly from MediaPipe's 478 landmarks.
 * All width ratios are relative to the face's cheek-to-cheek half-width (cheek = 1.0),
 * and vertical ratios are relative to the face's forehead-to-chin half-height (height = 1.0).
 */
export interface DetectedFaceShape {
  /** World-space cheek-to-cheek full width (pose-invariant 3D span). */
  worldWidth: number
  /** World-space forehead-to-chin full height (pose-invariant 3D span). */
  worldHeight: number
  /** Relative half-widths at 5 anatomical heights: forehead, temple, cheekbone, jaw, chin. */
  foreheadW: number
  templeW: number
  cheekW: number
  jawW: number
  chinW: number
  /** Normalized vertical position of the eye line in [-1 (chin) .. +1 (forehead)]. */
  eyeV: number
  /** Normalized horizontal half-spacing of eyes relative to cheek half-width. */
  eyeU: number
}

export function createDefaultFaceShape(): DetectedFaceShape {
  return {
    worldWidth: 0.35,
    worldHeight: 0.45,
    foreheadW: 0.84,
    templeW: 0.96,
    cheekW: 1.0,
    jawW: 0.8,
    chinW: 0.46,
    eyeV: 0.165,
    eyeU: 0.355,
  }
}

const _pA = new THREE.Vector3()
const _pB = new THREE.Vector3()
const _center = new THREE.Vector3()
const _fwd = new THREE.Vector3()

export type FaceShapeLabel = 'Oval' | 'Heart' | 'Round' | 'Square' | 'Oblong'

/**
 * Returns confidence in [0..1] for updating the anatomical face silhouette from the current pose.
 * At frontal angles (|yaw| <= 22 deg) confidence is 1.0; past ~45 deg profile turns where
 * far-cheek landmarks are occluded, confidence drops to 0 so the mask freezes its true front shape.
 */
export function profileConfidence(quat: THREE.Quaternion): number {
  _fwd.set(0, 0, 1).applyQuaternion(quat)
  const absYaw = Math.asin(clamp(Math.abs(_fwd.x), 0, 1))
  const lo = 0.38 // ~22 deg
  const hi = 0.78 // ~45 deg
  if (absYaw <= lo) return 1
  if (absYaw >= hi) return 0
  const t = (absYaw - lo) / (hi - lo)
  return 1 - t * t * (3 - 2 * t)
}

/** Classifies a detected face shape into an intuitive human-readable silhouette bucket. */
export function classifyFaceShape(shape: DetectedFaceShape): FaceShapeLabel {
  const aspect = shape.worldHeight / Math.max(1e-4, shape.worldWidth)
  if (aspect >= 1.38) return 'Oblong'
  if (aspect <= 1.16 && shape.jawW >= 0.82) return 'Round'
  if (shape.jawW >= 0.88 && shape.foreheadW >= 0.82) return 'Square'
  if (shape.jawW <= 0.74 && shape.foreheadW >= 0.8) return 'Heart'
  return 'Oval'
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v))
}

function toLocal(
  lm: NormalizedLandmark,
  aspect: number,
  center: THREE.Vector3,
  invQuat: THREE.Quaternion,
  out: THREE.Vector3,
): THREE.Vector3 {
  out.set((lm.x * 2 - 1) * aspect, 1 - lm.y * 2, -lm.z * 2 * aspect)
  out.sub(center).applyQuaternion(invQuat)
  return out
}

/**
 * Measures the wearer's real anatomical face contour & proportions by de-rotating
 * key MediaPipe FACE_OVAL and eye landmarks into local head space (canceling yaw/pitch/roll).
 */
export function measureFaceShape(
  lm: NormalizedLandmark[],
  invQuat: THREE.Quaternion,
  aspect: number,
  out: DetectedFaceShape,
): DetectedFaceShape {
  // Stable head center anchor in isotropic camera coordinates
  const cx = ((lm[234].x + lm[454].x) * 0.5 * 2 - 1) * aspect
  const cy = 1 - ((lm[10].y + lm[152].y) * 0.5) * 2
  const cz = -((lm[234].z + lm[454].z) * 0.5) * 2 * aspect
  _center.set(cx, cy, cz)

  // 1) True 3D cheek-to-cheek width (landmarks 234 & 454) and forehead-to-chin height (10 & 152)
  toLocal(lm[234], aspect, _center, invQuat, _pA)
  toLocal(lm[454], aspect, _center, invQuat, _pB)
  const rawW = Math.max(0.04, Math.abs(_pB.x - _pA.x))

  toLocal(lm[10], aspect, _center, invQuat, _pA)
  toLocal(lm[152], aspect, _center, invQuat, _pB)
  const topY = _pA.y
  const botY = _pB.y
  const rawH = Math.max(0.05, Math.abs(topY - botY))

  // Keep aspect ratio within realistic human face bounds so extreme profile noise stays stable;
  // a 0.95 floor lets genuinely short/wide faces measure honestly instead of inflating mask height
  const aspectRatio = clamp(rawH / rawW, 0.95, 1.55)
  const halfW = rawW * 0.5
  const halfH = rawH * 0.5
  const midY = (topY + botY) * 0.5

  const pairWidthRatio = (idxL: number, idxR: number, min: number, max: number): number => {
    toLocal(lm[idxL], aspect, _center, invQuat, _pA)
    toLocal(lm[idxR], aspect, _center, invQuat, _pB)
    const span = Math.abs(_pB.x - _pA.x) * 0.5
    return clamp(span / halfW, min, max)
  }

  // 2) 5-band contour profile along MediaPipe FACE_OVAL_LOOP pairs
  const foreheadW = pairWidthRatio(103, 332, 0.58, 1.02)
  const templeW = pairWidthRatio(162, 389, 0.82, 1.08)
  const cheekW = 1.0
  const jawW = pairWidthRatio(172, 397, 0.58, 0.98)
  const chinW = pairWidthRatio(149, 378, 0.28, 0.68)

  // 3) Exact eye line vertical position & spacing in canonical [-1..+1] mask coordinates
  toLocal(lm[33], aspect, _center, invQuat, _pA)
  toLocal(lm[133], aspect, _center, invQuat, _pB)
  const rEyeX = (_pA.x + _pB.x) * 0.5
  const rEyeY = (_pA.y + _pB.y) * 0.5

  toLocal(lm[362], aspect, _center, invQuat, _pA)
  toLocal(lm[263], aspect, _center, invQuat, _pB)
  const lEyeX = (_pA.x + _pB.x) * 0.5
  const lEyeY = (_pA.y + _pB.y) * 0.5

  const avgEyeY = (rEyeY + lEyeY) * 0.5
  const eyeV = clamp((avgEyeY - midY) / halfH, 0.04, 0.3)
  const eyeU = clamp((Math.abs(lEyeX - rEyeX) * 0.5) / halfW, 0.26, 0.46)

  out.worldWidth = rawW
  out.worldHeight = rawW * aspectRatio
  out.foreheadW = foreheadW
  out.templeW = templeW
  out.cheekW = cheekW
  out.jawW = jawW
  out.chinW = chinW
  out.eyeV = eyeV
  out.eyeU = eyeU
  return out
}

/** Exponentially smooths a face shape profile (fast initial lock, rigid zero-wobble feel while speaking). */
export function lerpFaceShape(
  cur: DetectedFaceShape,
  target: DetectedFaceShape,
  alpha: number,
  sizeAlpha: number,
): void {
  cur.worldWidth += (target.worldWidth - cur.worldWidth) * sizeAlpha
  cur.worldHeight += (target.worldHeight - cur.worldHeight) * sizeAlpha
  cur.foreheadW += (target.foreheadW - cur.foreheadW) * alpha
  cur.templeW += (target.templeW - cur.templeW) * alpha
  cur.cheekW += (target.cheekW - cur.cheekW) * alpha
  cur.jawW += (target.jawW - cur.jawW) * alpha
  cur.chinW += (target.chinW - cur.chinW) * alpha
  cur.eyeV += (target.eyeV - cur.eyeV) * alpha
  cur.eyeU += (target.eyeU - cur.eyeU) * alpha
}

/**
 * Infinitely smooth (C-infinity, ripple-free) canonical theatrical mask silhouette
 * calibrated directly to the reference anime mask shape:
 * - Broad smoothly rounded top crown (superellipse p = 2.32)
 * - Full clean temples & cheekbones (widest near eye line v ≈ +0.18)
 * - Graceful continuous jaw taper into a clean rounded chin (zero corner bumps or chin pinch)
 */
export function canonicalMaskHalfWidth(v: number): number {
  const vc = clamp(v, -1, 1)
  const p = vc >= 0 ? 2.32 : 2.04
  const base = Math.pow(Math.max(0, 1 - Math.pow(Math.abs(vc), p)), 1 / p)
  const jawTaper = 1 + 0.06 * vc - 0.12 * Math.pow(Math.max(0, -vc), 1.25)
  // Crown taper keeps the upper silhouette inside the real forehead contour —
  // without it the dome flares ~8% past the face edges and reads as a balloon
  const crownTaper = 1 - 0.09 * Math.pow(Math.max(0, vc), 2.0)
  return 0.5 * base * jawTaper * crownTaper
}

const bandGauss = (x: number, c: number, s: number): number =>
  Math.exp(-Math.pow((x - c) / s, 2))

/** Canonical (population-average) half-width ratios per anatomical band — cheek = 1.0. */
const BAND_CENTERS = { forehead: 0.72, temple: 0.3, cheek: 0.02, jaw: -0.44, chin: -0.76 } as const
const BAND_AVERAGE = { forehead: 0.84, temple: 0.96, cheek: 1.0, jaw: 0.8, chin: 0.46 } as const

/**
 * Evaluates a smooth, bump-free half-width at normalized vertical coordinate v in [-1 (chin) .. +1 (forehead)].
 * Preserves the exact smooth canonical silhouette while conforming it ~70% toward the wearer's
 * measured 5-band contour (forehead, temple, cheek, jaw, chin) via a ratio adapt — narrow
 * foreheads & slim jaws pull the mask edge inside the face so nothing floats past the skin line.
 */
export function evaluateContourHalfWidth(shape: DetectedFaceShape, v: number): number {
  const base = canonicalMaskHalfWidth(v)
  if (base <= 1e-5) return 0

  const vc = clamp(v, -1, 1)
  const wF = bandGauss(vc, BAND_CENTERS.forehead, 0.17)
  const wT = bandGauss(vc, BAND_CENTERS.temple, 0.2)
  const wC = bandGauss(vc, BAND_CENTERS.cheek, 0.24)
  const wJ = bandGauss(vc, BAND_CENTERS.jaw, 0.17)
  const wCh = bandGauss(vc, BAND_CENTERS.chin, 0.15)
  const wSum = wF + wT + wC + wJ + wCh

  const measured = clamp(
    (shape.foreheadW * wF +
      shape.templeW * wT +
      shape.cheekW * wC +
      shape.jawW * wJ +
      shape.chinW * wCh) /
      wSum,
    0.3,
    1.15,
  )
  const expected =
    (BAND_AVERAGE.forehead * wF +
      BAND_AVERAGE.temple * wT +
      BAND_AVERAGE.cheek * wC +
      BAND_AVERAGE.jaw * wJ +
      BAND_AVERAGE.chin * wCh) /
    wSum

  // Ratio vs the population average keeps the silhouette's tip behavior intact:
  // near crown/chin points measured/expected stays ~1 so the mask still closes cleanly
  const adapt = clamp(1 + (measured / Math.max(expected, 0.3) - 1) * 0.7, 0.82, 1.18)
  return base * adapt
}
