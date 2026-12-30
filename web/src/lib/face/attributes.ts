export type FaceCategory = 'mask' | 'natural' | 'beauty' | 'handsome' | 'anime' | 'robot'
export type SkinCategory = Exclude<FaceCategory, 'mask' | 'anime' | 'robot'>

export type LookId =
  | 'natural-raw'
  | 'natural-daylight'
  | 'natural-matte'
  | 'beauty-porcelain'
  | 'beauty-dewy'
  | 'beauty-glass'
  | 'beauty-editorial'
  | 'handsome-groomed'
  | 'handsome-sculpted'
  | 'handsome-kidol'
  | 'handsome-cinema'

export interface LookGrade {
  /** Edge-preserving bilateral skin smoothing (0..1). */
  smooth: number
  /** High-pass skin grain & pore retention (0.08 = silky Beauty, 0.45 = Natural/Handsome). */
  detailKeep: number
  /** Midtone lift, redness calming & fresh vitality (0..1). */
  fresh: number
  /** Undertone & sheen balance (-1 = cool matte Handsome, 0 = neutral Natural, +1 = rosy dewy Beauty). */
  warmth: number
  /** Jawline, cheekbone & brow structural micro-contrast via SkinMask B channel (0..1). */
  contour: number
  /** Eyes, lips & brow unsharp crispness (0..1). */
  clarity: number
  /** Outdoor skin-protection veil & HUD prominence (0..1). */
  shield: number
  /** K-beauty high-key brightening: luminance lift + gentle desat on skin (0..1). */
  bright: number
  /** Geometric V-line jaw & cheek narrowing toward face center (0..1). */
  vline: number
  /** Eye enlargement via radial warp around eye centroids (0..1). */
  eyeBig: number
  /** Nose bridge slimming via radial warp (0..1). */
  noseSlim: number
  /** Lower cheek edge slimming via radial warp (0..1). */
  cheekSlim: number
  /** Glass-skin specular points on nose tip, forehead & cheekbones (0..1). */
  gloss: number
  /** Warm pink-peach flush on the high cheek zones (0..1). */
  blush: number
  /** Gradient lip tint, deepening toward the centre (0..1). */
  lipTint: number
  /** Aegyo-sal under-eye puff highlight bands (0..1). */
  aegyo: number
  /** Bright-region whitening inside the lip ring — teeth only when mouth is open (0..1). */
  teeth: number
}

export interface LookPreset {
  id: LookId
  category: SkinCategory
  name: string
  shortName: string
  badge: string
  description: string
  grade: LookGrade
  /** Filmic whole-frame color grade baked as a 16³ LUT (glass / idol / kdrama). */
  lut?: 'glass' | 'idol' | 'kdrama'
}

export interface SliderSpec {
  key:
    | 'smooth'
    | 'detailKeep'
    | 'fresh'
    | 'warmth'
    | 'clarity'
    | 'contour'
    | 'shield'
    | 'bright'
    | 'vline'
    | 'eyeBig'
    | 'noseSlim'
    | 'cheekSlim'
    | 'gloss'
    | 'blush'
    | 'lipTint'
    | 'aegyo'
    | 'teeth'
  label: string
  /** Bipolar range −1..1 (e.g. Warmth/Cool) instead of 0..1. */
  bipolar?: boolean
}

export type AttributeGroup = 'skin' | 'mask' | 'anime' | 'robot'

export interface FaceCategoryMeta {
  id: FaceCategory
  group: AttributeGroup
  label: string
  code: string
  summary: string
  sliders?: readonly SliderSpec[]
  /** Collapsible fine-tune sliders — rendered in an expandable group. */
  advancedSliders?: readonly SliderSpec[]
}

export const FACE_CATEGORIES: readonly FaceCategoryMeta[] = [
  {
    id: 'mask',
    group: 'mask',
    label: 'Mask',
    code: '3D POSE',
    summary:
      'Landmark-fitted 3D anime masks & custom .glb models with auto-shaped facial contours.',
  },
  {
    id: 'natural',
    group: 'skin',
    label: 'Natural',
    code: 'TRUE SKIN',
    summary:
      'Preserves authentic skin grain while calming redness, harsh glare, and uneven camera exposure.',
    sliders: [
      { key: 'smooth', label: 'Skin Polish' },
      { key: 'fresh', label: 'Tone Balance' },
      { key: 'shield', label: 'Outdoor Shield' },
    ],
    advancedSliders: [
      { key: 'detailKeep', label: 'Detail Keep' },
      { key: 'clarity', label: 'Feature Clarity' },
      { key: 'warmth', label: 'Warmth / Cool', bipolar: true },
    ],
  },
  {
    id: 'beauty',
    group: 'skin',
    label: 'Beauty',
    code: 'RADIANCE',
    summary:
      'Silky bilateral smoothing with luminous rosy-peach radiance and crisp eye & lip sparkle.',
    sliders: [
      { key: 'smooth', label: 'Skin Smooth' },
      { key: 'bright', label: 'K-Brighten' },
      { key: 'gloss', label: 'Glass Sheen' },
      { key: 'vline', label: 'V-Line Shape' },
      { key: 'eyeBig', label: 'Eye Enlarge' },
      { key: 'aegyo', label: 'Aegyo-sal' },
      { key: 'blush', label: 'Cheek Flush' },
      { key: 'lipTint', label: 'Gradient Lips' },
    ],
    advancedSliders: [
      { key: 'detailKeep', label: 'Detail Keep' },
      { key: 'noseSlim', label: 'Nose Slim' },
      { key: 'cheekSlim', label: 'Cheek Slim' },
      { key: 'teeth', label: 'Teeth Whiten' },
    ],
  },
  {
    id: 'handsome',
    group: 'skin',
    label: 'Handsome',
    code: 'SCULPTED',
    summary:
      'Texture-safe grooming that retains natural pores while sharpening jawline, cheekbones & brows.',
    sliders: [
      { key: 'smooth', label: 'Texture-Safe Smooth' },
      { key: 'bright', label: 'Brighten' },
      { key: 'contour', label: 'Contour & Structure' },
      { key: 'vline', label: 'V-Line Shape' },
      { key: 'noseSlim', label: 'Nose Slim' },
      { key: 'cheekSlim', label: 'Cheek Slim' },
    ],
    advancedSliders: [
      { key: 'detailKeep', label: 'Detail Keep' },
      { key: 'clarity', label: 'Feature Clarity' },
      { key: 'gloss', label: 'Subtle Sheen' },
    ],
  },
  {
    id: 'anime',
    group: 'anime',
    label: 'Anime',
    code: 'SCENE',
    summary:
      'Whole-frame cel-shade: ink outlines, posterized color bands & palette pop on every object in frame.',
  },
  {
    id: 'robot',
    group: 'robot',
    label: 'Robot',
    code: 'MECH',
    summary:
      'Whole-frame mechanization: brushed-metal bands, glowing panel seams & scanlines on every object in frame, with an optional landmark-fitted armor helm.',
  },
] as const

export interface AttributeGroupMeta {
  id: AttributeGroup
  label: string
  code: string
}

export const ATTRIBUTE_GROUPS: readonly AttributeGroupMeta[] = [
  { id: 'skin', label: 'Skin Studio', code: 'LOOKS' },
  { id: 'mask', label: 'Mask Studio', code: '3D POSE' },
  { id: 'anime', label: 'Anime Studio', code: 'SCENE' },
  { id: 'robot', label: 'Robot Studio', code: 'MECH' },
] as const

export const SKIN_CATEGORIES = FACE_CATEGORIES.filter((c) => c.group === 'skin')

export const LOOK_CATALOG: readonly LookPreset[] = [
  // --- Natural ---
  {
    id: 'natural-raw',
    category: 'natural',
    name: 'Raw Clean',
    shortName: 'Raw Clean',
    badge: 'PURE',
    description:
      'Minimal camera polish with 48% natural skin grain retained — fixes flat webcam noise without airbrushing.',
    grade: {
      smooth: 0.18,
      detailKeep: 0.48,
      fresh: 0.28,
      warmth: 0.0,
      contour: 0.06,
      clarity: 0.25,
      shield: 0.15,
      bright: 0,
      vline: 0,
      eyeBig: 0,
      noseSlim: 0,
      cheekSlim: 0,
      gloss: 0,
      blush: 0,
      lipTint: 0,
      aegyo: 0,
      teeth: 0,
    },
  },
  {
    id: 'natural-daylight',
    category: 'natural',
    name: 'Daylight Fresh',
    shortName: 'Daylight Fresh',
    badge: 'OUTDOOR',
    description:
      'Balances outdoor glare and redness with active Skin Shield telemetry and natural complexion lift.',
    grade: {
      smooth: 0.34,
      detailKeep: 0.38,
      fresh: 0.48,
      warmth: 0.06,
      contour: 0.08,
      clarity: 0.38,
      shield: 0.55,
      bright: 0,
      vline: 0,
      eyeBig: 0,
      noseSlim: 0,
      cheekSlim: 0,
      gloss: 0,
      blush: 0,
      lipTint: 0,
      aegyo: 0,
      teeth: 0.15,
    },
  },
  {
    id: 'natural-matte',
    category: 'natural',
    name: 'Studio Matte',
    shortName: 'Studio Matte',
    badge: 'MATTE',
    description:
      'Tames oily T-zone specular highlights and balances harsh desk lighting for clean video calls.',
    grade: {
      smooth: 0.3,
      detailKeep: 0.42,
      fresh: 0.36,
      warmth: -0.32,
      contour: 0.14,
      clarity: 0.36,
      shield: 0.2,
      bright: 0,
      vline: 0,
      eyeBig: 0,
      noseSlim: 0,
      cheekSlim: 0,
      gloss: 0,
      blush: 0,
      lipTint: 0,
      aegyo: 0,
      teeth: 0,
    },
  },

  // --- Beauty ---
  {
    id: 'beauty-porcelain',
    category: 'beauty',
    name: 'Soft Porcelain',
    shortName: 'Soft Porcelain',
    badge: 'SILK',
    description:
      'Velvety bilateral skin smoothing with bright neutral-cool midtone lift and soft studio glow.',
    lut: 'glass',
    grade: {
      smooth: 0.78,
      detailKeep: 0.11,
      fresh: 0.64,
      warmth: 0.22,
      contour: 0.08,
      clarity: 0.62,
      shield: 0.25,
      bright: 0.22,
      vline: 0,
      eyeBig: 0.12,
      noseSlim: 0,
      cheekSlim: 0,
      gloss: 0.30,
      blush: 0.20,
      lipTint: 0.25,
      aegyo: 0.25,
      teeth: 0.30,
    },
  },
  {
    id: 'beauty-dewy',
    category: 'beauty',
    name: 'Dewy Glow',
    shortName: 'Dewy Glow',
    badge: 'GLOW',
    description:
      'Hydrated peach-rosy vitality with luminous skin highlights and sparkling eye & lip crispness.',
    lut: 'glass',
    grade: {
      smooth: 0.68,
      detailKeep: 0.16,
      fresh: 0.72,
      warmth: 0.52,
      contour: 0.06,
      clarity: 0.7,
      shield: 0.32,
      bright: 0.28,
      vline: 0,
      eyeBig: 0.15,
      noseSlim: 0,
      cheekSlim: 0,
      gloss: 0.35,
      blush: 0.35,
      lipTint: 0.35,
      aegyo: 0.30,
      teeth: 0.35,
    },
  },
  {
    id: 'beauty-glass',
    category: 'beauty',
    name: 'K-Glass Skin',
    shortName: 'K-Glass Skin',
    badge: 'K-BEAUTY',
    description:
      'Korean glass-skin finish: high-key brightened tone, silky poreless smoothing and a gentle V-line jaw taper.',
    lut: 'glass',
    grade: {
      smooth: 0.82,
      detailKeep: 0.12,
      fresh: 0.7,
      warmth: 0.14,
      contour: 0.1,
      clarity: 0.68,
      shield: 0.25,
      bright: 0.55,
      vline: 0.5,
      eyeBig: 0.30,
      noseSlim: 0.20,
      cheekSlim: 0.30,
      gloss: 0.50,
      blush: 0.30,
      lipTint: 0.40,
      aegyo: 0.45,
      teeth: 0.40,
    },
  },
  {
    id: 'beauty-editorial',
    category: 'beauty',
    name: 'Editorial Glam',
    shortName: 'Editorial Glam',
    badge: 'GLAM',
    description:
      'Balanced magazine-grade smoothing paired with soft cheekbone contour and high-definition eye clarity.',
    lut: 'kdrama',
    grade: {
      smooth: 0.62,
      detailKeep: 0.18,
      fresh: 0.58,
      warmth: 0.36,
      contour: 0.28,
      clarity: 0.82,
      shield: 0.15,
      bright: 0.18,
      vline: 0,
      eyeBig: 0.10,
      noseSlim: 0,
      cheekSlim: 0,
      gloss: 0.20,
      blush: 0.25,
      lipTint: 0.30,
      aegyo: 0.20,
      teeth: 0.35,
    },
  },

  // --- Handsome ---
  {
    id: 'handsome-groomed',
    category: 'handsome',
    name: 'Clean Groomed',
    shortName: 'Clean Groomed',
    badge: 'GROOM',
    description:
      'Calms blemishes and redness while keeping 42% real skin texture, matte finish & crisp brows.',
    lut: 'idol',
    grade: {
      smooth: 0.32,
      detailKeep: 0.42,
      fresh: 0.34,
      warmth: -0.28,
      contour: 0.36,
      clarity: 0.62,
      shield: 0.15,
      bright: 0.12,
      vline: 0,
      eyeBig: 0,
      noseSlim: 0,
      cheekSlim: 0.10,
      gloss: 0.08,
      blush: 0,
      lipTint: 0,
      aegyo: 0,
      teeth: 0.20,
    },
  },
  {
    id: 'handsome-sculpted',
    category: 'handsome',
    name: 'Sculpted Jaw',
    shortName: 'Sculpted Jaw',
    badge: 'CONTOUR',
    description:
      'Subtle jawline, cheekbone & brow structural shading with matte highlight control and neutral tone.',
    lut: 'idol',
    grade: {
      smooth: 0.26,
      detailKeep: 0.45,
      fresh: 0.3,
      warmth: -0.42,
      contour: 0.68,
      clarity: 0.74,
      shield: 0.1,
      bright: 0.10,
      vline: 0,
      eyeBig: 0,
      noseSlim: 0.10,
      cheekSlim: 0.15,
      gloss: 0.10,
      blush: 0,
      lipTint: 0,
      aegyo: 0,
      teeth: 0.25,
    },
  },
  {
    id: 'handsome-kidol',
    category: 'handsome',
    name: 'K-Idol Clean',
    shortName: 'K-Idol Clean',
    badge: 'K-IDOL',
    description:
      'K-pop idol grooming: clean brightened skin, soft-matte finish and a subtle tapered V-line silhouette.',
    lut: 'idol',
    grade: {
      smooth: 0.5,
      detailKeep: 0.32,
      fresh: 0.5,
      warmth: -0.18,
      contour: 0.28,
      clarity: 0.66,
      shield: 0.15,
      bright: 0.42,
      vline: 0.36,
      eyeBig: 0.12,
      noseSlim: 0.20,
      cheekSlim: 0.20,
      gloss: 0.30,
      blush: 0.12,
      lipTint: 0.10,
      aegyo: 0.15,
      teeth: 0.25,
    },
  },
  {
    id: 'handsome-cinema',
    category: 'handsome',
    name: 'Cinema Sharp',
    shortName: 'Cinema Sharp',
    badge: 'CINEMA',
    description:
      'High-definition editorial contrast with crisp eye & brow detail, controlled shine, and zero plastic blur.',
    lut: 'kdrama',
    grade: {
      smooth: 0.2,
      detailKeep: 0.5,
      fresh: 0.26,
      warmth: -0.55,
      contour: 0.82,
      clarity: 0.88,
      shield: 0.0,
      bright: 0.14,
      vline: 0,
      eyeBig: 0,
      noseSlim: 0,
      cheekSlim: 0.10,
      gloss: 0.12,
      blush: 0,
      lipTint: 0,
      aegyo: 0,
      teeth: 0.30,
    },
  },
] as const

export function getCategoryMeta(category: FaceCategory): FaceCategoryMeta {
  return FACE_CATEGORIES.find((c) => c.id === category) ?? FACE_CATEGORIES[0]
}

export function getLooksByCategory(category: SkinCategory): readonly LookPreset[] {
  return LOOK_CATALOG.filter((p) => p.category === category)
}

export function getLookPreset(id: LookId): LookPreset {
  return LOOK_CATALOG.find((p) => p.id === id) ?? LOOK_CATALOG[0]
}

export function getDefaultLookForCategory(category: SkinCategory): LookPreset {
  return getLooksByCategory(category)[0] ?? LOOK_CATALOG[0]
}

// ---------------------------------------------------------------------------
// Anime Studio — whole-frame cel-shade scene styles (not face-region grades)
// ---------------------------------------------------------------------------

export type AnimeId = 'anime-shonen' | 'anime-kyoto' | 'anime-sketch' | 'anime-neo'

export interface AnimeGrade {
  /** Ink outline weight (0 = none, 1 = bold manga lines). */
  ink: number
  /** Cel quantization steps (2 = graphic poster, 8 = soft anime). */
  cel: number
  /** Edge sensitivity threshold — lower catches finer detail (0.04..0.5). */
  edge: number
  /** Cross-hatch shading density in shadow bands (0..1). */
  hatch: number
  /** Palette saturation (-1 = grayscale sketch, 0 = neutral, +1 = vivid anime). */
  sat: number
}

export interface AnimePreset {
  id: AnimeId
  name: string
  shortName: string
  badge: string
  description: string
  grade: AnimeGrade
}

export const ANIME_CATALOG: readonly AnimePreset[] = [
  {
    id: 'anime-shonen',
    name: 'Shonen Ink',
    shortName: 'Shonen Ink',
    badge: 'INK',
    description:
      'Bold manga ink outlines with hard 4-band cel shading and punchy saturated primaries.',
    grade: { ink: 0.85, cel: 4, edge: 0.16, hatch: 0.15, sat: 0.65 },
  },
  {
    id: 'anime-kyoto',
    name: 'Kyoto Soft',
    shortName: 'Kyoto Soft',
    badge: 'SOFT',
    description:
      'Gentle pencil-thin contours with soft six-band posterize — slice-of-life pastel warmth.',
    grade: { ink: 0.38, cel: 6, edge: 0.24, hatch: 0, sat: 0.3 },
  },
  {
    id: 'anime-sketch',
    name: 'Ink Sketch',
    shortName: 'Ink Sketch',
    badge: 'SKETCH',
    description:
      'Near-monochrome ink study: heavy outlines, 3-tone posterize and cross-hatched shadows.',
    grade: { ink: 0.9, cel: 3, edge: 0.11, hatch: 0.8, sat: -0.85 },
  },
  {
    id: 'anime-neo',
    name: 'Neo Cel',
    shortName: 'Neo Cel',
    badge: 'NEO',
    description:
      'High-contrast graphic poster look — crisp edges, 3 flat bands and electric saturation.',
    grade: { ink: 0.7, cel: 3, edge: 0.13, hatch: 0.3, sat: 0.9 },
  },
] as const

export function getAnimePreset(id: AnimeId): AnimePreset {
  return ANIME_CATALOG.find((p) => p.id === id) ?? ANIME_CATALOG[0]
}

// ---------------------------------------------------------------------------
// Robot Studio — whole-frame mech regrade (panel seams, metal bands, scanlines)
// ---------------------------------------------------------------------------

export type RobotId = 'robot-sentinel' | 'robot-vanguard' | 'robot-void' | 'robot-brass'

export interface RobotGrade {
  /** Panel-seam weight — Sobel edges carved as dark grooves (0..1). */
  seam: number
  /** Metal plate banding — posterized luma steps read as brushed armor (0..1). */
  plate: number
  /** Horizontal scanline / grille density (0..1). */
  scan: number
  /** Emissive accent glow on the strongest seams (0..1). */
  glow: number
  /** Alloy palette: -1 = warm brass/rust, 0 = neutral steel, +1 = teal sci-fi. */
  tint: number
  /** Edge sensitivity threshold — lower catches finer detail (0.04..0.5). */
  edge: number
}

export interface RobotPreset {
  id: RobotId
  name: string
  shortName: string
  badge: string
  description: string
  grade: RobotGrade
}

export const ROBOT_CATALOG: readonly RobotPreset[] = [
  {
    id: 'robot-sentinel',
    name: 'Sentinel Frame',
    shortName: 'Sentinel',
    badge: 'TEAL',
    description:
      'Clean white-teal alloy — bright metal bands, cyan emissive seams and a light scanline sheen.',
    grade: { seam: 0.6, plate: 0.55, scan: 0.3, glow: 0.65, tint: 0.7, edge: 0.14 },
  },
  {
    id: 'robot-vanguard',
    name: 'Vanguard Armor',
    shortName: 'Vanguard',
    badge: 'HEAVY',
    description:
      'Heavy gunmetal plating with deep machined seams and restrained power-cell glow.',
    grade: { seam: 0.8, plate: 0.75, scan: 0.45, glow: 0.25, tint: 0.25, edge: 0.2 },
  },
  {
    id: 'robot-void',
    name: 'Void Unit',
    shortName: 'Void Unit',
    badge: 'STEALTH',
    description:
      'Obsidian stealth chassis — crushed dark metal, dense scanlines and bright cyan circuit seams.',
    grade: { seam: 0.7, plate: 0.6, scan: 0.7, glow: 0.9, tint: 0.9, edge: 0.12 },
  },
  {
    id: 'robot-brass',
    name: 'Brass Automaton',
    shortName: 'Brass',
    badge: 'STEAM',
    description:
      'Warm riveted brass & copper — soft machined bands, amber glow and gentle grille.',
    grade: { seam: 0.65, plate: 0.5, scan: 0.25, glow: 0.4, tint: -0.75, edge: 0.18 },
  },
] as const

export function getRobotPreset(id: RobotId): RobotPreset {
  return ROBOT_CATALOG.find((p) => p.id === id) ?? ROBOT_CATALOG[0]
}

// Procedural animated backdrops composited behind the segmented person.
// `real` keeps the camera background (toon-styled, no compositing).
export type AnimeSceneId = 'real' | 'sunset' | 'city' | 'sakura' | 'inkwash'

export interface AnimeSceneMeta {
  id: AnimeSceneId
  label: string
  badge: string
}

export const ANIME_SCENES: readonly AnimeSceneMeta[] = [
  { id: 'real', label: 'Real Scene', badge: 'LIVE' },
  { id: 'sunset', label: 'Sunset Field', badge: 'DUSK' },
  { id: 'city', label: 'Neo City', badge: 'NEON' },
  { id: 'sakura', label: 'Sakura Drift', badge: 'BLOOM' },
  { id: 'inkwash', label: 'Ink Wash', badge: 'SUMI' },
] as const

/** Shader scene index — must match the animeScene() branches in beauty.ts. */
export const ANIME_SCENE_INDEX: Record<AnimeSceneId, number> = {
  real: 0,
  sunset: 1,
  city: 2,
  sakura: 3,
  inkwash: 4,
}
