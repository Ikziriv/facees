export type MaskId =
  | 'none'
  | 'vermilion-courage'
  | 'vermilion-core'
  | 'sniper-smile'
  | 'sniper-cracked'
  | 'vermilion-wargod'
  | 'vermilion-cat'
  | 'vermilion-smoke'
  | 'anon-fawkes'
  | 'anon-glitch'
  | 'mech-sentinel'
  | 'mech-vanguard'
  | 'custom-glb'

export type MaskCollection =
  | 'high-rise-invasion'
  | 'vermilion-mask'
  | 'anonymous'
  | 'mech'
  | 'custom'
export type AuraStyle = 'none' | 'crimson-flame' | 'smoke' | 'cat-gleam' | 'crack-pulse'

export interface MaskAttributePreset {
  id: MaskId
  name: string
  shortName: string
  collection: MaskCollection
  badge: string
  description: string
  /** Optional vendored .glb URL under /masks/ — falls back to procedural 3D mesh if omitted. */
  modelUrl?: string
  /** Local offset in canonical face units [x, y, z]. */
  offset: [number, number, number]
  /** Scale multiplier relative to detected face width. */
  scale: [number, number, number]
  /** Cut real eye openings so the wearer's live eyes show through. */
  eyeCutouts: boolean
  material: {
    baseColor: string
    roughness: number
    metalness: number
    clearcoat: number
    clearcoatRoughness: number
    emissive?: string
    emissiveIntensity?: number
  }
  aura: {
    style: AuraStyle
    color: string
    accentColor: string
    /** Blendshape name that intensifies the aura (e.g. jawOpen, browDownLeft). */
    triggerBlendshape?: string
  }
}

export interface FanCredit {
  title: string
  origin: string
  role: string
  url: string
  note: string
}

export const MASK_CATALOG: readonly MaskAttributePreset[] = [
  {
    id: 'none',
    name: 'No Mask',
    shortName: 'Off',
    collection: 'custom',
    badge: 'OFF',
    description: 'Beauty & skin protection only — no 3D mask attribute.',
    offset: [0, 0, 0],
    scale: [1, 1, 1],
    eyeCutouts: false,
    material: {
      baseColor: '#ffffff',
      roughness: 0.4,
      metalness: 0,
      clearcoat: 0,
      clearcoatRoughness: 0.4,
    },
    aura: { style: 'none', color: '#40e0d0', accentColor: '#40e0d0' },
  },
  {
    id: 'vermilion-courage',
    name: 'The Mask of Courage',
    shortName: 'Courage (08)',
    collection: 'vermilion-mask',
    badge: 'MASK 08',
    description:
      'Clean matte porcelain mask with asymmetric crimson curling tendrils, manga ink hatching & eye cutouts — pure mask only.',
    offset: [0, 0.01, 0.04],
    scale: [0.99, 0.99, 1.0],
    eyeCutouts: true,
    material: {
      baseColor: '#eceef2',
      roughness: 0.52,
      metalness: 0.02,
      clearcoat: 0.18,
      clearcoatRoughness: 0.42,
    },
    aura: {
      style: 'crimson-flame',
      color: '#b82428',
      accentColor: '#ff7b54',
      triggerBlendshape: 'jawOpen',
    },
  },
  {
    id: 'vermilion-core',
    name: 'The Vermilion Mask',
    shortName: 'Vermilion (01)',
    collection: 'vermilion-mask',
    badge: 'HALF MASK',
    description:
      'Fractured terracotta-vermilion half-face mask with carved brow, nose bridge & bold ink cross-hatching.',
    offset: [0, 0.02, 0.04],
    scale: [1.07, 1.07, 1.05],
    eyeCutouts: true,
    material: {
      baseColor: '#c95138',
      roughness: 0.62,
      metalness: 0.04,
      clearcoat: 0.12,
      clearcoatRoughness: 0.5,
    },
    aura: {
      style: 'crimson-flame',
      color: '#d94832',
      accentColor: '#ffb703',
      triggerBlendshape: 'jawOpen',
    },
  },
  {
    id: 'sniper-smile',
    name: 'Sniper Smile Mask',
    shortName: 'Sniper Smile',
    collection: 'high-rise-invasion',
    badge: 'RESIN',
    description:
      'High-Rise Invasion inspired smooth white resin mask with fixed smile & crescent eye slits — no strap.',
    offset: [0, 0.01, 0.04],
    scale: [0.99, 0.99, 1.0],
    eyeCutouts: false,
    material: {
      baseColor: '#f6f5f0',
      roughness: 0.24,
      metalness: 0.02,
      clearcoat: 0.88,
      clearcoatRoughness: 0.14,
    },
    aura: {
      style: 'crack-pulse',
      color: '#e6ecff',
      accentColor: '#ff4f6d',
      triggerBlendshape: 'mouthSmileLeft',
    },
  },
  {
    id: 'sniper-cracked',
    name: 'Cracked Sniper Mask',
    shortName: 'Sniper Cracked',
    collection: 'high-rise-invasion',
    badge: 'CRACKED',
    description:
      'Battle-damaged white resin smile mask with right-eye fracture & clean strapless silhouette.',
    offset: [0, 0.01, 0.04],
    scale: [0.99, 0.99, 1.0],
    eyeCutouts: false,
    material: {
      baseColor: '#f2f0ea',
      roughness: 0.3,
      metalness: 0.03,
      clearcoat: 0.72,
      clearcoatRoughness: 0.2,
    },
    aura: {
      style: 'crack-pulse',
      color: '#ff4757',
      accentColor: '#ffd166',
      triggerBlendshape: 'browDownLeft',
    },
  },
  {
    id: 'vermilion-wargod',
    name: 'Mask of the Warrior God',
    shortName: 'Warrior God',
    collection: 'vermilion-mask',
    badge: 'HORNED',
    description: 'Sculpted ancient war deity mask with twin 3D forehead horns and blazing combat aura.',
    offset: [0, 0.02, 0.05],
    scale: [1.1, 1.1, 1.08],
    eyeCutouts: true,
    material: {
      baseColor: '#d6c7b2',
      roughness: 0.38,
      metalness: 0.1,
      clearcoat: 0.55,
      clearcoatRoughness: 0.28,
      emissive: '#2c0805',
      emissiveIntensity: 0.3,
    },
    aura: {
      style: 'crimson-flame',
      color: '#ff2e2e',
      accentColor: '#ffbe0b',
      triggerBlendshape: 'jawOpen',
    },
  },
  {
    id: 'vermilion-cat',
    name: 'Mask of Cat',
    shortName: 'Cat Mask',
    collection: 'vermilion-mask',
    badge: 'AGILE',
    description: 'White & vermilion theatrical feline mask with sculpted 3D ears and night-vision eye gleam.',
    offset: [0, 0.03, 0.04],
    scale: [1.06, 1.06, 1.05],
    eyeCutouts: true,
    material: {
      baseColor: '#f8f4ec',
      roughness: 0.26,
      metalness: 0.04,
      clearcoat: 0.85,
      clearcoatRoughness: 0.16,
    },
    aura: {
      style: 'cat-gleam',
      color: '#ff523b',
      accentColor: '#52ffb8',
      triggerBlendshape: 'eyeWideLeft',
    },
  },
  {
    id: 'vermilion-smoke',
    name: 'Mask of Smoke',
    shortName: 'Smoke Mask',
    collection: 'vermilion-mask',
    badge: 'SMOKE',
    description: 'Charcoal-obsidian carved mask with silver cloud filigree and drifting ambient smoke.',
    offset: [0, 0.02, 0.04],
    scale: [1.07, 1.07, 1.05],
    eyeCutouts: true,
    material: {
      baseColor: '#2a2f3a',
      roughness: 0.48,
      metalness: 0.16,
      clearcoat: 0.4,
      clearcoatRoughness: 0.35,
      emissive: '#141821',
      emissiveIntensity: 0.25,
    },
    aura: {
      style: 'smoke',
      color: '#b4c2d8',
      accentColor: '#ff5c4d',
      triggerBlendshape: 'jawOpen',
    },
  },
  {
    id: 'anon-fawkes',
    name: 'The Anonymous Mask',
    shortName: 'Anonymous',
    collection: 'anonymous',
    badge: 'ANON',
    description:
      'Classic porcelain Guy Fawkes mask — high-arched brows, thin moustache, goatee & faint cheek blush.',
    offset: [0, 0.01, 0.04],
    scale: [0.99, 0.99, 1.0],
    eyeCutouts: true,
    material: {
      baseColor: '#f6f3ec',
      roughness: 0.3,
      metalness: 0.02,
      clearcoat: 0.6,
      clearcoatRoughness: 0.22,
    },
    aura: {
      style: 'smoke',
      color: '#c9d2e0',
      accentColor: '#14b8a6',
      triggerBlendshape: 'jawOpen',
    },
  },
  {
    id: 'anon-glitch',
    name: 'Cipher Mask',
    shortName: 'Cipher',
    collection: 'anonymous',
    badge: 'CIPHER',
    description:
      'Obsidian terminal mask with cascading ASCII glyph streams etched into the shell & teal eye rims.',
    offset: [0, 0.01, 0.04],
    scale: [0.99, 0.99, 1.0],
    eyeCutouts: true,
    material: {
      baseColor: '#14181f',
      roughness: 0.5,
      metalness: 0.2,
      clearcoat: 0.35,
      clearcoatRoughness: 0.3,
      emissive: '#0a1f1c',
      emissiveIntensity: 0.35,
    },
    aura: {
      style: 'crack-pulse',
      color: '#14b8a6',
      accentColor: '#5eead4',
      triggerBlendshape: 'eyeWideLeft',
    },
  },
  {
    id: 'mech-sentinel',
    name: 'Sentinel Helm',
    shortName: 'Sentinel Helm',
    collection: 'mech',
    badge: 'MK-I',
    description:
      'White-teal cranium armor — brushed alloy face plate with open eyes, temple pods, jaw guards & cyan seam glow.',
    offset: [0, 0.01, 0.04],
    scale: [1.04, 1.05, 1.04],
    eyeCutouts: true,
    material: {
      baseColor: '#dfe8ee',
      roughness: 0.34,
      metalness: 0.82,
      clearcoat: 0.55,
      clearcoatRoughness: 0.2,
      emissive: '#062a30',
      emissiveIntensity: 0.3,
    },
    aura: {
      style: 'crack-pulse',
      color: '#22d3ee',
      accentColor: '#a5f3fc',
      triggerBlendshape: 'eyeWideLeft',
    },
  },
  {
    id: 'mech-vanguard',
    name: 'Vanguard Helm',
    shortName: 'Vanguard Helm',
    collection: 'mech',
    badge: 'MK-II',
    description:
      'Dark gunmetal siege chassis — heavy sloped plating, amber core seams and armored temple housings.',
    offset: [0, 0.01, 0.04],
    scale: [1.07, 1.08, 1.06],
    eyeCutouts: true,
    material: {
      baseColor: '#3a4250',
      roughness: 0.42,
      metalness: 0.92,
      clearcoat: 0.3,
      clearcoatRoughness: 0.34,
      emissive: '#30170a',
      emissiveIntensity: 0.35,
    },
    aura: {
      style: 'crack-pulse',
      color: '#fb923c',
      accentColor: '#fde68a',
      triggerBlendshape: 'jawOpen',
    },
  },
] as const

export const FAN_CREDITS: readonly FanCredit[] = [
  {
    title: 'The Vermilion Mask (朱の仮面)',
    origin: 'Official Anime / Mask Encyclopedia',
    role: 'Mask of Courage (mask_08), Vermilion (mask_01), Warrior God, Cat & Smoke inspirations',
    url: 'https://the-vermilion-mask.com/en/mask/mask_08/',
    note: 'Fan-made tribute — all original characters, mask designs & trademarks belong to their respective creators and production committee.',
  },
  {
    title: 'High-Rise Invasion (天空侵犯)',
    origin: 'Tsuina Miura & Takahiro Oba',
    role: 'Sniper / White Smile Resin Mask inspiration',
    url: 'https://www.amazon.com/dp/B0D2X9PQGL',
    note: 'Fan-made tribute — inspired by the iconic smiling resin mask prop from High-Rise Invasion.',
  },
  {
    title: 'Guy Fawkes / V for Vendetta',
    origin: 'David Lloyd & Alan Moore (DC / Warner Bros.)',
    role: 'Anonymous & Cipher mask inspiration',
    url: 'https://en.wikipedia.org/wiki/Guy_Fawkes_mask',
    note: 'Fan-made tribute — the Guy Fawkes mask design belongs to its respective creators and rights holders.',
  },
  {
    title: 'MediaPipe Face Landmarker & Three.js',
    origin: 'Google AI Edge & Three.js Contributors',
    role: '478-landmark 3D face pose, 52 blendshapes & in-browser WebGL rendering',
    url: 'https://ai.google.dev/edge/mediapipe/solutions/vision/face_landmarker',
    note: '100% client-side processing — your camera video never leaves this device.',
  },
] as const

const CUSTOM_GLB_PRESET: MaskAttributePreset = {
  id: 'custom-glb',
  name: 'Custom 3D Mask',
  shortName: 'Custom .glb',
  collection: 'custom',
  badge: 'GLB',
  description: 'User-uploaded local .glb/.gltf 3D mask mesh auto-fitted to face landmarks.',
  offset: [0, 0.02, 0.04],
  scale: [1, 1, 1],
  eyeCutouts: false,
  material: {
    baseColor: '#ffffff',
    roughness: 0.35,
    metalness: 0.05,
    clearcoat: 0.3,
    clearcoatRoughness: 0.3,
  },
  aura: {
    style: 'crack-pulse',
    color: '#40e0d0',
    accentColor: '#ffffff',
    triggerBlendshape: 'jawOpen',
  },
}

export function getMaskPreset(id: MaskId): MaskAttributePreset {
  if (id === 'custom-glb') return CUSTOM_GLB_PRESET
  return MASK_CATALOG.find((m) => m.id === id) ?? MASK_CATALOG[0]
}
