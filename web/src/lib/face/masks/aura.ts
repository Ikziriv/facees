import type { Category, NormalizedLandmark } from '@mediapipe/tasks-vision'
import { FACE_OVAL_LOOP } from '../mask'
import type { MaskAttributePreset } from './catalog'

export interface AuraOptions {
  preset: MaskAttributePreset
  /** Blendshapes per detected face (from FaceLandmarkerResult.faceBlendshapes). */
  blendshapes?: { categories: Category[] }[]
  /** Aura visual intensity (0..1). */
  intensity: number
  /** Selfie mirror flag. */
  mirror: boolean
  /** Before/After split x in [0..1]; <= 0 disables split clipping. */
  split: number
  /** Respect user prefers-reduced-motion. */
  reducedMotion: boolean
}

interface Particle {
  x: number
  y: number
  vx: number
  vy: number
  life: number
  maxLife: number
  size: number
  kind: 'flame' | 'smoke' | 'gleam'
}

/**
 * 60 FPS anime mask-attribute aura & blendshape-reactive VFX overlay:
 * - Vermilion / Warrior God: rising crimson-gold flame embers + awakening rim glow on jawOpen
 * - Smoke Mask: drifting translucent ash smoke wisps + ember eye glint
 * - Cat Mask: sleek night-vision eye gleam sparkles on eyeWide
 * - Sniper Smile / Cracked: eerie crimson pulse halo when smiling or furrowing brow
 */
export class MaskAuraOverlay {
  private particles: Particle[] = []
  private lastTime = 0
  private equipPulse = 0

  triggerEquip(): void {
    this.particles = []
    this.equipPulse = 1
  }

  reset(): void {
    this.particles = []
    this.lastTime = 0
    this.equipPulse = 0
  }

  draw(
    ctx: CanvasRenderingContext2D,
    faces: NormalizedLandmark[][],
    w: number,
    h: number,
    now: number,
    opts: AuraOptions,
  ): void {
    const { preset, intensity, mirror, split, reducedMotion } = opts
    if (preset.id === 'none' || preset.aura.style === 'none' || intensity <= 0.01) return
    if (faces.length === 0) return

    const dt = this.lastTime > 0 ? Math.min(0.05, (now - this.lastTime) / 1000) : 1 / 60
    this.lastTime = now
    this.equipPulse = Math.max(0, this.equipPulse - dt * 2.1)

    ctx.save()
    if (split > 0.001) {
      ctx.beginPath()
      ctx.rect(split * w, 0, w - split * w, h)
      ctx.clip()
    }

    const t = now / 1000
    const style = preset.aura.style

    for (let f = 0; f < faces.length; f++) {
      const lm = faces[f]
      const categories = opts.blendshapes?.[f]?.categories
      const triggerScore = this.getBlendshape(categories, preset.aura.triggerBlendshape)
      const energy = Math.min(1.4, intensity * (0.65 + triggerScore * 0.9 + this.equipPulse * 0.7))

      let minX = w
      let minY = h
      let maxX = 0
      let maxY = 0
      const oval: { x: number; y: number }[] = []

      for (const idx of FACE_OVAL_LOOP) {
        const p = lm[idx]
        const x = (mirror ? 1 - p.x : p.x) * w
        const y = p.y * h
        if (x < minX) minX = x
        if (x > maxX) maxX = x
        if (y < minY) minY = y
        if (y > maxY) maxY = y
        oval.push({ x, y })
      }

      const cx = (minX + maxX) / 2
      const cy = (minY + maxY) / 2
      const boxW = maxX - minX
      const boxH = maxY - minY
      if (boxW < 18 || boxH < 18) continue

      // 1) Mask-equip lock-in ring flash
      if (this.equipPulse > 0.02 && !reducedMotion) {
        const r = Math.max(boxW, boxH) * (0.58 + (1 - this.equipPulse) * 0.42)
        ctx.save()
        ctx.strokeStyle = preset.aura.color
        ctx.globalAlpha = this.equipPulse * 0.75
        ctx.lineWidth = 3 * this.equipPulse
        ctx.beginPath()
        ctx.arc(cx, cy, r, 0, Math.PI * 2)
        ctx.stroke()
        ctx.restore()
      }

      // 2) Rim aura contour around the mask silhouette
      ctx.save()
      ctx.beginPath()
      for (let i = 0; i < oval.length; i++) {
        if (i === 0) ctx.moveTo(oval[i].x, oval[i].y)
        else ctx.lineTo(oval[i].x, oval[i].y)
      }
      ctx.closePath()

      const pulse = reducedMotion ? 0.5 : 0.5 + 0.5 * Math.sin(t * 4.2 + f)
      ctx.strokeStyle = preset.aura.color
      ctx.globalAlpha = Math.min(0.55, (0.14 + pulse * 0.14 + triggerScore * 0.25) * intensity)
      ctx.lineWidth = 10 + pulse * 6 + triggerScore * 8
      ctx.lineJoin = 'round'
      ctx.stroke()

      ctx.strokeStyle = preset.aura.accentColor
      ctx.globalAlpha = Math.min(0.65, (0.16 + triggerScore * 0.35) * intensity)
      ctx.lineWidth = 2
      ctx.stroke()
      ctx.restore()

      // 3) Cat mask night-vision eye gleam stars
      if (style === 'cat-gleam') {
        const lEye = lm[468] ?? lm[386]
        const rEye = lm[473] ?? lm[159]
        for (const eye of [lEye, rEye]) {
          const ex = (mirror ? 1 - eye.x : eye.x) * w
          const ey = eye.y * h
          const gleamR = (6 + triggerScore * 14 + pulse * 4) * intensity
          ctx.save()
          ctx.translate(ex, ey)
          ctx.strokeStyle = preset.aura.accentColor
          ctx.globalAlpha = Math.min(0.85, (0.35 + triggerScore * 0.5) * intensity)
          ctx.lineWidth = 1.6
          ctx.beginPath()
          ctx.moveTo(-gleamR, 0)
          ctx.lineTo(gleamR, 0)
          ctx.moveTo(0, -gleamR * 0.7)
          ctx.lineTo(0, gleamR * 0.7)
          ctx.stroke()
          ctx.restore()
        }
      }

      // 4) Spawn lightweight bounded anime particles (only when motion allowed)
      if (!reducedMotion && this.particles.length < 48 && f === 0) {
        const spawnCount = style === 'crimson-flame' ? 2 : style === 'smoke' ? 1 : 0
        for (let s = 0; s < spawnCount; s++) {
          if (Math.random() > energy * 0.65) continue
          const pt = oval[Math.floor(Math.random() * oval.length)]
          if (style === 'crimson-flame') {
            this.particles.push({
              x: pt.x + (Math.random() - 0.5) * 16,
              y: pt.y,
              vx: (Math.random() - 0.5) * 26,
              vy: -(45 + Math.random() * 70) * (0.7 + triggerScore),
              life: 0,
              maxLife: 0.55 + Math.random() * 0.45,
              size: 2.5 + Math.random() * 4.5,
              kind: 'flame',
            })
          } else if (style === 'smoke') {
            this.particles.push({
              x: cx + (Math.random() - 0.5) * boxW * 0.85,
              y: maxY - Math.random() * boxH * 0.35,
              vx: (Math.random() - 0.5) * 24,
              vy: -(24 + Math.random() * 34),
              life: 0,
              maxLife: 1.0 + Math.random() * 0.7,
              size: 14 + Math.random() * 18,
              kind: 'smoke',
            })
          }
        }
      }
    }

    // Update & render particles
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i]
      p.life += dt
      if (p.life >= p.maxLife) {
        this.particles.splice(i, 1)
        continue
      }
      p.x += p.vx * dt
      p.y += p.vy * dt
      const progress = p.life / p.maxLife
      const fade = Math.sin(progress * Math.PI)

      ctx.save()
      if (p.kind === 'flame') {
        ctx.fillStyle = progress < 0.45 ? preset.aura.accentColor : preset.aura.color
        ctx.globalAlpha = fade * 0.72 * intensity
        ctx.beginPath()
        ctx.arc(p.x, p.y, p.size * (1 - progress * 0.45), 0, Math.PI * 2)
        ctx.fill()
      } else if (p.kind === 'smoke') {
        const radius = p.size * (0.7 + progress * 1.1)
        const g = ctx.createRadialGradient(p.x, p.y, 1, p.x, p.y, radius)
        g.addColorStop(0, `rgba(186, 198, 218, ${(fade * 0.24 * intensity).toFixed(3)})`)
        g.addColorStop(1, 'rgba(186, 198, 218, 0)')
        ctx.fillStyle = g
        ctx.beginPath()
        ctx.arc(p.x, p.y, radius, 0, Math.PI * 2)
        ctx.fill()
      }
      ctx.restore()
    }

    ctx.restore()
  }

  private getBlendshape(categories: Category[] | undefined, name: string | undefined): number {
    if (!categories || !name) return 0
    for (const c of categories) {
      if (c.categoryName === name) return c.score
    }
    return 0
  }
}

/**
 * Soft contact shadow cast by the raised mask rim onto the surrounding skin.
 * Stroked just outside the face-oval silhouette so the blur lands mostly on skin,
 * seating the mask onto the face instead of letting it float in front of it.
 */
export function drawMaskContactShadow(
  ctx: CanvasRenderingContext2D,
  faces: NormalizedLandmark[][],
  w: number,
  h: number,
  mirror: boolean,
  split: number,
): void {
  if (faces.length === 0) return
  ctx.save()
  if (split > 0.001) {
    ctx.beginPath()
    ctx.rect(split * w, 0, w - split * w, h)
    ctx.clip()
  }

  for (const lm of faces) {
    let cx = 0
    let cy = 0
    let minY = Infinity
    let maxY = 0
    const n = FACE_OVAL_LOOP.length

    for (const idx of FACE_OVAL_LOOP) {
      const p = lm[idx]
      cx += (mirror ? 1 - p.x : p.x) * w
      cy += p.y * h
      if (p.y * h < minY) minY = p.y * h
      if (p.y * h > maxY) maxY = p.y * h
    }
    cx /= n
    cy /= n
    const boxH = maxY - minY
    if (boxH < 24) continue

    const grow = 1.055
    ctx.filter = `blur(${Math.max(4, boxH * 0.035).toFixed(1)}px)`
    ctx.strokeStyle = 'rgba(9, 9, 11, 0.32)'
    ctx.lineWidth = Math.max(2, boxH * 0.04)
    ctx.lineJoin = 'round'
    ctx.beginPath()
    for (let i = 0; i < n; i++) {
      const p = lm[FACE_OVAL_LOOP[i]]
      const px = (mirror ? 1 - p.x : p.x) * w
      const py = p.y * h
      const sx = cx + (px - cx) * grow
      const sy = cy + (py - cy) * grow
      if (i === 0) ctx.moveTo(sx, sy)
      else ctx.lineTo(sx, sy)
    }
    ctx.closePath()
    ctx.stroke()
    ctx.filter = 'none'
  }

  ctx.restore()
}
