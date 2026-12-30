import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  ANIME_CATALOG,
  ANIME_SCENE_INDEX,
  ANIME_SCENES,
  FACE_CATEGORIES,
  getAnimePreset,
  getCategoryMeta,
  getDefaultLookForCategory,
  getLookPreset,
  getLooksByCategory,
  LOOK_CATALOG,
  ROBOT_CATALOG,
  getRobotPreset,
  type SkinCategory,
} from './attributes.ts'

describe('face attribute categories (attributes.ts)', () => {
  it('defines Mask, Natural, Beauty, Handsome, and Anime categories with valid scopes', () => {
    const ids = FACE_CATEGORIES.map((c) => c.id)
    assert.deepEqual(ids, ['mask', 'natural', 'beauty', 'handsome', 'anime', 'robot'])

    for (const cat of ['natural', 'beauty', 'handsome'] as SkinCategory[]) {
      const meta = getCategoryMeta(cat)
      assert.ok(meta.sliders && meta.sliders.length >= 3, `${cat} must expose at least 3 scoped sliders`)
      const looks = getLooksByCategory(cat)
      assert.ok(looks.length >= 3, `${cat} must have at least 3 curated presets`)
      assert.equal(getDefaultLookForCategory(cat).category, cat)
    }
  })

  it('optically differentiates Natural, Beauty, and Handsome grade ranges', () => {
    const natural = getLookPreset('natural-raw').grade
    const beauty = getLookPreset('beauty-dewy').grade
    const handsome = getLookPreset('handsome-sculpted').grade

    // Beauty smooths more and keeps less grain than Natural/Handsome
    assert.ok(beauty.smooth > natural.smooth)
    assert.ok(beauty.smooth > handsome.smooth)
    assert.ok(handsome.detailKeep > beauty.detailKeep + 0.2)
    assert.ok(natural.detailKeep > beauty.detailKeep + 0.2)

    // Beauty leans warm/rosy while Handsome leans cool/matte with stronger contour
    assert.ok(beauty.warmth > 0.3)
    assert.ok(handsome.warmth < -0.2)
    assert.ok(handsome.contour > beauty.contour + 0.4)
  })

  it('keeps every look preset grade within valid shader bounds', () => {
    for (const preset of LOOK_CATALOG) {
      const g = preset.grade
      for (const k of [
        'smooth',
        'detailKeep',
        'fresh',
        'contour',
        'clarity',
        'shield',
        'bright',
        'vline',
        'eyeBig',
        'noseSlim',
        'cheekSlim',
        'gloss',
        'blush',
        'lipTint',
        'aegyo',
        'teeth',
      ] as const) {
        assert.ok(g[k] >= 0 && g[k] <= 1, `${preset.id}.${k} out of [0,1]`)
      }
      assert.ok(g.warmth >= -1 && g.warmth <= 1, `${preset.id}.warmth out of [-1,1]`)
    }
  })

  it('defines the Anime Studio catalog with bounded cel-shade grades', () => {
    assert.equal(getCategoryMeta('anime').group, 'anime')
    assert.ok(ANIME_CATALOG.length >= 3, 'anime studio needs at least 3 scene presets')

    for (const preset of ANIME_CATALOG) {
      const g = preset.grade
      assert.ok(g.ink >= 0 && g.ink <= 1, `${preset.id}.ink out of [0,1]`)
      assert.ok(g.cel >= 2 && g.cel <= 8, `${preset.id}.cel out of [2,8]`)
      assert.ok(g.edge >= 0.04 && g.edge <= 0.5, `${preset.id}.edge out of [0.04,0.5]`)
      assert.ok(g.hatch >= 0 && g.hatch <= 1, `${preset.id}.hatch out of [0,1]`)
      assert.ok(g.sat >= -1 && g.sat <= 1, `${preset.id}.sat out of [-1,1]`)
      assert.equal(getAnimePreset(preset.id).id, preset.id)
    }
  })

  it('maps every Anime backdrop scene to a unique shader index', () => {
    assert.equal(ANIME_SCENES[0].id, 'real')
    const used = new Set<number>()
    for (const scene of ANIME_SCENES) {
      const idx = ANIME_SCENE_INDEX[scene.id]
      assert.ok(Number.isInteger(idx) && idx >= 0, `${scene.id} missing shader index`)
      assert.ok(!used.has(idx), `${scene.id} shares shader index ${idx}`)
      used.add(idx)
    }
  })

  it('defines the Robot Studio catalog with bounded mech grades', () => {
    assert.equal(getCategoryMeta('robot').group, 'robot')
    assert.ok(ROBOT_CATALOG.length >= 3, 'robot studio needs at least 3 frame presets')

    for (const preset of ROBOT_CATALOG) {
      const g = preset.grade
      assert.ok(g.seam >= 0 && g.seam <= 1, `${preset.id}.seam out of [0,1]`)
      assert.ok(g.plate >= 0 && g.plate <= 1, `${preset.id}.plate out of [0,1]`)
      assert.ok(g.scan >= 0 && g.scan <= 1, `${preset.id}.scan out of [0,1]`)
      assert.ok(g.glow >= 0 && g.glow <= 1, `${preset.id}.glow out of [0,1]`)
      assert.ok(g.tint >= -1 && g.tint <= 1, `${preset.id}.tint out of [-1,1]`)
      assert.ok(g.edge >= 0.04 && g.edge <= 0.5, `${preset.id}.edge out of [0.04,0.5]`)
      assert.equal(getRobotPreset(preset.id).id, preset.id)
    }
  })
})
