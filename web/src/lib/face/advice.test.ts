import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { buildAdvice, SKIN_GUIDE, type AdviceInput } from './advice.ts'
import { getLookPreset } from './attributes.ts'

const baseMetrics = { protection: 70, exposure: 0.3, evenness: 0.7, status: 'Fresh' as const }
const baseLighting = { r: 0.8, g: 0.78, b: 0.75, brightness: 0.6, dirX: 0 }
const baseGrade = getLookPreset('natural-daylight').grade

function input(over: Partial<AdviceInput> = {}): AdviceInput {
  return {
    metrics: { ...baseMetrics },
    lighting: { ...baseLighting },
    grade: { ...baseGrade },
    blend: {},
    facePresent: true,
    ...over,
  }
}

describe('buildAdvice (advice.ts)', () => {
  it('returns a single no-face card when no face is present', () => {
    const out = buildAdvice(input({ facePresent: false }))
    assert.equal(out.length, 1)
    assert.equal(out[0].id, 'no-face')
  })

  it('returns the ok card when all signals are healthy', () => {
    const out = buildAdvice(input())
    assert.equal(out.length, 1)
    assert.equal(out[0].id, 'looks-good')
    assert.equal(out[0].level, 'ok')
  })

  it('warns on harsh glare above threshold only', () => {
    const low = buildAdvice(input({ metrics: { ...baseMetrics, exposure: 0.5 } }))
    assert.ok(!low.some((a) => a.id === 'harsh-light'))
    const high = buildAdvice(input({ metrics: { ...baseMetrics, exposure: 0.6 } }))
    assert.equal(high[0].id, 'harsh-light')
    assert.equal(high[0].level, 'warn')
  })

  it('warns on low protection and low light', () => {
    const out = buildAdvice(
      input({
        metrics: { ...baseMetrics, protection: 30 },
        lighting: { ...baseLighting, brightness: 0.3 },
      }),
    )
    const ids = out.map((a) => a.id)
    assert.ok(ids.includes('exposed'))
    assert.ok(ids.includes('low-light'))
    assert.ok(out.every((a) => a.level === 'warn'))
  })

  it('tips on side lighting, uneven tone and squinting', () => {
    const out = buildAdvice(
      input({
        metrics: { ...baseMetrics, evenness: 0.4 },
        lighting: { ...baseLighting, dirX: 0.7 },
        blend: { eyeSquintLeft: 0.6 },
      }),
    )
    const ids = out.map((a) => a.id)
    assert.ok(ids.includes('side-light'))
    assert.ok(ids.includes('uneven-tone'))
    assert.ok(ids.includes('squinting'))
  })

  it('tips on plastic-look risk only when smooth is high and detailKeep low', () => {
    const safe = buildAdvice(input({ grade: { ...baseGrade, smooth: 0.9, detailKeep: 0.3 } }))
    assert.ok(!safe.some((a) => a.id === 'plastic-risk'))
    const risky = buildAdvice(input({ grade: { ...baseGrade, smooth: 0.9, detailKeep: 0.1 } }))
    assert.ok(risky.some((a) => a.id === 'plastic-risk'))
  })

  it('caps output at 4 cards with warns first', () => {
    const out = buildAdvice(
      input({
        metrics: { protection: 20, exposure: 0.9, evenness: 0.3, status: 'Exposed' },
        lighting: { ...baseLighting, brightness: 0.2, dirX: -0.8 },
        blend: { browDownLeft: 0.7 },
        grade: { ...baseGrade, smooth: 0.95, detailKeep: 0.05 },
      }),
    )
    assert.equal(out.length, 4)
    const order = { warn: 0, tip: 1, ok: 2 }
    for (let i = 1; i < out.length; i++) {
      assert.ok(order[out[i].level] >= order[out[i - 1].level], 'warns must sort before tips')
    }
  })
})

describe('SKIN_GUIDE (advice.ts)', () => {
  it('ships 6 detailed, non-empty guide cards', () => {
    assert.equal(SKIN_GUIDE.length, 6)
    for (const card of SKIN_GUIDE) {
      assert.ok(card.k.length >= 2 && card.k.length <= 4, `badge too long: ${card.k}`)
      assert.ok(card.title.length > 5)
      assert.ok(card.body.length > 80, `${card.title} body should be detailed`)
      assert.ok(card.steps.length >= 3, `${card.title} should list concrete steps`)
    }
  })
})
