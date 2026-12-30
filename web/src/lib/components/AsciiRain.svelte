<script lang="ts">
  import { theme } from '../stores/theme.svelte'

  let canvas: HTMLCanvasElement

  const GLYPHS = '01{}[]()<>/\\|=+-*#:;$%&@!?'.split('')
  const CELL = 18
  const FONT = '13px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'
  const FRAME_MS = 1000 / 14
  const TRAIL_MAX = 22

  interface Stream {
    x: number
    y: number
    speed: number
    trail: number
    chars: string[]
  }

  const rand = (a: number, b: number) => a + Math.random() * (b - a)
  const pick = () => GLYPHS[(Math.random() * GLYPHS.length) | 0]

  $effect(() => {
    // Reading theme.resolved re-runs this effect on theme toggle → instant repaint
    const dark = theme.resolved === 'dark'
    const ctx2d = canvas.getContext('2d')
    if (!ctx2d) return
    const ctx = ctx2d

    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5)
    const base = dark ? 'rgba(161, 161, 170,' : 'rgba(113, 113, 122,'
    const head = dark ? 'rgba(45, 212, 191,' : 'rgba(13, 148, 136,'

    let w = 0
    let h = 0
    let streams: Stream[] = []
    let raf = 0
    let last = 0

    function spawn(anywhere = false): Stream {
      const cols = Math.ceil(w / CELL) + 1
      return {
        x: ((Math.random() * cols) | 0) * CELL,
        y: anywhere ? Math.random() * h : -rand(CELL, h * 0.4),
        speed: rand(0.3, 0.95),
        trail: Math.floor(rand(7, TRAIL_MAX)),
        chars: Array.from({ length: TRAIL_MAX }, pick),
      }
    }

    function rebuild() {
      const cols = Math.ceil(w / CELL) + 1
      streams = Array.from({ length: Math.max(8, Math.floor(cols * 0.5)) }, () =>
        spawn(true),
      )
    }

    function resize() {
      w = canvas.clientWidth
      h = canvas.clientHeight
      canvas.width = Math.round(w * dpr)
      canvas.height = Math.round(h * dpr)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      rebuild()
      draw(true)
    }

    function draw(advance: boolean) {
      ctx.clearRect(0, 0, w, h)
      ctx.font = FONT
      ctx.textBaseline = 'middle'
      for (let s = 0; s < streams.length; s++) {
        const st = streams[s]
        if (advance) st.y += st.speed * CELL
        if (Math.random() < 0.1) st.chars[(Math.random() * st.chars.length) | 0] = pick()
        for (let i = 0; i < st.trail; i++) {
          const cy = st.y - i * CELL
          if (cy < -CELL || cy > h + CELL) continue
          const t = 1 - i / st.trail
          ctx.fillStyle =
            i === 0 ? `${head}${(0.16 + 0.3 * t).toFixed(3)})` : `${base}${(0.085 * t * t).toFixed(3)})`
          ctx.fillText(st.chars[i % st.chars.length], st.x, cy)
        }
        if (advance && st.y - st.trail * CELL > h) streams[s] = spawn()
      }
    }

    function loop(now: number) {
      if (now - last >= FRAME_MS) {
        last = now
        draw(true)
      }
      raf = requestAnimationFrame(loop)
    }

    function scatter() {
      // prefers-reduced-motion: one calm static field of glyphs, no animation
      ctx.clearRect(0, 0, w, h)
      ctx.font = FONT
      const cols = Math.ceil(w / CELL)
      const rows = Math.ceil(h / CELL)
      for (let x = 0; x < cols; x++) {
        for (let y = 0; y < rows; y++) {
          if (Math.random() < 0.06) {
            ctx.fillStyle = `${base}${rand(0.03, 0.09).toFixed(3)})`
            ctx.fillText(pick(), x * CELL, y * CELL)
          }
        }
      }
    }

    resize()
    window.addEventListener('resize', resize)
    if (!reduced) raf = requestAnimationFrame(loop)

    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('resize', resize)
    }
  })
</script>

<canvas bind:this={canvas} class="ascii-rain" aria-hidden="true"></canvas>

<style>
  .ascii-rain {
    position: fixed;
    inset: 0;
    z-index: 0;
    width: 100%;
    height: 100%;
    pointer-events: none;
    mask-image: linear-gradient(
      to bottom,
      transparent 0%,
      #000 10%,
      #000 78%,
      transparent 98%
    );
    -webkit-mask-image: linear-gradient(
      to bottom,
      transparent 0%,
      #000 10%,
      #000 78%,
      transparent 98%
    );
  }
</style>
