import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import * as THREE from 'three'
import type { NormalizedLandmark } from '@mediapipe/tasks-vision'
import { FAN_CREDITS, getMaskPreset, MASK_CATALOG } from './catalog.ts'
import { parseReport } from '../report.ts'
import {
  classifyFaceShape,
  createDefaultFaceShape,
  evaluateContourHalfWidth,
  lerpFaceShape,
  measureFaceShape,
  profileConfidence,
} from './shape.ts'

function syntheticFace(opts: {
  aspect: number
  halfW?: number
  halfH?: number
  foreheadFactor?: number
  jawFactor?: number
  chinFactor?: number
  yawRad?: number
  pitchRad?: number
}): { landmarks: NormalizedLandmark[]; quat: THREE.Quaternion; invQuat: THREE.Quaternion } {
  const halfW = opts.halfW ?? 0.2
  const halfH = opts.halfH ?? 0.26
  const foreheadF = opts.foreheadFactor ?? 0.84
  const jawF = opts.jawFactor ?? 0.8
  const chinF = opts.chinFactor ?? 0.45

  const euler = new THREE.Euler(opts.pitchRad ?? 0, opts.yawRad ?? 0, 0, 'YXZ')
  const quat = new THREE.Quaternion().setFromEuler(euler)
  const landmarks: NormalizedLandmark[] = Array.from({ length: 478 }, () => ({
    x: 0.5,
    y: 0.5,
    z: 0,
    visibility: 1,
  }))

  const put = (idx: number, lx: number, ly: number, lz = 0) => {
    const v = new THREE.Vector3(lx, ly, lz).applyQuaternion(quat)
    landmarks[idx] = {
      x: (v.x / opts.aspect + 1) / 2,
      y: (1 - v.y) / 2,
      z: -v.z / (2 * opts.aspect),
      visibility: 1,
    }
  }

  // Cheekbones, forehead, chin
  put(234, -halfW, 0)
  put(454, halfW, 0)
  put(10, 0, halfH)
  put(152, 0, -halfH)

  // Forehead, temple, jaw, chin contour pairs
  put(103, -halfW * foreheadF, halfH * 0.72)
  put(332, halfW * foreheadF, halfH * 0.72)
  put(162, -halfW * 0.96, halfH * 0.36)
  put(389, halfW * 0.96, halfH * 0.36)
  put(172, -halfW * jawF, -halfH * 0.44)
  put(397, halfW * jawF, -halfH * 0.44)
  put(149, -halfW * chinF, -halfH * 0.76)
  put(378, halfW * chinF, -halfH * 0.76)

  // Eye corners & glabella/nose
  put(33, -halfW * 0.46, halfH * 0.18)
  put(133, -halfW * 0.24, halfH * 0.18)
  put(362, halfW * 0.24, halfH * 0.18)
  put(263, halfW * 0.46, halfH * 0.18)
  put(168, 0, halfH * 0.2)
  put(1, 0, -halfH * 0.04, 0.08)

  return { landmarks, quat, invQuat: quat.clone().invert() }
}

describe('auto face-shape detection (shape.ts)', () => {
  it('distinguishes slim heart jaw from wide square jaw contours', () => {
    const slim = syntheticFace({ aspect: 16 / 9, jawFactor: 0.64, foreheadFactor: 0.86 })
    const wide = syntheticFace({ aspect: 16 / 9, jawFactor: 0.94, foreheadFactor: 0.88 })

    const sSlim = measureFaceShape(slim.landmarks, slim.invQuat, 16 / 9, createDefaultFaceShape())
    const sWide = measureFaceShape(wide.landmarks, wide.invQuat, 16 / 9, createDefaultFaceShape())

    assert.ok(sWide.jawW > sSlim.jawW + 0.25)
    assert.ok(evaluateContourHalfWidth(sWide, -0.44) > evaluateContourHalfWidth(sSlim, -0.44))
    assert.equal(classifyFaceShape(sSlim), 'Heart')
    assert.equal(classifyFaceShape(sWide), 'Square')
  })

  it('stays pose-invariant across 30 deg yaw and 15 deg pitch', () => {
    const front = syntheticFace({ aspect: 1, jawFactor: 0.76 })
    const turned = syntheticFace({
      aspect: 1,
      jawFactor: 0.76,
      yawRad: (30 * Math.PI) / 180,
      pitchRad: (15 * Math.PI) / 180,
    })

    const sFront = measureFaceShape(front.landmarks, front.invQuat, 1, createDefaultFaceShape())
    const sTurned = measureFaceShape(turned.landmarks, turned.invQuat, 1, createDefaultFaceShape())

    assert.ok(Math.abs(sFront.worldWidth - sTurned.worldWidth) < 0.005)
    assert.ok(Math.abs(sFront.jawW - sTurned.jawW) < 0.005)
    assert.ok(Math.abs(sFront.eyeV - sTurned.eyeV) < 0.005)
  })

  it('freezes contour updates past 45 deg profile yaw to prevent occlusion collapse', () => {
    const qFront = new THREE.Quaternion()
    const qMild = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), 0.55)
    const qProfile = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), 0.92)

    assert.equal(profileConfidence(qFront), 1)
    assert.ok(profileConfidence(qMild) > 0.2 && profileConfidence(qMild) < 0.9)
    assert.equal(profileConfidence(qProfile), 0)

    const cur = createDefaultFaceShape()
    const target = { ...cur, jawW: 0.58 }
    lerpFaceShape(cur, target, 0, 1)
    assert.equal(cur.jawW, 0.8)
  })
})

describe('mask catalog & fan credits', () => {
  it('exposes Courage (08), Vermilion (01), Sniper & custom-glb presets cleanly', () => {
    assert.ok(MASK_CATALOG.some((m) => m.id === 'vermilion-courage'))
    assert.ok(MASK_CATALOG.some((m) => m.id === 'vermilion-core'))
    assert.ok(MASK_CATALOG.some((m) => m.id === 'sniper-smile'))
    assert.equal(getMaskPreset('custom-glb').id, 'custom-glb')
    assert.ok(FAN_CREDITS.length >= 3)
    for (const c of FAN_CREDITS) {
      assert.ok(c.url.startsWith('https://'))
    }
  })
})

describe('native detection report contract', () => {
  it('validates well-formed reports and rejects malformed payloads', () => {
    const valid = parseReport({
      width: 512,
      height: 512,
      faces: [{ x: 100, y: 120, w: 180, h: 200, score: 0.97 }],
    })
    assert.equal(valid.faces.length, 1)
    assert.throws(() => parseReport({ width: 512, faces: [] }))
    assert.throws(() => parseReport({ width: 512, height: 512, faces: [{ x: 1 }] }))
  })
})
