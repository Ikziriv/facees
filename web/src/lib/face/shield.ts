import type { NormalizedLandmark } from '@mediapipe/tasks-vision'
import { FACE_OVAL_LOOP, type SkinMetrics } from './mask'

export interface ShieldOptions {
  /** Shield visual prominence (0..1). */
  strength: number
  /** Whether selfie mirroring is active. */
  mirror: boolean
  /** Before/After split x in [0..1]; <= 0 hides divider. */
  split: number
  /** Face-shape label for the metric chip row (e.g. 'Oval'); null/undefined hides it. */
  shape?: string | null
  /** Draw the metric chip row under the face box (false in thumbnail mode). */
  detail?: boolean
  /** Respect user prefers-reduced-motion setting. */
  reducedMotion: boolean
}

interface SmoothedFace {
  oval: { x: number; y: number }[]
  minX: number
  minY: number
  maxX: number
  maxY: number
  lockAlpha: number
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t
}

/**
 * Smoothly blends between Ikziriv semantic warning amber (#eab308) and
 * brand teal (#14b8a6) based on the live protection score (0..100).
 */
function shieldHueColor(protection: number, alpha: number): string {
  const t = Math.max(0, Math.min(1, (protection - 35) / 55))
  const r = Math.round(lerp(234, 20, t))
  const g = Math.round(lerp(179, 184, t))
  const b = Math.round(lerp(8, 166, t))
  return `rgba(${r}, ${g}, ${b}, ${alpha})`
}

/**
 * 60 FPS animated skin-protection frame overlay:
 * - Exponentially smooths face oval vertices & bounds to eliminate landmark jitter
 * - Draws a breathing skin-protection barrier contour & passing scan shimmer
 * - Draws sleek frame brackets, a shield % pill above the face & metric chips below
 */
export class ShieldOverlay {
  private tracked: SmoothedFace[] = []
  private lastTime = 0
  private pulseBoost = 0

  /** Triggers an immediate barrier sweep animation (e.g. on boost or lock-in). */
  triggerPulse(): void {
    this.pulseBoost = 1
  }

  reset(): void {
    this.tracked = []
    this.lastTime = 0
    this.pulseBoost = 0
  }

  draw(
    ctx: CanvasRenderingContext2D,
    faces: NormalizedLandmark[][],
    metrics: SkinMetrics,
    w: number,
    h: number,
    now: number,
    opts: ShieldOptions,
  ): void {
    const dt = this.lastTime > 0 ? Math.min(0.05, (now - this.lastTime) / 1000) : 1 / 60
    this.lastTime = now
    this.pulseBoost = Math.max(0, this.pulseBoost - dt * 1.4)

    const alpha = 1 - Math.exp(-dt * 15)
    this.syncTracked(faces, w, h, opts.mirror, alpha)

    if (opts.strength > 0.01) {
      for (let i = 0; i < this.tracked.length; i++) {
        this.drawFaceShield(ctx, this.tracked[i], metrics, now / 1000, opts, i === 0)
      }
    }

    if (opts.split > 0.001) {
      this.drawSplitDivider(ctx, w, h, opts.split)
    }
  }

  private syncTracked(
    faces: NormalizedLandmark[][],
    w: number,
    h: number,
    mirror: boolean,
    alpha: number,
  ): void {
    if (faces.length !== this.tracked.length) {
      if (faces.length > this.tracked.length) this.triggerPulse()
      this.tracked = faces.map((lm) => this.makeFace(lm, w, h, mirror))
      return
    }

    for (let f = 0; f < faces.length; f++) {
      const target = this.makeFace(faces[f], w, h, mirror)
      const cur = this.tracked[f]
      for (let i = 0; i < cur.oval.length; i++) {
        cur.oval[i].x = lerp(cur.oval[i].x, target.oval[i].x, alpha)
        cur.oval[i].y = lerp(cur.oval[i].y, target.oval[i].y, alpha)
      }
      cur.minX = lerp(cur.minX, target.minX, alpha)
      cur.minY = lerp(cur.minY, target.minY, alpha)
      cur.maxX = lerp(cur.maxX, target.maxX, alpha)
      cur.maxY = lerp(cur.maxY, target.maxY, alpha)
      cur.lockAlpha = Math.min(1, cur.lockAlpha + alpha * 0.8)
    }
  }

  private makeFace(
    lm: NormalizedLandmark[],
    w: number,
    h: number,
    mirror: boolean,
  ): SmoothedFace {
    let minX = w
    let minY = h
    let maxX = 0
    let maxY = 0
    const oval = FACE_OVAL_LOOP.map((idx) => {
      const p = lm[idx]
      const x = (mirror ? 1 - p.x : p.x) * w
      const y = p.y * h
      if (x < minX) minX = x
      if (x > maxX) maxX = x
      if (y < minY) minY = y
      if (y > maxY) maxY = y
      return { x, y }
    })
    return { oval, minX, minY, maxX, maxY, lockAlpha: 0.25 }
  }

  private drawFaceShield(
    ctx: CanvasRenderingContext2D,
    face: SmoothedFace,
    metrics: SkinMetrics,
    t: number,
    opts: ShieldOptions,
    primary: boolean,
  ): void {
    const s = opts.strength * face.lockAlpha
    const breath = opts.reducedMotion ? 0.5 : 0.5 + 0.5 * Math.sin(t * 2.4)
    const boxW = face.maxX - face.minX
    const boxH = face.maxY - face.minY
    if (boxW < 16 || boxH < 16) return

    ctx.save()

    // Build a dedicated Path2D so clip + sweep strokes never clobber the face oval path
    const ovalPath = new Path2D()
    for (let i = 0; i < face.oval.length; i++) {
      const p = face.oval[i]
      if (i === 0) ovalPath.moveTo(p.x, p.y)
      else ovalPath.lineTo(p.x, p.y)
    }
    ovalPath.closePath()

    // In Before/After split mode, restrict the barrier aura & sweep to the "After" side
    ctx.save()
    if (opts.split > 0.001) {
      const sx = opts.split * ctx.canvas.width
      ctx.beginPath()
      ctx.rect(sx, 0, ctx.canvas.width - sx, ctx.canvas.height)
      ctx.clip()
    }

    // 1) Clipped barrier scan shimmer across the face oval
    if (!opts.reducedMotion) {
      ctx.save()
      ctx.clip(ovalPath)

      // Smooth vertical protective scan wave every ~3.4s (boosted when pulseBoost > 0)
      const cycle = (t / 3.4) % 1
      const sweepY = face.minY - boxH * 0.25 + cycle * boxH * 1.5
      const bandH = boxH * 0.34
      const waveAlpha = (0.18 + this.pulseBoost * 0.18) * s

      const grad = ctx.createLinearGradient(0, sweepY - bandH, 0, sweepY + bandH)
      grad.addColorStop(0, shieldHueColor(metrics.protection, 0))
      grad.addColorStop(0.5, shieldHueColor(metrics.protection, waveAlpha))
      grad.addColorStop(1, shieldHueColor(metrics.protection, 0))
      ctx.fillStyle = grad
      ctx.fillRect(face.minX, sweepY - bandH, boxW, bandH * 2)

      // Delicate leading highlight filament inside the passing sweep
      ctx.strokeStyle = shieldHueColor(metrics.protection, (0.42 + this.pulseBoost * 0.25) * s)
      ctx.lineWidth = 1.5
      ctx.beginPath()
      ctx.moveTo(face.minX, sweepY)
      ctx.lineTo(face.maxX, sweepY)
      ctx.stroke()

      ctx.restore()
    }

    // 2) Dual-layer breathing protective aura along the face oval
    ctx.lineJoin = 'round'
    ctx.lineCap = 'round'
    ctx.strokeStyle = shieldHueColor(metrics.protection, (0.18 + 0.12 * breath) * s)
    ctx.lineWidth = 9 + breath * 3
    ctx.stroke(ovalPath)

    ctx.strokeStyle = shieldHueColor(metrics.protection, (0.62 + 0.28 * breath) * s)
    ctx.lineWidth = 1.75
    ctx.stroke(ovalPath)

    ctx.restore()

    // 3) Sleek corner detection frame brackets around the face
    const pad = Math.max(10, boxW * 0.08)
    const x0 = face.minX - pad
    const y0 = face.minY - pad
    const x1 = face.maxX + pad
    const y1 = face.maxY + pad
    const corner = Math.min(26, boxW * 0.16)

    ctx.strokeStyle = shieldHueColor(metrics.protection, 0.85 * s)
    ctx.lineWidth = 2
    ctx.beginPath()
    // top-left
    ctx.moveTo(x0, y0 + corner)
    ctx.lineTo(x0, y0)
    ctx.lineTo(x0 + corner, y0)
    // top-right
    ctx.moveTo(x1 - corner, y0)
    ctx.lineTo(x1, y0)
    ctx.lineTo(x1, y0 + corner)
    // bottom-left
    ctx.moveTo(x0, y1 - corner)
    ctx.lineTo(x0, y1)
    ctx.lineTo(x0 + corner, y1)
    // bottom-right
    ctx.moveTo(x1 - corner, y1)
    ctx.lineTo(x1, y1)
    ctx.lineTo(x1, y1 - corner)
    ctx.stroke()

    // 4) Telemetry pills on the primary face — shield pill above the box,
    //    metric chips below it. Fades in with the contour via lockAlpha.
    if (primary) {
      ctx.save()
      ctx.globalAlpha = s
      this.drawShieldPill(ctx, metrics, (x0 + x1) / 2, y0)
      if (opts.detail !== false) this.drawMetricChips(ctx, metrics, opts, (x0 + x1) / 2, y1)
      ctx.restore()
    }

    ctx.restore()
  }

  /** Dark-glass pill with a mini progress ring — reads at any zoom level. */
  private drawShieldPill(
    ctx: CanvasRenderingContext2D,
    metrics: SkinMetrics,
    cx: number,
    boxTop: number,
  ): void {
    const label = `Shield ${metrics.protection}% · ${metrics.status}`
    ctx.font = '600 12px "Inter", system-ui, sans-serif'
    const textW = ctx.measureText(label).width
    const pillH = 26
    const pillW = textW + 36
    const px = Math.max(8, Math.min(ctx.canvas.width - pillW - 8, cx - pillW / 2))
    const py = Math.max(8, boxTop - pillH - 10)

    ctx.fillStyle = 'rgba(9, 9, 11, 0.82)'
    ctx.strokeStyle = shieldHueColor(metrics.protection, 0.55)
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.roundRect(px, py, pillW, pillH, pillH / 2)
    ctx.fill()
    ctx.stroke()

    const ringX = px + 14
    const ringY = py + pillH / 2
    const ringR = 6.5
    ctx.beginPath()
    ctx.arc(ringX, ringY, ringR, 0, Math.PI * 2)
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)'
    ctx.lineWidth = 2
    ctx.stroke()
    ctx.beginPath()
    ctx.arc(
      ringX,
      ringY,
      ringR,
      -Math.PI / 2,
      -Math.PI / 2 + (Math.PI * 2 * metrics.protection) / 100,
    )
    ctx.strokeStyle = shieldHueColor(metrics.protection, 1)
    ctx.lineWidth = 2.2
    ctx.stroke()

    ctx.fillStyle = '#f4f4f5'
    ctx.textBaseline = 'middle'
    ctx.fillText(label, px + 26, ringY + 0.5)
  }

  /** Compact metric chips under the face box: Light / Tone / face Shape. */
  private drawMetricChips(
    ctx: CanvasRenderingContext2D,
    metrics: SkinMetrics,
    opts: ShieldOptions,
    cx: number,
    boxBottom: number,
  ): void {
    const chips: { label: string; accent: string }[] = [
      {
        label: `LIGHT ${Math.round((1 - metrics.exposure) * 100)}`,
        accent: shieldHueColor(80 - metrics.exposure * 40, 1),
      },
      {
        label: `TONE ${Math.round(metrics.evenness * 100)}`,
        accent: shieldHueColor(45 + metrics.evenness * 45, 1),
      },
    ]
    if (opts.shape) chips.push({ label: opts.shape.toUpperCase(), accent: 'rgba(255,255,255,0.7)' })

    ctx.font = '600 10px "Inter", system-ui, sans-serif'
    const gap = 6
    const chipH = 20
    const widths = chips.map((c) => ctx.measureText(c.label).width + 26)
    const total = widths.reduce((a, b) => a + b, 0) + gap * (chips.length - 1)
    let x = Math.max(8, Math.min(ctx.canvas.width - total - 8, cx - total / 2))
    const y = Math.min(ctx.canvas.height - chipH - 8, boxBottom + 10)

    ctx.textBaseline = 'middle'
    for (let i = 0; i < chips.length; i++) {
      const w = widths[i]
      ctx.fillStyle = 'rgba(9, 9, 11, 0.78)'
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)'
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.roundRect(x, y, w, chipH, chipH / 2)
      ctx.fill()
      ctx.stroke()
      ctx.fillStyle = chips[i].accent
      ctx.beginPath()
      ctx.arc(x + 10, y + chipH / 2, 2.6, 0, Math.PI * 2)
      ctx.fill()
      ctx.fillStyle = '#e4e4e7'
      ctx.fillText(chips[i].label, x + 18, y + chipH / 2 + 0.5)
      x += w + gap
    }
  }

  private drawSplitDivider(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    split: number,
  ): void {
    const x = split * w
    ctx.save()

    ctx.strokeStyle = 'rgba(244, 244, 245, 0.9)'
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.moveTo(x, 0)
    ctx.lineTo(x, h)
    ctx.stroke()

    // Center drag handle
    const cy = h / 2
    ctx.fillStyle = '#09090b'
    ctx.strokeStyle = '#14b8a6'
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.arc(x, cy, 14, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()

    ctx.fillStyle = '#f4f4f5'
    ctx.font = '700 11px "Inter", system-ui, sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText('↔', x, cy + 0.5)

    // Raw / Fresh pills at bottom corners
    const pill = (text: string, px: number, align: CanvasTextAlign, accent: string) => {
      ctx.font = '600 11px "Inter", system-ui, sans-serif'
      const tw = ctx.measureText(text).width + 16
      const bx = align === 'left' ? px : px - tw
      const by = h - 34
      ctx.fillStyle = 'rgba(9, 9, 11, 0.82)'
      ctx.strokeStyle = accent
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.roundRect(bx, by, tw, 22, 11)
      ctx.fill()
      ctx.stroke()
      ctx.fillStyle = '#f4f4f5'
      ctx.textAlign = 'center'
      ctx.fillText(text, bx + tw / 2, by + 11.5)
    }

    pill('Original', 12, 'left', 'rgba(161, 161, 170, 0.55)')
    pill('Beauty + Shield', w - 12, 'right', 'rgba(20, 184, 166, 0.8)')

    ctx.restore()
  }
}
