<script lang="ts">
  import { onDestroy } from 'svelte'
  import type {
    Category,
    FaceLandmarker,
    Matrix,
    NormalizedLandmark,
  } from '@mediapipe/tasks-vision'
  import Header from './lib/components/Header.svelte'
  import AsciiRain from './lib/components/AsciiRain.svelte'
  import { theme } from './lib/stores/theme.svelte'
  import { drawFaces, drawReportBoxes } from './lib/face/draw'
  import { BeautyRenderer } from './lib/face/beauty'
  import {
    SkinMask,
    faceWarpFrame,
    vlineShapeBoost,
    warpAnchors,
    type FaceLighting,
    type SkinMetrics,
  } from './lib/face/mask'
  import { buildAdvice, SKIN_GUIDE } from './lib/face/advice'
  import { getLutPixels, getLutAmount } from './lib/face/luts'
  import { ShieldOverlay } from './lib/face/shield'
  import { loadReport, parseReport, type Report } from './lib/face/report'
  import {
    ANIME_CATALOG,
    ANIME_SCENE_INDEX,
    ANIME_SCENES,
    ATTRIBUTE_GROUPS,
    ROBOT_CATALOG,
    SKIN_CATEGORIES,
    getAnimePreset,
    getCategoryMeta,
    getLookPreset,
    getLooksByCategory,
    getRobotPreset,
    type AnimeGrade,
    type AnimeId,
    type AnimeSceneId,
    type FaceCategory,
    type LookGrade,
    type LookId,
    type RobotGrade,
    type RobotId,
    type SkinCategory,
    type SliderSpec,
  } from './lib/face/attributes'
  import {
    FAN_CREDITS,
    getMaskPreset,
    MASK_CATALOG,
    type MaskId,
  } from './lib/face/masks/catalog'
  import type { MaskRenderer } from './lib/face/masks/renderer'
  import type { FaceShapeLabel } from './lib/face/masks/shape'
  import { MaskAuraOverlay, drawMaskContactShadow } from './lib/face/masks/aura'
  import { PersonSegmenter } from './lib/face/segmenter'

  type Status = 'idle' | 'loading' | 'running' | 'error'
  type SourceMode = 'camera' | 'sample'
  type StageView = 'inline' | 'thumbnail' | 'fullscreen'

  const MASK_FIT_KEY = 'mask-fit'
  const MASK_FIT_DEFAULT = { scale: 1.0, depth: 0.0, flat: 0.5, lift: 0.085, dome: 0.055 }

  function loadMaskFit(): typeof MASK_FIT_DEFAULT {
    try {
      const raw = localStorage.getItem(MASK_FIT_KEY) ?? localStorage.getItem('mask-shell-tune')
      if (!raw) return MASK_FIT_DEFAULT
      const p = JSON.parse(raw) as Record<string, unknown>
      const num = (v: unknown, d: number, lo: number, hi: number) =>
        typeof v === 'number' && v >= lo && v <= hi ? v : d
      return {
        scale: num(p.scale, MASK_FIT_DEFAULT.scale, 0.8, 1.3),
        depth: num(p.depth, MASK_FIT_DEFAULT.depth, -0.12, 0.18),
        flat: num(p.flat, MASK_FIT_DEFAULT.flat, 0.1, 0.9),
        lift: num(p.lift, MASK_FIT_DEFAULT.lift, 0.02, 0.14),
        dome: num(p.dome, MASK_FIT_DEFAULT.dome, 0, 0.1),
      }
    } catch {
      return MASK_FIT_DEFAULT
    }
  }

  let stageEl: HTMLDivElement
  let video: HTMLVideoElement
  let glCanvas: HTMLCanvasElement
  let maskCanvas: HTMLCanvasElement
  let overlayCanvas: HTMLCanvasElement

  let status: Status = $state('idle')
  let sourceMode: SourceMode = $state('camera')
  let stageView: StageView = $state('inline')
  let dockExpanded = $state(false)
  let dockTimer: ReturnType<typeof setTimeout> | null = null
  let errorMessage = $state('')
  let faceCount = $state(0)
  let fps = $state(0)
  let expressions = $state<string[]>([])
  let aspect = $state(16 / 9)

  // Grouped Face Attributes — Skin Studio (Natural · Beauty · Handsome) + Mask Studio
  let activeCategory: FaceCategory = $state('natural')
  let activeSkinCategory: SkinCategory = $state('natural')
  let maskLayerOn = $state(false)
  let activeMaskId = $state<MaskId>('vermilion-courage')
  let autoMaskShape = $state(true)
  let detectedFaceShape: FaceShapeLabel | null = $state(null)
  const savedMaskFit = loadMaskFit()
  let maskScale = $state(savedMaskFit.scale)
  let maskDepth = $state(savedMaskFit.depth)
  let maskFlat = $state(savedMaskFit.flat)
  let maskLift = $state(savedMaskFit.lift)
  let maskDome = $state(savedMaskFit.dome)

  $effect(() => {
    try {
      localStorage.setItem(
        MASK_FIT_KEY,
        JSON.stringify({
          scale: maskScale,
          depth: maskDepth,
          flat: maskFlat,
          lift: maskLift,
          dome: maskDome,
        }),
      )
    } catch {
      // Storage unavailable (private mode) — tuning still works for the session
    }
  })

  // Focus mode — hide hero/native replay/credits, leave just the studio.
  // `focusMode` is the manual toggle (persisted); `sessionFocus` is
  // auto-entered while a camera/sample session runs and released by stop().
  const FOCUS_MODE_KEY = 'facees-focus-mode'
  let focusMode = $state(false)
  let sessionFocus = $state(false)
  let focus = $derived(focusMode || sessionFocus)
  try {
    focusMode = localStorage.getItem(FOCUS_MODE_KEY) === '1'
  } catch {
    // Storage unavailable — default to full page
  }

  $effect(() => {
    try {
      localStorage.setItem(FOCUS_MODE_KEY, focusMode ? '1' : '0')
    } catch {
      // Storage unavailable — mode still works for the session
    }
  })

  // Hero ⇄ studio swap morphs via the View Transitions API; mutates instantly
  // where unsupported or when reduced motion is requested
  function withViewTransition(mutate: () => void) {
    const doc = document as Document & {
      startViewTransition?: (callback: () => void) => void
    }
    if (reducedMotionQuery?.matches || typeof doc.startViewTransition !== 'function') {
      mutate()
    } else {
      doc.startViewTransition(mutate)
    }
  }

  function toggleFocusMode() {
    const next = !focus
    withViewTransition(() => {
      focusMode = next
      sessionFocus = false
    })
    if (next) window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  function setSessionFocus(on: boolean) {
    if (sessionFocus === on) return
    withViewTransition(() => (sessionFocus = on))
  }

  // Chrome yields to the frame after 4s without input while a focused session runs
  let focusIdle = $state(false)
  let focusIdleTimer: ReturnType<typeof setTimeout> | undefined
  $effect(() => {
    if (!(focus && status === 'running' && stageView === 'inline')) {
      focusIdle = false
      return
    }
    const wake = () => {
      focusIdle = false
      clearTimeout(focusIdleTimer)
      focusIdleTimer = setTimeout(() => (focusIdle = true), 4000)
    }
    wake()
    window.addEventListener('pointermove', wake)
    window.addEventListener('pointerdown', wake)
    window.addEventListener('keydown', wake)
    return () => {
      clearTimeout(focusIdleTimer)
      window.removeEventListener('pointermove', wake)
      window.removeEventListener('pointerdown', wake)
      window.removeEventListener('keydown', wake)
    }
  })

  let maskAura = $state(0)
  let customGlbName = $state('')
  let maskUploadError = $state('')

  let selectedLookByCategory: Record<SkinCategory, LookId> = $state({
    natural: 'natural-daylight',
    beauty: 'beauty-dewy',
    handsome: 'handsome-sculpted',
  })
  let lookGrade: LookGrade = $state({ ...getLookPreset('natural-daylight').grade })

  // Anime Studio — whole-frame cel-shade scene grade
  let activeAnimeId = $state<AnimeId>('anime-shonen')
  let animeGrade: AnimeGrade = $state({ ...getAnimePreset('anime-shonen').grade })
  let animeFaceClean = $state(true)
  let animeScene = $state<AnimeSceneId>('real')
  let animeOutline = $state(true)

  // Robot Studio — whole-frame mech regrade + landmark-fitted armor helm layer
  let activeRobotId = $state<RobotId>('robot-sentinel')
  let robotGrade: RobotGrade = $state({ ...getRobotPreset('robot-sentinel').grade })
  let activeMechId = $state<MaskId>('mech-sentinel')

  const personSegmenter = new PersonSegmenter()
  let segmenterReady = $state(false)
  let segmenterFailed = $state(false)
  let segmenterRequested = false

  let compare = $state(false)
  let splitPos = $state(0.5)
  let showMesh = $state(false)
  let lutEnabled = $state(true)
  let makeupKit = $state(true)
  let fineTuneOpen = $state(false)
  let insightIndex = $state(0)

  // ~5 Hz snapshots feeding the skin-advice engine (kept off the render hot path)
  let lightingNow: FaceLighting = $state({ r: 0.8, g: 0.78, b: 0.75, brightness: 0.5, dirX: 0 })
  let blendMap: Record<string, number> = $state({})
  let lastAdviceAt = 0

  let activeCategoryMeta = $derived(getCategoryMeta(activeCategory))
  let activeGroup = $derived(activeCategoryMeta.group)
  let activeLookId = $derived(selectedLookByCategory[activeSkinCategory])
  let activeLookPreset = $derived(getLookPreset(activeLookId))
  let activeAnimePreset = $derived(getAnimePreset(activeAnimeId))
  let activeRobotPreset = $derived(getRobotPreset(activeRobotId))
  let categoryLooks = $derived(getLooksByCategory(activeSkinCategory))
  let visibleMasks = $derived(
    MASK_CATALOG.filter((m) => m.id !== 'none' && m.collection !== 'mech'),
  )
  let mechMasks = $derived(MASK_CATALOG.filter((m) => m.collection === 'mech'))
  let activePreset = $derived(getMaskPreset(activeMaskId))
  let effectiveMaskId = $derived<MaskId>(maskLayerOn ? activeMaskId : 'none')

  let metrics: SkinMetrics = $state({
    protection: 0,
    exposure: 0,
    evenness: 0,
    status: 'Moderate',
  })

  let videoLandmarker: FaceLandmarker | null = null
  let imageLandmarker: FaceLandmarker | null = null
  let beauty: BeautyRenderer | null = null
  let maskRenderer: MaskRenderer | null = null
  const skinMask = new SkinMask()
  const shieldOverlay = new ShieldOverlay()
  const maskAuraOverlay = new MaskAuraOverlay()

  let liveAdvice = $derived(
    buildAdvice({
      metrics,
      lighting: lightingNow,
      grade: lookGrade,
      blend: blendMap,
      facePresent: faceCount > 0,
    }),
  )
  let insightIdx = $derived(liveAdvice.length ? insightIndex % liveAdvice.length : 0)
  let activeInsight = $derived(liveAdvice[insightIdx])

  function cycleInsight() {
    if (liveAdvice.length > 1) insightIndex = (insightIndex + 1) % liveAdvice.length
  }

  let stream: MediaStream | null = null
  let sampleImg: HTMLImageElement | null = null
  let latestFaces: NormalizedLandmark[][] = []
  let latestMatrices: Matrix[] = []
  let latestBlendshapes: { categories: Category[] }[] = []
  let rafId = 0
  let lastVideoTime = -1
  let frames = 0
  let fpsSince = 0

  const reducedMotionQuery =
    typeof window !== 'undefined' ? window.matchMedia('(prefers-reduced-motion: reduce)') : null

  $effect(() => {
    theme.apply()
  })

  $effect(() => {
    if (typeof document === 'undefined') return
    const prev = document.documentElement.style.overflow
    if (stageView === 'fullscreen') {
      document.documentElement.style.overflow = 'hidden'
    }
    return () => {
      document.documentElement.style.overflow = prev
    }
  })

  $effect(() => {
    if (typeof document === 'undefined') return
    const onFsChange = () => {
      if (document.fullscreenElement !== stageEl && stageView === 'fullscreen') {
        stageView = 'inline'
      }
    }
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
      if (e.metaKey || e.ctrlKey || e.altKey) return

      if (e.key === 'Escape' && stageView !== 'inline') {
        void setStageView('inline')
      } else if (e.key === 'Escape' && focus) {
        toggleFocusMode()
      } else if ((e.key === 'f' || e.key === 'F') && status === 'running') {
        e.preventDefault()
        void setStageView(stageView === 'fullscreen' ? 'inline' : 'fullscreen')
      } else if ((e.key === 't' || e.key === 'T') && status === 'running') {
        e.preventDefault()
        void setStageView(stageView === 'thumbnail' ? 'inline' : 'thumbnail')
      }
    }
    document.addEventListener('fullscreenchange', onFsChange)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('fullscreenchange', onFsChange)
      window.removeEventListener('keydown', onKeyDown)
    }
  })

  // Fullscreen control dock: any pointer/keyboard activity keeps it open;
  // 5s of inactivity collapses it back to the small floating pill
  function pokeDock() {
    if (stageView !== 'fullscreen' || !dockExpanded) return
    if (dockTimer) clearTimeout(dockTimer)
    dockTimer = setTimeout(() => {
      dockExpanded = false
      dockTimer = null
    }, 5000)
  }

  $effect(() => {
    const el = stageEl
    if (!el) return
    el.addEventListener('pointermove', pokeDock)
    el.addEventListener('pointerdown', pokeDock)
    el.addEventListener('focusin', pokeDock)
    return () => {
      el.removeEventListener('pointermove', pokeDock)
      el.removeEventListener('pointerdown', pokeDock)
      el.removeEventListener('focusin', pokeDock)
    }
  })

  async function setStageView(next: StageView) {
    if (next === stageView) return
    const wasFullscreen = stageView === 'fullscreen'
    stageView = next
    if (next !== 'fullscreen' && dockTimer) {
      clearTimeout(dockTimer)
      dockTimer = null
    }
    if (wasFullscreen && document.fullscreenElement === stageEl) {
      try {
        await document.exitFullscreen()
      } catch {
        // Already exited fullscreen
      }
    }
    if (next === 'fullscreen' && stageEl?.requestFullscreen) {
      try {
        await stageEl.requestFullscreen()
      } catch {
        // CSS viewport-fixed fullscreen fallback remains active
      }
      dockExpanded = true
      pokeDock()
    }
  }

  async function ensureRenderers() {
    beauty ??= new BeautyRenderer(glCanvas)
    if (!maskRenderer) {
      const { MaskRenderer: MaskRendererCtor } = await import('./lib/face/masks/renderer')
      maskRenderer = new MaskRendererCtor(maskCanvas)
    }
  }

  async function loadDetector(runningMode: 'VIDEO' | 'IMAGE'): Promise<FaceLandmarker> {
    const { createFaceLandmarker } = await import('./lib/face/detector')
    return createFaceLandmarker({ runningMode })
  }

  function resizeStage(w: number, h: number) {
    aspect = w / h
    glCanvas.width = w
    glCanvas.height = h
    maskCanvas.width = w
    maskCanvas.height = h
    overlayCanvas.width = w
    overlayCanvas.height = h
    maskRenderer?.resize(w, h)
  }

  function selectCategory(category: FaceCategory) {
    activeCategory = category
    maskUploadError = ''
    if (category === 'mask') {
      maskLayerOn = true
      if (activeMaskId === 'none' || getMaskPreset(activeMaskId).collection === 'mech')
        activeMaskId = 'vermilion-courage'
      maskAuraOverlay.triggerEquip()
    } else if (category === 'anime') {
      maskLayerOn = false
    } else if (category === 'robot') {
      if (activeMaskId !== 'custom-glb') activeMaskId = activeMechId
      maskLayerOn = true
      maskAuraOverlay.triggerEquip()
    } else {
      activeSkinCategory = category
      maskLayerOn = false
      const preset = getLookPreset(selectedLookByCategory[category])
      lookGrade = { ...preset.grade }
      if (preset.grade.shield > 0.05) shieldOverlay.triggerPulse()
    }
  }

  function selectAnime(id: AnimeId) {
    activeAnimeId = id
    animeGrade = { ...getAnimePreset(id).grade }
  }

  function selectRobot(id: RobotId) {
    activeRobotId = id
    robotGrade = { ...getRobotPreset(id).grade }
  }

  function selectMech(id: MaskId) {
    activeMechId = id
    selectMask(id)
  }

  function selectLook(id: LookId) {
    const preset = getLookPreset(id)
    activeSkinCategory = preset.category
    selectedLookByCategory[preset.category] = id
    lookGrade = { ...preset.grade }
    if (preset.grade.shield > 0.05) shieldOverlay.triggerPulse()
  }

  function resetActivePreset() {
    if (activeCategory === 'anime') animeGrade = { ...activeAnimePreset.grade }
    else if (activeCategory === 'robot') robotGrade = { ...activeRobotPreset.grade }
    else lookGrade = { ...activeLookPreset.grade }
  }

  function toggleShieldQuick() {
    lookGrade.shield = lookGrade.shield > 0.05 ? 0 : 0.45
    if (lookGrade.shield > 0.05) shieldOverlay.triggerPulse()
  }

  function selectMask(id: MaskId) {
    maskUploadError = ''
    if (id === 'none') {
      maskLayerOn = false
      return
    }
    activeMaskId = id
    maskLayerOn = true
    maskAuraOverlay.triggerEquip()
  }

  async function onCustomGlbFile(e: Event) {
    const input = e.target as HTMLInputElement
    const file = input.files?.[0]
    if (!file) return
    try {
      await ensureRenderers()
      customGlbName = await maskRenderer!.loadCustomGlbFile(file)
      if (activeCategory !== 'robot') activeCategory = 'mask'
      activeMaskId = 'custom-glb'
      maskLayerOn = true
      maskUploadError = ''
      maskAuraOverlay.triggerEquip()
    } catch (err) {
      maskUploadError = err instanceof Error ? err.message : 'Could not parse 3D .glb/.gltf model'
    } finally {
      input.value = ''
    }
  }

  function captureSnapshot() {
    if (status !== 'running') return
    const mirror = sourceMode === 'camera'
    const source = mirror ? video : sampleImg
    if (!source || !glCanvas.width || !glCanvas.height) return

    const now = performance.now()
    renderFrame(source, mirror, now)

    const out = document.createElement('canvas')
    out.width = glCanvas.width
    out.height = glCanvas.height
    const ctx = out.getContext('2d')
    if (!ctx) return

    ctx.drawImage(glCanvas, 0, 0)
    if (effectiveMaskId !== 'none') {
      ctx.save()
      if (mirror) {
        ctx.translate(out.width, 0)
        ctx.scale(-1, 1)
      }
      ctx.drawImage(maskCanvas, 0, 0)
      ctx.restore()
    }
    ctx.drawImage(overlayCanvas, 0, 0)

    out.toBlob((blob) => {
      if (!blob) return
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `facees-${effectiveMaskId !== 'none' ? effectiveMaskId : activeLookId}.png`
      a.click()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    }, 'image/png')
  }

  function formatExpressions(
    categories: { categoryName: string; score: number }[] | undefined,
  ): string[] {
    if (!categories) return []
    return categories
      .filter((c) => c.score > 0.4)
      .sort((a, b) => b.score - a.score)
      .slice(0, 3)
      .map(
        (c) =>
          `${c.categoryName.replace(/^_|(?<=[a-z])(?=[A-Z])/g, ' ')} ${(c.score * 100).toFixed(0)}%`,
      )
  }

  function stopStreamOnly() {
    cancelAnimationFrame(rafId)
    rafId = 0
    stream?.getTracks().forEach((t) => t.stop())
    stream = null
    if (video) video.srcObject = null
    latestFaces = []
    latestMatrices = []
    latestBlendshapes = []
    detectedFaceShape = null
    shieldOverlay.reset()
    maskAuraOverlay.reset()
    maskRenderer?.reset()
    skinMask.resetMetrics()
  }

  async function startCamera() {
    stopStreamOnly()
    status = 'loading'
    sourceMode = 'camera'
    errorMessage = ''
    try {
      videoLandmarker ??= await loadDetector('VIDEO')
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      })
      video.srcObject = stream
      await video.play()
      resizeStage(video.videoWidth, video.videoHeight)
      await ensureRenderers()
      lastVideoTime = -1
      frames = 0
      fpsSince = performance.now()
      status = 'running'
      setSessionFocus(true)
      if (activeMaskId !== 'none') maskAuraOverlay.triggerEquip()
      rafId = requestAnimationFrame(tick)
    } catch (err) {
      errorMessage = err instanceof Error ? err.message : String(err)
      status = 'error'
    }
  }

  async function startSample() {
    stopStreamOnly()
    status = 'loading'
    sourceMode = 'sample'
    errorMessage = ''
    try {
      const [img, detector] = await Promise.all([
        loadImage('/native-sample.png'),
        (imageLandmarker ??= await loadDetector('IMAGE')),
      ])
      sampleImg = img
      resizeStage(img.naturalWidth, img.naturalHeight)
      await ensureRenderers()

      const res = detector.detect(img)
      latestFaces = res.faceLandmarks
      latestMatrices = res.facialTransformationMatrixes ?? []
      latestBlendshapes = res.faceBlendshapes ?? []
      faceCount = latestFaces.length
      expressions = formatExpressions(latestBlendshapes[0]?.categories)
      skinMask.update(latestFaces)
      shieldOverlay.triggerPulse()
      if (activeMaskId !== 'none') maskAuraOverlay.triggerEquip()

      frames = 0
      fpsSince = performance.now()
      status = 'running'
      setSessionFocus(true)
      rafId = requestAnimationFrame(tick)
    } catch (err) {
      errorMessage = err instanceof Error ? err.message : String(err)
      status = 'error'
    }
  }

  function stop() {
    stopStreamOnly()
    if (stageView !== 'inline') void setStageView('inline')
    setSessionFocus(false)
    faceCount = 0
    fps = 0
    expressions = []
    detectedFaceShape = null
    status = 'idle'
  }

  function renderFrame(
    source: HTMLVideoElement | HTMLImageElement,
    mirror: boolean,
    now: number,
  ) {
    const activeSplit = compare && stageView !== 'thumbnail' ? splitPos : 0
    const reducedMotion = reducedMotionQuery?.matches ?? false
    const maskActive = effectiveMaskId !== 'none'

    // Person/background split — segmenter init is lazy on first backdrop use
    const wantsPerson = activeCategory === 'anime' && (animeScene !== 'real' || animeOutline)
    if (wantsPerson && !segmenterRequested) {
      segmenterRequested = true
      void personSegmenter.init().then((ok) => {
        segmenterReady = ok
        segmenterFailed = !ok
      })
    }
    const personReady =
      wantsPerson && segmenterReady && personSegmenter.segment(source, now)

    // V-line anchors + rounder-jaw auto boost (disabled while a 3D mask renders in unwarped space)
    const warp = latestFaces.length > 0 ? faceWarpFrame(latestFaces[0], mirror) : null
    const anchors = latestFaces.length > 0 ? warpAnchors(latestFaces[0], mirror) : null
    const effVline = maskActive
      ? 0
      : Math.min(1, lookGrade.vline * (warp ? vlineShapeBoost(warp.jawRatio) : 1))

    beauty?.render(source, skinMask.canvas, {
      smooth: lookGrade.smooth,
      detailKeep: lookGrade.detailKeep,
      fresh: lookGrade.fresh,
      warmth: lookGrade.warmth,
      contour: lookGrade.contour,
      clarity: lookGrade.clarity,
      shield: maskActive ? 0 : lookGrade.shield,
      bright: lookGrade.bright,
      vline: effVline,
      faceUv: warp?.face,
      warp: maskActive
        ? [0, 0, 0, 0]
        : [lookGrade.eyeBig, lookGrade.noseSlim, lookGrade.cheekSlim, lookGrade.gloss],
      anchors: anchors ?? undefined,
      makeup:
        maskActive || !makeupKit
          ? [0, 0, 0, 0]
          : [lookGrade.blush, lookGrade.lipTint, lookGrade.aegyo, lookGrade.teeth],
      lut:
        lutEnabled && activeLookPreset.lut
          ? {
              pixels: getLutPixels(activeLookPreset.lut),
              amount: getLutAmount(activeLookPreset.lut),
            }
          : null,
      toon:
        activeCategory === 'anime'
          ? { ...animeGrade, faceKeep: animeFaceClean ? 1 : 0 }
          : null,
      mech: activeCategory === 'robot' ? { ...robotGrade } : null,
      scene: personReady ? ANIME_SCENE_INDEX[animeScene] : 0,
      outline: personReady && animeOutline ? 1 : 0,
      time: reducedMotion ? 0 : now / 1000,
      mirror,
      split: activeSplit,
    }, skinMask.lipsCanvas, personReady ? personSegmenter.canvas : undefined)

    const jawOpen = latestBlendshapes.map(
      (b) => b.categories.find((c) => c.categoryName === 'jawOpen')?.score ?? 0,
    )
    maskRenderer?.render(
      latestFaces,
      latestMatrices,
      maskCanvas.width,
      maskCanvas.height,
      now,
      {
        maskId: effectiveMaskId,
        autoShape: autoMaskShape,
        fitScale: maskScale,
        depthOffset: maskDepth,
        verticalOffset: 0,
        mirror,
        split: activeSplit,
        lighting: skinMask.lighting,
        jawOpen,
        shellTune: { flat: maskFlat, lift: maskLift, dome: maskDome },
        reducedMotion,
      },
    )
    detectedFaceShape = maskActive ? (maskRenderer?.primaryFaceShape ?? null) : null

    const ctx = overlayCanvas.getContext('2d')!
    ctx.clearRect(0, 0, overlayCanvas.width, overlayCanvas.height)
    if (maskActive) {
      drawMaskContactShadow(
        ctx,
        latestFaces,
        overlayCanvas.width,
        overlayCanvas.height,
        mirror,
        activeSplit,
      )
    }
    if (showMesh && latestFaces.length > 0) {
      drawFaces(ctx, latestFaces, overlayCanvas.width, overlayCanvas.height, mirror)
    }
    if (maskActive && maskAura > 0.01) {
      maskAuraOverlay.draw(ctx, latestFaces, overlayCanvas.width, overlayCanvas.height, now, {
        preset: activePreset,
        blendshapes: latestBlendshapes,
        intensity: maskAura,
        mirror,
        split: activeSplit,
        reducedMotion,
      })
    }
    // Suppress shield brackets/HUD when a mask is equipped so only the mask renders cleanly
    shieldOverlay.draw(
      ctx,
      latestFaces,
      metrics,
      overlayCanvas.width,
      overlayCanvas.height,
      now,
      {
        strength: maskActive ? 0 : lookGrade.shield,
        mirror,
        split: activeSplit,
        reducedMotion,
      },
    )
  }

  function tick(now: number) {
    if (status !== 'running') return

    const mirror = sourceMode === 'camera'
    const source = mirror ? video : sampleImg
    if (!source) return

    if (mirror && videoLandmarker && video.readyState >= 2 && video.currentTime !== lastVideoTime) {
      lastVideoTime = video.currentTime
      const result = videoLandmarker.detectForVideo(video, now)
      latestFaces = result.faceLandmarks
      latestMatrices = result.facialTransformationMatrixes ?? []
      latestBlendshapes = result.faceBlendshapes ?? []
      faceCount = latestFaces.length
      expressions = formatExpressions(latestBlendshapes[0]?.categories)
      skinMask.update(latestFaces)
    }

    if (latestFaces.length > 0) {
      metrics = skinMask.measure(
        source,
        latestFaces,
        lookGrade.smooth,
        lookGrade.fresh,
        lookGrade.shield,
        now,
      )
      if (now - lastAdviceAt > 200) {
        lastAdviceAt = now
        lightingNow = { ...skinMask.lighting }
        const cats = latestBlendshapes[0]?.categories
        if (cats) {
          const flat: Record<string, number> = {}
          for (const c of cats) flat[c.categoryName] = c.score
          blendMap = flat
        }
      }
    }

    renderFrame(source, mirror, now)

    frames++
    if (now - fpsSince >= 500) {
      fps = Math.round((frames * 1000) / (now - fpsSince))
      frames = 0
      fpsSince = now
    }

    rafId = requestAnimationFrame(tick)
  }

  function boostShield() {
    shieldOverlay.triggerPulse()
  }

  onDestroy(() => {
    stop()
    if (dockTimer) clearTimeout(dockTimer)
    beauty?.dispose()
    maskRenderer?.dispose()
    videoLandmarker?.close()
    imageLandmarker?.close()
    if (replayUrl) URL.revokeObjectURL(replayUrl)
  })

  // --- Native replay: render a Blood+C++ detection report in the browser ---

  let replayCanvas = $state<HTMLCanvasElement>()
  let replayError = $state('')
  let replayFaces = $state(0)
  let replayActive = $state(false)
  let replayImg: HTMLImageElement | null = null
  let replayReport: Report | null = null
  let replayUrl: string | null = null

  function loadImage(url: string): Promise<HTMLImageElement> {
    return new Promise((ok, err) => {
      const img = new Image()
      img.onload = () => ok(img)
      img.onerror = () => err(new Error(`could not load image: ${url}`))
      img.src = url
    })
  }

  function renderReplay() {
    const canvas = replayCanvas
    if (!replayReport || !canvas) return
    canvas.width = replayReport.width
    canvas.height = replayReport.height
    const ctx = canvas.getContext('2d')!
    if (replayImg) ctx.drawImage(replayImg, 0, 0, canvas.width, canvas.height)
    else {
      ctx.fillStyle = '#09090b'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
    }
    drawReportBoxes(ctx, replayReport.faces)
    replayFaces = replayReport.faces.length
    replayActive = true
  }

  async function onReportFile(e: Event) {
    const file = (e.target as HTMLInputElement).files?.[0]
    if (!file) return
    try {
      replayReport = await loadReport(file)
      replayError = ''
      renderReplay()
    } catch (err) {
      replayError = err instanceof Error ? err.message : String(err)
      replayActive = false
    }
  }

  async function onImageFile(e: Event) {
    const file = (e.target as HTMLInputElement).files?.[0]
    if (!file) return
    replayUrl && URL.revokeObjectURL(replayUrl)
    replayUrl = URL.createObjectURL(file)
    replayImg = await loadImage(replayUrl)
    renderReplay()
  }

  async function loadSample() {
    try {
      replayImg = await loadImage('/native-sample.png')
      replayReport = parseReport(await (await fetch('/native-sample.json')).json())
      replayError = ''
      renderReplay()
    } catch (err) {
      replayError = err instanceof Error ? err.message : String(err)
    }
  }
</script>

<a href="#main-content" class="sr-only skip-link">Skip to main content</a>
<div class="noise-overlay" aria-hidden="true"></div>
<AsciiRain />
<Header
  live={status === 'running'}
  focus={focus}
  idle={focusIdle}
  onToggleFocus={toggleFocusMode}
/>

<main id="main-content" class={['studio', focus && 'studio--focus']}>
  {#if !focus}
  <header class="hero">
    <div class="eyebrow-row">
      <p class="eyebrow">Ikziriv Studio Lab — On-device vision</p>
      <span class="studio-code" aria-hidden="true">ID · 01</span>
    </div>

    <h1 class="hero-title">
      <span class="title-line">Facees</span>
      <span class="title-line title-line--second">
        <span class="ampersand" aria-hidden="true">&amp;</span><span class="sr-only">and</span>
        shield<span class="period">.</span>
      </span>
    </h1>

    <div class="hero-footer">
      <div class="hero-copy">
        <p class="statement">
          Real-time MediaPipe 478-landmark skin smoothing and animated protection shield — running
          100% in your browser with zero external data transfer.
        </p>
        <ul class="capabilities" aria-label="Core capabilities">
          <li>478 Landmarks</li>
          <li>3D Anime Masks</li>
          <li>WebGL2 Shader</li>
          <li>Blood + C++ Replay</li>
        </ul>
      </div>

      <div class="hero-actions">
        {#if status === 'running'}
          <button type="button" class="btn-primary" onclick={stop}>
            <span class="btn-label">Stop session</span>
            <span class="btn-icon-well" aria-hidden="true">
              <svg
                class="btn-arrow btn-arrow--primary"
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="currentColor"
              >
                <rect x="6" y="6" width="12" height="12" rx="2"></rect>
              </svg>
              <svg
                class="btn-arrow btn-arrow--secondary"
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="currentColor"
              >
                <rect x="6" y="6" width="12" height="12" rx="2"></rect>
              </svg>
            </span>
          </button>
        {:else}
          <button
            type="button"
            class="btn-primary"
            onclick={startCamera}
            disabled={status === 'loading'}
          >
            <span class="btn-label">{status === 'loading' ? 'Loading model…' : 'Start camera'}</span>
            <span class="btn-icon-well" aria-hidden="true">
              <svg
                class="btn-arrow btn-arrow--primary"
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="1.75"
                stroke-linecap="round"
                stroke-linejoin="round"
              >
                <path d="M4.5 12h15M13.5 6l6 6-6 6"></path>
              </svg>
              <svg
                class="btn-arrow btn-arrow--secondary"
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="1.75"
                stroke-linecap="round"
                stroke-linejoin="round"
              >
                <path d="M4.5 12h15M13.5 6l6 6-6 6"></path>
              </svg>
            </span>
          </button>
          <button
            type="button"
            class="btn-secondary"
            onclick={startSample}
            disabled={status === 'loading'}
          >
            <span>Try on sample</span>
            <svg
              class="btn-diagonal"
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="1.85"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <path d="M7 17 17 7M8 7h9v9"></path>
            </svg>
          </button>
        {/if}
      </div>
    </div>
  </header>
  {/if}

  <section class="section" aria-labelledby="studio-section-title">
    <div class="section-head">
      <div>
        <p class="section-eyebrow">01 — Live studio</p>
        <h2 id="studio-section-title" class="section-title">Viewport &amp; calibration.</h2>
      </div>

      <div class="telemetry" aria-live="polite">
        <span class="telemetry-item">
          <span class="telemetry-k">Faces</span>
          <span class="telemetry-v">{faceCount}</span>
        </span>
        <span class="telemetry-item">
          <span class="telemetry-k">Rate</span>
          <span class="telemetry-v">{fps} fps</span>
        </span>
        {#if effectiveMaskId !== 'none'}
          <span class="telemetry-item telemetry-item--mask">
            <span class="telemetry-dot telemetry-dot--mask" aria-hidden="true"></span>
            <span class="telemetry-v">
              Mask · {effectiveMaskId === 'custom-glb'
                ? customGlbName || 'Custom .glb'
                : activePreset.shortName}
              {#if autoMaskShape && detectedFaceShape}
                · {detectedFaceShape}
              {/if}
            </span>
          </span>
        {:else}
          <span class="telemetry-item telemetry-item--look">
            <span class="telemetry-dot" aria-hidden="true"></span>
            <span class="telemetry-v">
              {#if activeCategory === 'anime'}
                Anime · {activeAnimePreset.shortName}
              {:else if activeCategory === 'robot'}
                Robot · {activeRobotPreset.shortName}
              {:else}
                {getCategoryMeta(activeSkinCategory).label} · {activeLookPreset.shortName}
              {/if}
            </span>
          </span>
        {/if}
        {#if status === 'running' && faceCount > 0 && effectiveMaskId === 'none' && lookGrade.shield > 0.05}
          <span
            class="telemetry-item telemetry-item--shield"
            title="Local visual lighting, glare & freshness estimate (no video leaves your browser)"
          >
            <span class="telemetry-dot" aria-hidden="true"></span>
            <span class="telemetry-v">Shield {metrics.protection}% · {metrics.status}</span>
          </span>
        {/if}
      </div>
    </div>

    <div class="stage-shell">
      {#if stageView === 'thumbnail'}
        <div class="stage-pinned-placeholder" role="status">
          <div class="stage-pinned-meta">
            <span class="telemetry-dot" aria-hidden="true"></span>
            <div>
              <p class="stage-pinned-title">Camera pinned to thumbnail</p>
              <p class="stage-pinned-sub">
                Scroll freely to tune masks &amp; beauty while keeping the live feed in view.
              </p>
            </div>
          </div>
          <div class="stage-pinned-actions">
            <button type="button" class="chip chip--active" onclick={() => setStageView('inline')}>
              <span>Return to stage</span>
            </button>
            <button type="button" class="chip" onclick={() => setStageView('fullscreen')}>
              <span>Full screen</span>
            </button>
          </div>
        </div>
      {/if}

      <div
        bind:this={stageEl}
        class={[
          'stage',
          stageView === 'thumbnail' && 'stage--thumbnail',
          stageView === 'fullscreen' && 'stage--fullscreen',
        ]}
        style:--aspect={aspect}
      >
        <video bind:this={video} muted playsinline class="src-video"></video>

        <div class="stage-canvas-frame">
          <canvas bind:this={glCanvas} class="layer"></canvas>
          <canvas
            bind:this={maskCanvas}
            class={['layer', sourceMode === 'camera' && 'mirror-x']}
          ></canvas>
          <canvas bind:this={overlayCanvas} class="layer"></canvas>

          {#if compare && status === 'running' && stageView !== 'thumbnail'}
            <input
              type="range"
              class="split-scrubber"
              min="0.05"
              max="0.95"
              step="0.005"
              aria-label="Before and after split position"
              bind:value={splitPos}
            />
          {/if}
        </div>

        {#if status === 'running'}
          <div class="stage-badges" aria-hidden="true">
            {#if stageView === 'thumbnail'}
              <span class="stage-badge stage-badge--live">
                <span class="telemetry-dot" aria-hidden="true"></span>
                <span>{sourceMode === 'camera' ? 'Live' : 'Sample'}</span>
              </span>
            {:else}
              <span class="stage-badge">
                {sourceMode === 'camera' ? 'Live Camera' : 'Sample Frame'}
              </span>
              <span class="stage-badge stage-badge--muted">WASM · GPU</span>
              {#if detectedFaceShape}
                <span class="stage-badge stage-badge--muted">{detectedFaceShape}</span>
              {/if}
            {/if}
          </div>

          {#if effectiveMaskId === 'none' && activeInsight}
            <div
              class={['stage-insight', `stage-insight--${activeInsight.level}`]}
              role="status"
              aria-live="polite"
            >
              {#if stageView !== 'thumbnail'}
                <button
                  type="button"
                  class="insight-card"
                  title={liveAdvice.length > 1 ? 'Next skin suggestion' : 'Skin insight'}
                  onclick={cycleInsight}
                >
                  {#key activeInsight.id}
                    <span class="insight-swap">
                      <span class="insight-dot" aria-hidden="true"></span>
                      <span class="insight-text">
                        <span class="insight-title">{activeInsight.title}</span>
                        <span class="insight-detail">{activeInsight.detail}</span>
                      </span>
                    </span>
                  {/key}
                  {#if liveAdvice.length > 1}
                    <span class="insight-pips" aria-hidden="true">
                      {#each liveAdvice as _, i}
                        <span class={['insight-pip', i === insightIdx && 'insight-pip--on']}></span>
                      {/each}
                    </span>
                  {/if}
                </button>
              {/if}

              <div
                class="insight-ring"
                title={`Shield ${metrics.protection}% · ${metrics.status} — visual lighting & freshness estimate`}
              >
                <svg viewBox="0 0 36 36" aria-hidden="true">
                  <circle
                    class="ring-track"
                    cx="18"
                    cy="18"
                    r="15.9155"
                    pathLength="100"
                  ></circle>
                  <circle
                    class="ring-fill"
                    cx="18"
                    cy="18"
                    r="15.9155"
                    pathLength="100"
                    style:stroke-dashoffset={100 - metrics.protection}
                  ></circle>
                </svg>
                <span class="ring-v">{metrics.protection}</span>
                <span class="ring-k">{metrics.status}</span>
              </div>
            </div>
          {/if}

          <div class="stage-controls" role="toolbar" aria-label="Camera viewport size">
            {#if stageView !== 'inline'}
              <button
                type="button"
                class="stage-icon-btn"
                title="Return to stage (Esc)"
                aria-label="Return to stage"
                onclick={() => setStageView('inline')}
              >
                <svg
                  width="15"
                  height="15"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.85"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  aria-hidden="true"
                >
                  <path d="M8 3v3a2 2 0 0 1-2 2H3m18 0h-3a2 2 0 0 1-2-2V3m0 18v-3a2 2 0 0 1 2-2h3M3 16h3a2 2 0 0 1 2 2v3"></path>
                </svg>
              </button>
            {/if}

            {#if stageView !== 'thumbnail'}
              <button
                type="button"
                class="stage-icon-btn"
                title="Thumbnail mini-view (T)"
                aria-label="Switch to thumbnail view"
                onclick={() => setStageView('thumbnail')}
              >
                <svg
                  width="15"
                  height="15"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.85"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  aria-hidden="true"
                >
                  <rect x="3" y="4" width="18" height="14" rx="2"></rect>
                  <rect x="12" y="10" width="7" height="5" rx="1" fill="currentColor"></rect>
                </svg>
              </button>
            {/if}

            {#if stageView !== 'fullscreen'}
              <button
                type="button"
                class="stage-icon-btn"
                title="Full screen (F)"
                aria-label="Enter full screen"
                onclick={() => setStageView('fullscreen')}
              >
                <svg
                  width="15"
                  height="15"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.85"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  aria-hidden="true"
                >
                  <path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3"></path>
                </svg>
              </button>
            {/if}
          </div>

          {#if stageView === 'fullscreen'}
            <div class="fs-widget">
              {#if dockExpanded}
                <div class="fs-widget-panel" role="region" aria-label="Studio controls">
                  <div class="fs-widget-head">
                    <div class="fs-widget-meta" aria-hidden="true">
                      <span class="stage-badge">
                        {faceCount} face{faceCount === 1 ? '' : 's'}
                      </span>
                      <span class="stage-badge stage-badge--muted">{fps} FPS</span>
                      <span class="stage-badge stage-badge--muted">
                        {effectiveMaskId === 'custom-glb'
                          ? customGlbName || 'Custom .glb'
                          : effectiveMaskId !== 'none'
                            ? activePreset.shortName
                            : activeCategory === 'anime'
                              ? activeAnimePreset.shortName
                              : activeCategory === 'robot'
                                ? activeRobotPreset.shortName
                                : activeLookPreset.shortName}
                      </span>
                    </div>
                    <div class="fs-widget-quick">
                      <button
                        type="button"
                        class={['fs-pill', compare && 'fs-pill--active']}
                        aria-pressed={compare}
                        onclick={() => (compare = !compare)}
                      >
                        <span>Compare</span>
                      </button>
                      <button type="button" class="fs-pill" onclick={captureSnapshot}>
                        <span>Snapshot</span>
                      </button>
                      <button type="button" class="fs-pill fs-pill--danger" onclick={stop}>
                        <span>Stop</span>
                      </button>
                      <button
                        type="button"
                        class="fs-widget-collapse"
                        title="Hide controls"
                        aria-label="Hide controls"
                        onclick={() => (dockExpanded = false)}
                      >
                        <svg
                          width="14"
                          height="14"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          stroke-width="1.85"
                          stroke-linecap="round"
                          stroke-linejoin="round"
                          aria-hidden="true"
                        >
                          <path d="m6 9 6 6 6-6"></path>
                        </svg>
                      </button>
                    </div>
                  </div>
                  <div class="fs-widget-body">
                    {@render studioControls()}
                  </div>
                </div>
              {:else}
                <button
                  type="button"
                  class="fs-widget-fab"
                  aria-label="Open studio controls"
                  onclick={() => {
                    dockExpanded = true
                    pokeDock()
                  }}
                >
                  <svg
                    width="14"
                    height="14"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="1.85"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    aria-hidden="true"
                  >
                    <line x1="4" y1="21" x2="4" y2="14"></line>
                    <line x1="4" y1="10" x2="4" y2="3"></line>
                    <line x1="12" y1="21" x2="12" y2="12"></line>
                    <line x1="12" y1="8" x2="12" y2="3"></line>
                    <line x1="20" y1="21" x2="20" y2="16"></line>
                    <line x1="20" y1="12" x2="20" y2="3"></line>
                    <line x1="1" y1="14" x2="7" y2="14"></line>
                    <line x1="9" y1="8" x2="15" y2="8"></line>
                    <line x1="17" y1="16" x2="23" y2="16"></line>
                  </svg>
                  <span>Controls</span>
                </button>
              {/if}
            </div>
          {/if}
        {/if}

        {#if status !== 'running'}
          <div class="veil">
            {#if status === 'loading'}
              <span class="veil-dot veil-dot--pulse" aria-hidden="true"></span>
              <p class="veil-title">Initializing vision pipeline</p>
              <p class="veil-sub">Loading MediaPipe FaceLandmarker &amp; WebGL2 beauty shader…</p>
            {:else if status === 'error'}
              <p class="veil-err">{errorMessage}</p>
            {:else}
              <p class="veil-title">Ready for local inference</p>
              <p class="veil-sub">
                Start your camera or load the bundled sample frame to test real-time smoothing and
                shield tracking.
              </p>
              {#if focus}
                <div class="veil-actions">
                  <button type="button" class="btn-primary" onclick={startCamera}>
                    <span class="btn-label">Start camera</span>
                  </button>
                  <button type="button" class="btn-secondary" onclick={startSample}>
                    <span>Try on sample</span>
                  </button>
                </div>
              {/if}
            {/if}
          </div>
        {/if}
      </div>

      {#if expressions.length > 0}
        <div class="expressions-bar" aria-label="Detected facial expressions">
          <span class="expressions-label">Expressions</span>
          <div class="expressions-list">
            {#each expressions as e}
              <span class="expr-pill">{e}</span>
            {/each}
          </div>
        </div>
      {/if}
    </div>

    {#snippet sliderRow(spec: SliderSpec)}
      <label class="slider">
        <span class="slider-meta">
          <span class="slider-label">{spec.label}</span>
          <span class="slider-value">
            {#if spec.bipolar}
              {lookGrade[spec.key] >= 0 ? '+' : ''}{Math.round(lookGrade[spec.key] * 100)}%
            {:else}
              {Math.round(lookGrade[spec.key] * 100)}%
            {/if}
          </span>
        </span>
        <input
          type="range"
          min={spec.bipolar ? -1 : 0}
          max="1"
          step="0.01"
          style:--pct="{Math.round(
            spec.bipolar ? ((lookGrade[spec.key] + 1) / 2) * 100 : lookGrade[spec.key] * 100,
          )}%"
          bind:value={lookGrade[spec.key]}
          onchange={spec.key === 'shield' ? boostShield : undefined}
        />
      </label>
    {/snippet}

    {#snippet studioControls()}
      <div class="attr-top">
        <div class="section-tabs" role="tablist" aria-label="Studio sections">
          {#each ATTRIBUTE_GROUPS as g}
            <button
              type="button"
              role="tab"
              aria-selected={activeGroup === g.id}
              class={['section-tab', activeGroup === g.id && 'section-tab--active']}
              onclick={() =>
                selectCategory(
                  g.id === 'mask'
                    ? 'mask'
                    : g.id === 'anime'
                      ? 'anime'
                      : g.id === 'robot'
                        ? 'robot'
                        : activeSkinCategory,
                )}
            >
              <span class="category-label">{g.label}</span>
              <span class="category-code">{g.code}</span>
            </button>
          {/each}
        </div>

        {#if activeCategory === 'mask' || activeCategory === 'robot'}
          <label class="pick pick--compact" title="Load any local .glb or .gltf 3D mask model">
            <span>+ Custom .glb</span>
            <input type="file" accept=".glb,.gltf" onchange={onCustomGlbFile} />
          </label>
        {/if}
        {#if activeCategory !== 'mask'}
          <button
            type="button"
            class="chip mask-chip"
            title="Restore default slider calibration for this preset"
            onclick={resetActivePreset}
          >
            <span>Reset preset</span>
          </button>
        {/if}
      </div>

      {#if activeGroup === 'skin'}
        <div class="category-tabs" role="tablist" aria-label="Skin look categories">
          {#each SKIN_CATEGORIES as cat}
            <button
              type="button"
              role="tab"
              aria-selected={activeCategory === cat.id}
              class={['category-tab', activeCategory === cat.id && 'category-tab--active']}
              onclick={() => selectCategory(cat.id)}
            >
              <span class="category-label">{cat.label}</span>
              <span class="category-code">{cat.code}</span>
            </button>
          {/each}
        </div>
      {/if}

      <div class="mask-head">
        <div>
          <div class="eyebrow-row">
            <p class="section-eyebrow">
              {activeCategoryMeta.label} — {activeCategory === 'mask'
                ? activeMaskId === 'custom-glb'
                  ? customGlbName || 'Custom .glb'
                  : activePreset.name
                : activeCategory === 'anime'
                  ? activeAnimePreset.name
                  : activeCategory === 'robot'
                    ? activeRobotPreset.name
                    : activeLookPreset.name}
            </p>
            <span class="studio-code">
              {activeCategory === 'mask'
                ? `Base: ${getCategoryMeta(activeSkinCategory).label}`
                : activeCategory === 'anime'
                  ? activeAnimePreset.badge
                  : activeCategory === 'robot'
                    ? activeRobotPreset.badge
                    : activeLookPreset.badge}
            </span>
          </div>
          <p class="mask-desc">
            {#if activeCategory === 'mask'}
              {#if activeMaskId === 'custom-glb'}
                Loaded custom 3D mesh <code class="inline-code">{customGlbName}</code> — auto-fitted
                to canonical face landmarks.
              {:else}
                {activePreset.description}
              {/if}
            {:else if activeCategory === 'anime'}
              {activeAnimePreset.description}
            {:else if activeCategory === 'robot'}
              {activeRobotPreset.description}
            {:else}
              {activeLookPreset.description}
            {/if}
          </p>
        </div>
      </div>

      {#if activeCategory === 'mask'}
        <div class="mask-grid" role="radiogroup" aria-label="Select a 3D anime face mask">
          {#each visibleMasks as preset}
            <button
              type="button"
              role="radio"
              aria-checked={maskLayerOn && activeMaskId === preset.id}
              class={[
                'chip',
                'mask-chip',
                preset.collection === 'vermilion-mask' && 'mask-chip--vermilion',
                preset.collection === 'anonymous' && 'mask-chip--anonymous',
                maskLayerOn && activeMaskId === preset.id && 'chip--active',
              ]}
              onclick={() => selectMask(preset.id)}
            >
              <span class="mask-badge">{preset.badge}</span>
              <span>{preset.shortName}</span>
            </button>
          {/each}
          {#if customGlbName}
            <button
              type="button"
              role="radio"
              aria-checked={maskLayerOn && activeMaskId === 'custom-glb'}
              class={[
                'chip',
                'mask-chip',
                maskLayerOn && activeMaskId === 'custom-glb' && 'chip--active',
              ]}
              onclick={() => selectMask('custom-glb')}
            >
              <span class="mask-badge">GLB</span>
              <span>{customGlbName.replace(/\.(glb|gltf)$/i, '').slice(0, 16)}</span>
            </button>
          {/if}
        </div>

        {#if maskUploadError}
          <p class="err-inline">{maskUploadError}</p>
        {/if}

        <div class="panel-divider" aria-hidden="true"></div>

        <div class="sliders">
          <label class="slider">
            <span class="slider-meta">
              <span class="slider-label">Mask Fit Scale</span>
              <span class="slider-value">{Math.round(maskScale * 100)}%</span>
            </span>
            <input
              type="range"
              min="0.8"
              max="1.3"
              step="0.01"
              style:--pct="{Math.round(((maskScale - 0.8) / 0.5) * 100)}%"
              bind:value={maskScale}
            />
          </label>
          <label class="slider">
            <span class="slider-meta">
              <span class="slider-label">Depth Standoff</span>
              <span class="slider-value">
                {maskDepth >= 0 ? '+' : ''}{maskDepth.toFixed(2)}
              </span>
            </span>
            <input
              type="range"
              min="-0.12"
              max="0.18"
              step="0.01"
              style:--pct="{Math.round(((maskDepth + 0.12) / 0.3) * 100)}%"
              bind:value={maskDepth}
            />
          </label>
          <label class="slider">
            <span class="slider-meta">
              <span class="slider-label">Shell Relief</span>
              <span class="slider-value">{Math.round(maskFlat * 100)}%</span>
            </span>
            <input
              type="range"
              min="0.1"
              max="0.9"
              step="0.01"
              title="0% = flat rigid plate · 100% = full face relief"
              style:--pct="{Math.round(((maskFlat - 0.1) / 0.8) * 100)}%"
              bind:value={maskFlat}
            />
          </label>
          <label class="slider">
            <span class="slider-meta">
              <span class="slider-label">Plate Lift</span>
              <span class="slider-value">{maskLift.toFixed(3)}</span>
            </span>
            <input
              type="range"
              min="0.02"
              max="0.14"
              step="0.005"
              title="How far the shell floats off the skin"
              style:--pct="{Math.round(((maskLift - 0.02) / 0.12) * 100)}%"
              bind:value={maskLift}
            />
          </label>
          <label class="slider">
            <span class="slider-meta">
              <span class="slider-label">Center Dome</span>
              <span class="slider-value">{maskDome.toFixed(3)}</span>
            </span>
            <input
              type="range"
              min="0"
              max="0.1"
              step="0.005"
              title="Forward bow at the mask centre — cast-shell convexity"
              style:--pct="{Math.round((maskDome / 0.1) * 100)}%"
              bind:value={maskDome}
            />
          </label>
          <label class="slider">
            <span class="slider-meta">
              <span class="slider-label">Optional Aura VFX</span>
              <span class="slider-value">{Math.round(maskAura * 100)}%</span>
            </span>
            <input
              type="range"
              min="0"
              max="1"
              step="0.01"
              style:--pct="{Math.round(maskAura * 100)}%"
              bind:value={maskAura}
            />
          </label>
        </div>
      {:else if activeCategory === 'anime'}
        <div class="mask-grid" role="radiogroup" aria-label="Select an anime scene style">
          {#each ANIME_CATALOG as preset}
            <button
              type="button"
              role="radio"
              aria-checked={activeAnimeId === preset.id}
              class={['chip', 'mask-chip', activeAnimeId === preset.id && 'chip--active']}
              onclick={() => selectAnime(preset.id)}
            >
              <span class="mask-badge">{preset.badge}</span>
              <span>{preset.shortName}</span>
            </button>
          {/each}
        </div>

        <div class="panel-divider" aria-hidden="true"></div>

        <div class="sliders">
          <label class="slider">
            <span class="slider-meta">
              <span class="slider-label">Ink Weight</span>
              <span class="slider-value">{Math.round(animeGrade.ink * 100)}%</span>
            </span>
            <input
              type="range"
              min="0"
              max="1"
              step="0.01"
              style:--pct="{Math.round(animeGrade.ink * 100)}%"
              bind:value={animeGrade.ink}
            />
          </label>
          <label class="slider">
            <span class="slider-meta">
              <span class="slider-label">Cel Steps</span>
              <span class="slider-value">{Math.round(animeGrade.cel)} bands</span>
            </span>
            <input
              type="range"
              min="2"
              max="8"
              step="1"
              style:--pct="{Math.round(((animeGrade.cel - 2) / 6) * 100)}%"
              bind:value={animeGrade.cel}
            />
          </label>
          <label class="slider">
            <span class="slider-meta">
              <span class="slider-label">Edge Detail</span>
              <span class="slider-value">{animeGrade.edge.toFixed(2)}</span>
            </span>
            <input
              type="range"
              min="0.04"
              max="0.5"
              step="0.01"
              title="Lower catches finer detail — outlines more edges"
              style:--pct="{Math.round(((animeGrade.edge - 0.04) / 0.46) * 100)}%"
              bind:value={animeGrade.edge}
            />
          </label>
          <label class="slider">
            <span class="slider-meta">
              <span class="slider-label">Palette Pop</span>
              <span class="slider-value">
                {animeGrade.sat >= 0 ? '+' : ''}{Math.round(animeGrade.sat * 100)}%
              </span>
            </span>
            <input
              type="range"
              min="-1"
              max="1"
              step="0.01"
              title="−100% sketch grayscale · 0 neutral · +100% vivid anime"
              style:--pct="{Math.round(((animeGrade.sat + 1) / 2) * 100)}%"
              bind:value={animeGrade.sat}
            />
          </label>
          <label class="slider">
            <span class="slider-meta">
              <span class="slider-label">Hatch Shade</span>
              <span class="slider-value">{Math.round(animeGrade.hatch * 100)}%</span>
            </span>
            <input
              type="range"
              min="0"
              max="1"
              step="0.01"
              style:--pct="{Math.round(animeGrade.hatch * 100)}%"
              bind:value={animeGrade.hatch}
            />
          </label>
        </div>

        <div class="panel-divider" aria-hidden="true"></div>

        <p class="section-eyebrow">Backdrop</p>
        <div class="mask-grid" role="radiogroup" aria-label="Select an anime backdrop">
          {#each ANIME_SCENES as scene}
            <button
              type="button"
              role="radio"
              aria-checked={animeScene === scene.id}
              class={['chip', 'mask-chip', animeScene === scene.id && 'chip--active']}
              onclick={() => (animeScene = scene.id)}
            >
              <span class="mask-badge">{scene.badge}</span>
              <span>{scene.label}</span>
            </button>
          {/each}
        </div>
        {#if segmenterFailed}
          <p class="err-inline">
            Person segmentation model not found — drop <code class="inline-code"
              >selfie_segmenter.tflite</code
            > into <code class="inline-code">public/models/</code> to enable backdrops &amp; outline.
          </p>
        {:else if animeScene !== 'real' && !segmenterReady}
          <p class="err-inline">Loading person segmenter…</p>
        {/if}
      {:else if activeCategory === 'robot'}
        <div class="mask-grid" role="radiogroup" aria-label="Select a robot frame style">
          {#each ROBOT_CATALOG as preset}
            <button
              type="button"
              role="radio"
              aria-checked={activeRobotId === preset.id}
              class={['chip', 'mask-chip', activeRobotId === preset.id && 'chip--active']}
              onclick={() => selectRobot(preset.id)}
            >
              <span class="mask-badge">{preset.badge}</span>
              <span>{preset.shortName}</span>
            </button>
          {/each}
        </div>

        <div class="panel-divider" aria-hidden="true"></div>

        <div class="sliders">
          <label class="slider">
            <span class="slider-meta">
              <span class="slider-label">Panel Seams</span>
              <span class="slider-value">{Math.round(robotGrade.seam * 100)}%</span>
            </span>
            <input
              type="range"
              min="0"
              max="1"
              step="0.01"
              style:--pct="{Math.round(robotGrade.seam * 100)}%"
              bind:value={robotGrade.seam}
            />
          </label>
          <label class="slider">
            <span class="slider-meta">
              <span class="slider-label">Plate Bands</span>
              <span class="slider-value">{Math.round(robotGrade.plate * 100)}%</span>
            </span>
            <input
              type="range"
              min="0"
              max="1"
              step="0.01"
              style:--pct="{Math.round(robotGrade.plate * 100)}%"
              bind:value={robotGrade.plate}
            />
          </label>
          <label class="slider">
            <span class="slider-meta">
              <span class="slider-label">Scanlines</span>
              <span class="slider-value">{Math.round(robotGrade.scan * 100)}%</span>
            </span>
            <input
              type="range"
              min="0"
              max="1"
              step="0.01"
              style:--pct="{Math.round(robotGrade.scan * 100)}%"
              bind:value={robotGrade.scan}
            />
          </label>
          <label class="slider">
            <span class="slider-meta">
              <span class="slider-label">Emissive Glow</span>
              <span class="slider-value">{Math.round(robotGrade.glow * 100)}%</span>
            </span>
            <input
              type="range"
              min="0"
              max="1"
              step="0.01"
              style:--pct="{Math.round(robotGrade.glow * 100)}%"
              bind:value={robotGrade.glow}
            />
          </label>
          <label class="slider">
            <span class="slider-meta">
              <span class="slider-label">Alloy Tint</span>
              <span class="slider-value">
                {robotGrade.tint >= 0 ? '+' : ''}{Math.round(robotGrade.tint * 100)}%
              </span>
            </span>
            <input
              type="range"
              min="-1"
              max="1"
              step="0.01"
              title="−100% brass/rust · 0 neutral steel · +100% teal sci-fi"
              style:--pct="{Math.round(((robotGrade.tint + 1) / 2) * 100)}%"
              bind:value={robotGrade.tint}
            />
          </label>
          <label class="slider">
            <span class="slider-meta">
              <span class="slider-label">Edge Detail</span>
              <span class="slider-value">{robotGrade.edge.toFixed(2)}</span>
            </span>
            <input
              type="range"
              min="0.04"
              max="0.5"
              step="0.01"
              title="Lower catches finer detail — carves more seams"
              style:--pct="{Math.round(((robotGrade.edge - 0.04) / 0.46) * 100)}%"
              bind:value={robotGrade.edge}
            />
          </label>
        </div>

        <div class="panel-divider" aria-hidden="true"></div>

        <p class="section-eyebrow">Armor helm</p>
        <div class="mask-grid" role="radiogroup" aria-label="Select a mech helm">
          <button
            type="button"
            role="radio"
            aria-checked={!maskLayerOn}
            class={['chip', 'mask-chip', !maskLayerOn && 'chip--active']}
            onclick={() => (maskLayerOn = false)}
          >
            <span class="mask-badge">OFF</span>
            <span>No Helm</span>
          </button>
          {#each mechMasks as preset}
            <button
              type="button"
              role="radio"
              aria-checked={maskLayerOn && activeMaskId === preset.id}
              class={[
                'chip',
                'mask-chip',
                maskLayerOn && activeMaskId === preset.id && 'chip--active',
              ]}
              onclick={() => selectMech(preset.id)}
            >
              <span class="mask-badge">{preset.badge}</span>
              <span>{preset.shortName}</span>
            </button>
          {/each}
          {#if customGlbName}
            <button
              type="button"
              role="radio"
              aria-checked={maskLayerOn && activeMaskId === 'custom-glb'}
              class={[
                'chip',
                'mask-chip',
                maskLayerOn && activeMaskId === 'custom-glb' && 'chip--active',
              ]}
              onclick={() => selectMask('custom-glb')}
            >
              <span class="mask-badge">GLB</span>
              <span>{customGlbName.replace(/\.(glb|gltf)$/i, '').slice(0, 16)}</span>
            </button>
          {/if}
        </div>
        {#if maskUploadError}
          <p class="err-inline">{maskUploadError}</p>
        {/if}
      {:else}
        <div
          class="mask-grid"
          role="radiogroup"
          aria-label={`Select a ${activeCategoryMeta.label} preset`}
        >
          {#each categoryLooks as preset}
            <button
              type="button"
              role="radio"
              aria-checked={activeLookId === preset.id}
              class={['chip', 'mask-chip', activeLookId === preset.id && 'chip--active']}
              onclick={() => selectLook(preset.id)}
            >
              <span class="mask-badge">{preset.badge}</span>
              <span>{preset.shortName}</span>
            </button>
          {/each}
        </div>

        <div class="panel-divider" aria-hidden="true"></div>

        {#if activeCategoryMeta.sliders}
          <div class="sliders">
            {#each activeCategoryMeta.sliders as spec}
              {@render sliderRow(spec)}
            {/each}
          </div>
        {/if}
        {#if activeCategoryMeta.advancedSliders}
          <details class="finetune" bind:open={fineTuneOpen}>
            <summary class="finetune-summary">
              <span>Fine-tune</span>
              <span class="finetune-count">{activeCategoryMeta.advancedSliders.length} controls</span>
            </summary>
            <div class="sliders sliders--finetune">
              {#each activeCategoryMeta.advancedSliders as spec}
                {@render sliderRow(spec)}
              {/each}
            </div>
          </details>
        {/if}
      {/if}

      <div class="panel-divider" aria-hidden="true"></div>

      <div class="toggles">
        {#if activeCategory === 'mask'}
          <button
            type="button"
            class={['chip', autoMaskShape && 'chip--active']}
            aria-pressed={autoMaskShape}
            onclick={() => (autoMaskShape = !autoMaskShape)}
          >
            <span class="chip-dot" aria-hidden="true"></span>
            <span>Auto-Shape Fit</span>
          </button>
          <button
            type="button"
            class={['chip', maskLayerOn && 'chip--active']}
            aria-pressed={maskLayerOn}
            onclick={() => (maskLayerOn = !maskLayerOn)}
          >
            <span class="chip-dot" aria-hidden="true"></span>
            <span>{maskLayerOn ? 'Mask Visible' : 'Mask Hidden'}</span>
          </button>
        {:else}
          <button
            type="button"
            class={['chip', maskLayerOn && 'chip--active']}
            aria-pressed={maskLayerOn}
            onclick={() => {
              maskLayerOn = !maskLayerOn
              if (maskLayerOn) maskAuraOverlay.triggerEquip()
            }}
          >
            <span class="chip-dot" aria-hidden="true"></span>
            <span>{activeCategory === 'robot' ? 'Armor Helm Layer' : 'Layer 3D Mask'}</span>
          </button>
          {#if activeCategory === 'anime'}
            <button
              type="button"
              class={['chip', animeFaceClean && 'chip--active']}
              aria-pressed={animeFaceClean}
              onclick={() => (animeFaceClean = !animeFaceClean)}
              title="Blend the graded face back over the toon base so features stay readable"
            >
              <span class="chip-dot" aria-hidden="true"></span>
              <span>Keep Face Clean</span>
            </button>
            <button
              type="button"
              class={['chip', animeOutline && 'chip--active']}
              aria-pressed={animeOutline}
              onclick={() => (animeOutline = !animeOutline)}
              title="White rim-light ring around your silhouette — the sticker/cutout look"
            >
              <span class="chip-dot" aria-hidden="true"></span>
              <span>Subject Outline</span>
            </button>
          {:else if activeGroup === 'skin'}
          {#if activeCategory !== 'natural'}
            <button
              type="button"
              class={['chip', lookGrade.shield > 0.05 && 'chip--active']}
              aria-pressed={lookGrade.shield > 0.05}
              onclick={toggleShieldQuick}
            >
              <span class="chip-dot" aria-hidden="true"></span>
              <span>Outdoor Shield</span>
            </button>
          {/if}
          {#if activeLookPreset.lut}
            <button
              type="button"
              class={['chip', lutEnabled && 'chip--active']}
              aria-pressed={lutEnabled}
              onclick={() => (lutEnabled = !lutEnabled)}
              title="Toggle the filmic LUT color grade baked into this preset"
            >
              <span class="chip-dot" aria-hidden="true"></span>
              <span>Filmic LUT</span>
            </button>
          {/if}
          {#if activeCategory === 'beauty' || activeCategory === 'handsome'}
            <button
              type="button"
              class={['chip', makeupKit && 'chip--active']}
              aria-pressed={makeupKit}
              onclick={() => (makeupKit = !makeupKit)}
              title="Enable or disable the whole makeup layer (blush, lips, aegyo-sal, teeth)"
            >
              <span class="chip-dot" aria-hidden="true"></span>
              <span>Makeup Kit</span>
            </button>
            <button
              type="button"
              class={['chip', lookGrade.gloss > 0.05 && 'chip--active']}
              aria-pressed={lookGrade.gloss > 0.05}
              onclick={() => (lookGrade.gloss = lookGrade.gloss > 0.05 ? 0 : 0.4)}
              title="Specular sheen on cheekbones, nose tip & forehead"
            >
              <span class="chip-dot" aria-hidden="true"></span>
              <span>Glass Sheen</span>
            </button>
          {/if}
          {/if}
        {/if}

        <button
          type="button"
          class={['chip', compare && 'chip--active']}
          aria-pressed={compare}
          onclick={() => (compare = !compare)}
        >
          <span class="chip-dot" aria-hidden="true"></span>
          <span>Before / After split</span>
        </button>
        <button
          type="button"
          class={['chip', showMesh && 'chip--active']}
          aria-pressed={showMesh}
          onclick={() => (showMesh = !showMesh)}
        >
          <span class="chip-dot" aria-hidden="true"></span>
          <span>478 Mesh</span>
        </button>
        {#if status === 'running'}
          <button type="button" class="chip" onclick={captureSnapshot}>
            <span>Export PNG</span>
          </button>
          {#if effectiveMaskId === 'none' && lookGrade.shield > 0.05}
            <button type="button" class="chip" onclick={boostShield}>
              <span>Pulse scan</span>
            </button>
          {/if}
        {/if}
      </div>

      {#if activeGroup === 'skin'}
        <div class="panel-divider" aria-hidden="true"></div>

        <div class="adv-strip" aria-label="Live skin and lighting recommendations">
          {#each liveAdvice as a}
            <div class="adv-card adv-card--{a.level}">
              <span class="adv-k">{a.level}</span>
              <div class="adv-body">
                <p class="adv-title">{a.title}</p>
                <p class="adv-detail">{a.detail}</p>
              </div>
            </div>
          {/each}
        </div>

        <details class="guide">
          <summary class="guide-summary">
            <span>Healthy skin guide</span>
            <span class="finetune-count">{SKIN_GUIDE.length} topics</span>
          </summary>
          <div class="guide-grid">
            {#each SKIN_GUIDE as card}
              <article class="guide-card">
                <div class="guide-card-head">
                  <span class="guide-k">{card.k}</span>
                  <h3 class="guide-title">{card.title}</h3>
                </div>
                <p class="guide-body">{card.body}</p>
                <ul class="guide-steps">
                  {#each card.steps as step}
                    <li>{step}</li>
                  {/each}
                </ul>
              </article>
            {/each}
          </div>
          <p class="guide-disclaimer">
            Visual estimates from camera pixels — not a UV or medical measurement.
          </p>
        </details>
      {/if}
    {/snippet}

    <div class="studio-panel" role="region" aria-label="Face attribute categories and calibration">
      {@render studioControls()}
    </div>
  </section>

  {#if !focus}
  <section class="section section--divided" aria-labelledby="replay-section-title">
    <div class="section-head">
      <div>
        <div class="eyebrow-row">
          <p class="section-eyebrow">02 — Native pipeline</p>
          <span class="studio-code">Blood + C++</span>
        </div>
        <h2 id="replay-section-title" class="section-title">Native replay.</h2>
        <p class="section-desc">
          Render a detection report emitted by the native CLI
          <code class="inline-code">blood run -- frame.ppm &gt; report.json</code>.
        </p>
      </div>
    </div>

    <div class={['replay-stage', !replayActive && 'hidden']}>
      <canvas bind:this={replayCanvas}></canvas>
    </div>

    <div class="replay-bar">
      <button type="button" class="btn-primary" onclick={loadSample}>
        <span class="btn-label">Load bundled sample</span>
        <span class="btn-icon-well" aria-hidden="true">
          <svg
            class="btn-arrow btn-arrow--primary"
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.75"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <path d="M4.5 12h15M13.5 6l6 6-6 6"></path>
          </svg>
          <svg
            class="btn-arrow btn-arrow--secondary"
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.75"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <path d="M4.5 12h15M13.5 6l6 6-6 6"></path>
          </svg>
        </span>
      </button>

      <label class="pick">
        <span>Upload report.json</span>
        <input type="file" accept=".json,application/json" onchange={onReportFile} />
      </label>

      <label class="pick">
        <span>Upload image</span>
        <input type="file" accept="image/*" onchange={onImageFile} />
      </label>

      <div class="replay-stats" aria-live="polite">
        {#if replayActive}
          <span class="telemetry-item">
            <span class="telemetry-k">Detected</span>
            <span class="telemetry-v">{replayFaces} {replayFaces === 1 ? 'face' : 'faces'}</span>
          </span>
        {/if}
        {#if replayError}
          <span class="err-inline">{replayError}</span>
        {/if}
      </div>
    </div>
  </section>

  <section class="section section--divided" aria-labelledby="credits-section-title">
    <div class="section-head">
      <div>
        <div class="eyebrow-row">
          <p class="section-eyebrow">03 — Fan tribute &amp; credits</p>
          <span class="studio-code">Community Edition</span>
        </div>
        <h2 id="credits-section-title" class="section-title">Inspirations &amp; credits.</h2>
        <p class="section-desc">
          Built for anime mask fans to experiment locally in the browser — non-commercial fan
          tribute. All original series, characters, and official mask designs belong to their
          respective creators and rights holders.
        </p>
      </div>
    </div>

    <div class="credits-grid">
      {#each FAN_CREDITS as credit}
        <article class="credit-card">
          <div class="credit-meta">
            <h3 class="credit-title">{credit.title}</h3>
            <span class="credit-origin">{credit.origin}</span>
          </div>
          <p class="credit-role">{credit.role}</p>
          <p class="credit-note">{credit.note}</p>
          <a
            href={credit.url}
            target="_blank"
            rel="noopener noreferrer"
            class="footer-link credit-link"
          >
            <span>Visit reference</span>
            <svg
              width="13"
              height="13"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="1.85"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <path d="M7 17 17 7M8 7h9v9"></path>
            </svg>
          </a>
        </article>
      {/each}
    </div>
  </section>
  {/if}

  <footer class="studio-footer">
    <p class="footer-note">Facees · On-device vision lab · Zero telemetry</p>
    <div class="footer-links">
      <a
        href="https://github.com/Ikziriv/facees"
        target="_blank"
        rel="noopener noreferrer"
        class="footer-link"
        aria-label="Facees source on GitHub"
      >
        <svg
          width="14"
          height="14"
          viewBox="0 0 16 16"
          fill="currentColor"
          aria-hidden="true"
        >
          <path
            d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z"
          ></path>
        </svg>
        <span>Ikziriv/facees</span>
        <svg
          width="13"
          height="13"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.85"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="M7 17 17 7M8 7h9v9"></path>
        </svg>
      </a>
      <a
        href="https://ikziriv.com/"
        target="_blank"
        rel="noopener noreferrer"
        class="footer-link"
      >
        <img
          class="footer-logo"
          src={theme.resolved === 'dark' ? '/ikziriv-logo-white.webp' : '/ikziriv-logo-color.webp'}
          alt=""
          width="16"
          height="14"
          aria-hidden="true"
        />
        <span>ikziriv.com</span>
        <svg
          width="13"
          height="13"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.85"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="M7 17 17 7M8 7h9v9"></path>
        </svg>
      </a>
    </div>
  </footer>
</main>

<style>
  .studio {
    position: relative;
    z-index: 1;
    max-width: 76rem;
    margin-inline: auto;
    /* Landscape notches: the wider of fluid padding or the device safe-area inset */
    padding: clamp(5.75rem, 10vh, 8rem)
      max(clamp(1.25rem, 4vw, 3.5rem), env(safe-area-inset-right))
      clamp(3rem, 6vw, 5rem)
      max(clamp(1.25rem, 4vw, 3.5rem), env(safe-area-inset-left));
    display: flex;
    flex-direction: column;
    gap: clamp(3rem, 6vw, 5rem);
  }

  /* --- Editorial Hero (mirrors ikziriv.com JumbotronSection) --- */
  .hero {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    width: 100%;
  }

  .eyebrow-row {
    display: flex;
    align-items: center;
    gap: 1rem;
    flex-wrap: wrap;
  }

  .eyebrow,
  .section-eyebrow {
    margin: 0;
    display: inline-flex;
    align-items: center;
    gap: 0.85rem;
    font-size: var(--text-xs);
    font-weight: 500;
    color: var(--text-secondary);
    font-variant-numeric: tabular-nums;
  }

  .eyebrow::before {
    content: '';
    width: 2.25rem;
    height: 1px;
    background: currentColor;
    opacity: 0.65;
    flex: none;
  }

  .studio-code {
    font-family: var(--font-mono);
    font-size: 0.6875rem;
    font-weight: 500;
    font-variant-numeric: tabular-nums;
    color: var(--text-secondary);
    padding: 0.25rem 0.65rem;
    border: 1px solid var(--border-primary);
    border-radius: 9999px;
  }

  .hero-title {
    margin-block: clamp(1.4rem, 2.8vw, 2.25rem) clamp(1.75rem, 3.5vw, 2.75rem);
    font-family: var(--font-montserrat);
    font-size: var(--text-6xl);
    line-height: 0.96;
    font-weight: 900;
    letter-spacing: -0.03em;
    text-transform: uppercase;
    color: var(--text-primary);
  }

  .title-line {
    display: block;
  }

  .title-line--second {
    display: flex;
    align-items: baseline;
    gap: 0.18em;
    margin-top: 0.04em;
  }

  .ampersand {
    font-family: var(--font-serif-italic);
    font-style: italic;
    font-weight: 300;
    font-size: 1.15em;
    line-height: 0.78;
    letter-spacing: 0;
    text-transform: none;
    color: var(--text-secondary);
  }

  .period {
    color: var(--text-muted);
  }

  .hero-footer {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-end;
    justify-content: space-between;
    gap: 1.75rem 3rem;
    width: 100%;
    padding-top: clamp(1.5rem, 2.6vw, 2.25rem);
    border-top: 1px solid var(--border-primary);
  }

  .hero-copy {
    display: flex;
    flex-direction: column;
    gap: 1.1rem;
    max-width: 46ch;
  }

  .statement {
    margin: 0;
    font-family: var(--font-sans);
    font-size: var(--text-lg);
    line-height: 1.62;
    letter-spacing: -0.012em;
    font-feature-settings: 'cv02', 'cv03', 'cv04', 'cv11';
    color: var(--text-secondary);
    text-wrap: pretty;
  }

  .capabilities {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem 1.25rem;
    list-style: none;
    padding: 0;
    margin: 0;
  }

  .capabilities li {
    display: inline-flex;
    align-items: center;
    gap: 1.25rem;
    font-size: var(--text-xs);
    font-weight: 500;
    color: var(--text-secondary);
  }

  .capabilities li:not(:last-child)::after {
    content: '';
    width: 3px;
    height: 3px;
    border-radius: 9999px;
    background: var(--text-secondary);
    opacity: 0.55;
  }

  .hero-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.75rem;
  }

  /* --- Ikziriv Monochrome Studio Pills (.btn-primary / .btn-secondary) --- */
  .btn-primary {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: space-between;
    gap: 1.15rem;
    min-height: 3.125rem;
    padding: 0.3125rem 0.3125rem 0.3125rem 1.375rem;
    border-radius: 9999px;
    border: 1px solid #09090b;
    background-color: #09090b;
    color: #ffffff;
    font-family: var(--font-sans);
    font-size: 0.75rem;
    font-weight: 500;
    white-space: nowrap;
    cursor: pointer;
    box-shadow: var(--shadow-pill);
    transition:
      transform 220ms var(--ease-smooth),
      box-shadow 260ms var(--ease-smooth),
      background-color 200ms ease,
      border-color 200ms ease;
  }

  :global(.dark) .btn-primary {
    border-color: #ffffff;
    background-color: #ffffff;
    color: #09090b;
  }

  @media (hover: hover) {
    .btn-primary:hover:not(:disabled) {
      transform: translateY(-2px);
    }
  }

  .btn-primary:active:not(:disabled) {
    transform: scale(0.98);
  }

  .btn-primary:disabled,
  .btn-secondary:disabled {
    opacity: 0.35;
    cursor: not-allowed;
  }

  .btn-icon-well {
    position: relative;
    flex: none;
    display: grid;
    place-items: center;
    width: 2.375rem;
    height: 2.375rem;
    border-radius: 9999px;
    overflow: hidden;
    background-color: #ffffff;
    color: #09090b;
    transition: transform 260ms var(--ease-expo-out);
  }

  :global(.dark) .btn-icon-well {
    background-color: #09090b;
    color: #ffffff;
  }

  .btn-arrow {
    grid-area: 1 / 1;
    display: block;
    transition:
      transform 340ms var(--ease-expo-out),
      opacity 220ms ease;
  }

  .btn-arrow--primary {
    opacity: 1;
    transform: translateX(0);
  }

  .btn-arrow--secondary {
    opacity: 0;
    transform: translateX(-220%);
  }

  @media (hover: hover) {
    .btn-primary:hover:not(:disabled) .btn-arrow--primary {
      opacity: 0;
      transform: translateX(220%);
    }

    .btn-primary:hover:not(:disabled) .btn-arrow--secondary {
      opacity: 1;
      transform: translateX(0);
    }
  }

  .btn-secondary {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.6rem;
    min-height: 3.125rem;
    padding: 0.5rem 1.4rem;
    border-radius: 9999px;
    border: 1px solid #d4d4d8;
    background-color: #f4f4f5;
    color: #18181b;
    font-family: var(--font-sans);
    font-size: 0.75rem;
    font-weight: 500;
    white-space: nowrap;
    cursor: pointer;
    transition:
      transform 220ms var(--ease-smooth),
      border-color 200ms ease,
      background-color 200ms ease,
      color 200ms ease;
  }

  :global(.dark) .btn-secondary {
    border-color: #27272a;
    background-color: #18181b;
    color: #f4f4f5;
  }

  @media (hover: hover) {
    .btn-secondary:hover:not(:disabled) {
      transform: translateY(-2px);
      border-color: var(--border-strong);
    }
  }

  .btn-secondary:active:not(:disabled) {
    transform: scale(0.98);
  }

  .btn-diagonal {
    flex: none;
    color: var(--text-secondary);
    transition: transform 240ms var(--ease-smooth);
  }

  .btn-secondary:hover:not(:disabled) .btn-diagonal {
    transform: translate(2px, -2px);
  }

  /* --- Sections --- */
  .section {
    display: flex;
    flex-direction: column;
    gap: 1.5rem;
  }

  .section--divided {
    padding-top: clamp(2.5rem, 5vw, 4rem);
    border-top: 1px solid var(--border-primary);
  }

  .section-head {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-end;
    justify-content: space-between;
    gap: 1rem 2rem;
  }

  .section-title {
    margin-top: 0.45rem;
    font-family: var(--font-montserrat);
    font-size: var(--text-3xl);
    font-weight: 800;
    letter-spacing: -0.025em;
  }

  .section-desc {
    margin: 0.6rem 0 0;
    color: var(--text-secondary);
    font-size: var(--text-sm);
    max-width: 60ch;
  }

  /* --- Focus/session mode: the studio owns the viewport --- */
  .studio--focus {
    /* Clear the 4rem fixed header + its safe-area inset, nothing more */
    padding-top: max(4.5rem, calc(4rem + env(safe-area-inset-top)));
  }

  .studio--focus .section-head {
    min-height: 2rem;
    justify-content: flex-end;
  }

  /* Eyebrow + title repeat what the header already says — keep telemetry only */
  .studio--focus .section-head > div:first-child {
    display: none;
  }

  .studio--focus .stage {
    max-height: 82vh;
    max-height: 82dvh;
  }

  .inline-code {
    font-family: var(--font-mono);
    font-size: 0.82em;
    padding: 0.15rem 0.5rem;
    border-radius: 0.45rem;
    border: 1px solid var(--border-primary);
    background: var(--bg-secondary);
    color: var(--text-primary);
  }

  /* --- Telemetry Strip --- */
  .telemetry {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
  }

  .telemetry-item {
    display: inline-flex;
    align-items: center;
    gap: 0.45rem;
    padding: 0.35rem 0.75rem;
    border-radius: 9999px;
    border: 1px solid var(--border-primary);
    background: var(--bg-surface-subtle);
    font-family: var(--font-mono);
    font-size: 0.72rem;
    font-variant-numeric: tabular-nums;
  }

  .telemetry-k {
    color: var(--text-muted);
  }

  .telemetry-v {
    color: var(--text-primary);
    font-weight: 500;
  }

  .telemetry-item--shield {
    border-color: color-mix(in srgb, var(--accent-teal) 45%, var(--border-primary));
    background: var(--accent-teal-soft);
  }

  .telemetry-item--mask {
    border-color: color-mix(in srgb, var(--accent-danger) 45%, var(--border-primary));
    background: color-mix(in srgb, var(--accent-danger) 12%, transparent);
  }

  .telemetry-item--look {
    border-color: color-mix(in srgb, var(--accent-teal) 40%, var(--border-primary));
    background: var(--accent-teal-soft);
  }

  .telemetry-dot {
    width: 0.45rem;
    height: 0.45rem;
    border-radius: 9999px;
    background: var(--accent-teal);
  }

  .telemetry-dot--mask {
    background: var(--accent-danger);
  }

  /* --- Stage Frame --- */
  .stage-shell {
    display: flex;
    flex-direction: column;
    gap: 0.875rem;
  }

  .stage-pinned-placeholder {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
    padding: 1.15rem 1.35rem;
    border-radius: var(--bento-radius);
    border: 1px dashed var(--border-strong);
    background: var(--bg-surface-subtle);
  }

  .stage-pinned-meta {
    display: flex;
    align-items: center;
    gap: 0.85rem;
  }

  .stage-pinned-title {
    margin: 0;
    font-family: var(--font-montserrat);
    font-size: var(--text-md);
    font-weight: 700;
    color: var(--text-primary);
  }

  .stage-pinned-sub {
    margin: 0.2rem 0 0;
    font-size: var(--text-xs);
    color: var(--text-secondary);
  }

  .stage-pinned-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
  }

  .stage {
    position: relative;
    /* Fill the content column edge-to-edge — same width as .studio-panel below.
       Height cap keeps ultrawide monitors from a giant frame; canvases
       cover-crop inside so the frame stays full instead of letterboxing. */
    width: 100%;
    aspect-ratio: var(--aspect, 1.777);
    max-height: 76vh;
    max-height: 76dvh;
    margin-inline: auto;
    border-radius: var(--bento-radius);
    overflow: hidden;
    background: #09090b;
    border: 1px solid var(--border-primary);
    box-shadow: var(--shadow-premium);
    /* Lets the hero ⇄ studio view transition morph the frame's position/size */
    view-transition-name: studio-stage;
    /* Vertical swipes scroll the page over the stage; pinch/double-tap zoom stay
       blocked so the live frame is not disturbed. The split scrubber is a native
       range input and keeps its own horizontal gesture. */
    touch-action: pan-y;
  }

  .stage--thumbnail {
    position: fixed;
    right: max(1.25rem, env(safe-area-inset-right));
    bottom: max(1.25rem, env(safe-area-inset-bottom));
    z-index: 60;
    width: clamp(200px, 24vw, 310px);
    aspect-ratio: var(--aspect, 1.777);
    margin: 0;
    border-radius: 1.2rem;
    border-color: color-mix(in srgb, var(--accent-teal) 45%, var(--border-strong));
    box-shadow:
      0 22px 50px -12px rgba(0, 0, 0, 0.55),
      0 0 0 1px rgba(20, 184, 166, 0.18);
  }

  .stage--fullscreen,
  .stage:fullscreen {
    position: fixed;
    inset: 0;
    z-index: 1000;
    width: 100vw;
    height: 100vh;
    height: 100dvh;
    max-width: none;
    max-height: none;
    aspect-ratio: auto;
    margin: 0;
    border: 0;
    border-radius: 0;
    background: #000;
    box-shadow: none;
    display: grid;
    place-items: center;
  }

  .stage-canvas-frame {
    position: relative;
    width: 100%;
    height: 100%;
  }

  .stage--fullscreen .stage-canvas-frame,
  .stage:fullscreen .stage-canvas-frame {
    width: min(100vw, calc(100vh * var(--aspect, 1.777)));
    width: min(100vw, calc(100dvh * var(--aspect, 1.777)));
    height: min(100vh, calc(100vw / var(--aspect, 1.777)));
    height: min(100dvh, calc(100vw / var(--aspect, 1.777)));
  }

  /* Notched devices: keep stage chrome clear of the status bar & home indicator */
  .stage--fullscreen .stage-badges,
  .stage:fullscreen .stage-badges {
    top: max(1rem, env(safe-area-inset-top));
    left: max(1rem, env(safe-area-inset-left));
  }

  .stage--fullscreen .stage-controls,
  .stage:fullscreen .stage-controls {
    top: max(1rem, env(safe-area-inset-top));
    right: max(1rem, env(safe-area-inset-right));
  }

  /* Fullscreen zones: insight moves up under the badges so the bottom
     band belongs to the control dock alone — no stacking on phones */
  .stage--fullscreen .stage-insight,
  .stage:fullscreen .stage-insight {
    top: calc(max(1rem, env(safe-area-inset-top)) + 2.5rem);
    bottom: auto;
  }

  .stage-badges {
    position: absolute;
    top: 1rem;
    left: 1rem;
    z-index: 3;
    display: flex;
    align-items: center;
    gap: 0.45rem;
    pointer-events: none;
  }

  .stage--thumbnail .stage-badges {
    top: 0.6rem;
    left: 0.6rem;
  }

  .stage-badge {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    padding: 0.3rem 0.75rem;
    border-radius: 9999px;
    background: rgba(9, 9, 11, 0.72);
    backdrop-filter: blur(12px);
    -webkit-backdrop-filter: blur(12px);
    border: 1px solid rgba(255, 255, 255, 0.14);
    color: #f4f4f5;
    font-family: var(--font-sans);
    font-size: 0.6875rem;
    font-weight: 500;
  }

  .stage-badge--live {
    padding: 0.22rem 0.55rem;
    font-size: 0.65rem;
  }

  .stage-badge--muted {
    font-family: var(--font-mono);
    color: #a1a1aa;
  }

  .stage-controls {
    position: absolute;
    top: 1rem;
    right: 1rem;
    z-index: 4;
    display: flex;
    align-items: center;
    gap: 0.35rem;
  }

  .stage--thumbnail .stage-controls {
    top: 0.55rem;
    right: 0.55rem;
    gap: 0.3rem;
  }

  .stage-icon-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 2.15rem;
    height: 2.15rem;
    border-radius: 9999px;
    border: 1px solid rgba(255, 255, 255, 0.16);
    background: rgba(9, 9, 11, 0.72);
    backdrop-filter: blur(12px);
    -webkit-backdrop-filter: blur(12px);
    color: #f4f4f5;
    cursor: pointer;
    transition:
      transform 180ms var(--ease-smooth),
      border-color 180ms ease,
      background-color 180ms ease;
  }

  .stage--thumbnail .stage-icon-btn {
    width: 1.85rem;
    height: 1.85rem;
  }

  @media (hover: hover) {
    .stage-icon-btn:hover {
      border-color: rgba(20, 184, 166, 0.75);
      background: rgba(9, 9, 11, 0.9);
      transform: scale(1.06);
    }
  }

  .stage-icon-btn:active {
    transform: scale(0.95);
  }

  .fs-widget {
    position: absolute;
    bottom: max(1.25rem, env(safe-area-inset-bottom));
    left: 50%;
    transform: translateX(-50%);
    z-index: 5;
    display: flex;
    flex-direction: column;
    align-items: center;
    width: min(46rem, calc(100% - 2rem));
    pointer-events: none;
  }

  .fs-widget-fab {
    pointer-events: auto;
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    min-height: 2.75rem;
    padding: 0.55rem 1.15rem;
    border-radius: 9999px;
    border: 1px solid rgba(255, 255, 255, 0.16);
    background: rgba(9, 9, 11, 0.78);
    backdrop-filter: blur(16px);
    -webkit-backdrop-filter: blur(16px);
    color: #e4e4e7;
    font-family: var(--font-sans);
    font-size: 0.75rem;
    font-weight: 500;
    letter-spacing: 0.04em;
    cursor: pointer;
    transition:
      border-color 160ms ease,
      color 160ms ease,
      transform 180ms var(--ease-smooth);
  }

  @media (hover: hover) {
    .fs-widget-fab:hover {
      border-color: rgba(20, 184, 166, 0.65);
      color: #fff;
      transform: translateY(-2px);
    }
  }

  .fs-widget-panel {
    pointer-events: auto;
    display: flex;
    flex-direction: column;
    width: 100%;
    max-height: min(64vh, 32rem);
    max-height: min(64dvh, 32rem);
    border-radius: 1.4rem;
    border: 1px solid rgba(255, 255, 255, 0.14);
    background: rgba(9, 9, 11, 0.72);
    backdrop-filter: blur(20px) saturate(1.15);
    -webkit-backdrop-filter: blur(20px) saturate(1.15);
    box-shadow: 0 24px 60px rgba(0, 0, 0, 0.5);
    overflow: hidden;
    animation: fsWidgetIn 320ms var(--ease-smooth);
  }

  @keyframes fsWidgetIn {
    from {
      opacity: 0;
      transform: translateY(12px);
    }
    to {
      opacity: 1;
      transform: none;
    }
  }

  .fs-widget-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
    padding: 0.6rem 0.9rem;
    border-bottom: 1px solid rgba(255, 255, 255, 0.09);
  }

  .fs-widget-meta {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    flex-wrap: wrap;
    min-width: 0;
  }

  .fs-widget-quick {
    display: flex;
    align-items: center;
    gap: 0.3rem;
    flex-shrink: 0;
  }

  .fs-widget-collapse {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 2rem;
    height: 2rem;
    border-radius: 9999px;
    border: 1px solid rgba(255, 255, 255, 0.14);
    background: transparent;
    color: #a1a1aa;
    cursor: pointer;
    transition:
      border-color 160ms ease,
      color 160ms ease;
  }

  .fs-widget-collapse:hover {
    border-color: rgba(255, 255, 255, 0.35);
    color: #fff;
  }

  .fs-widget-body {
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: 0.9rem 1rem 1.05rem;
  }

  /* Compact deck inside the fullscreen dock: hide long copy, tighten controls */
  .fs-widget-body .mask-desc,
  .fs-widget-body .studio-code {
    display: none;
  }

  .fs-widget-body .attr-top,
  .fs-widget-body .mask-head {
    margin-bottom: 0.7rem;
  }

  .fs-widget-body .chip {
    min-height: 2.5rem;
    font-size: 0.72rem;
  }

  .fs-widget-body .sliders {
    gap: 0.8rem;
  }

  .fs-widget-body .slider {
    padding: 0.55rem 0.7rem;
  }

  /* (phone rules consolidated into the canonical 640px block at the bottom) */

  .fs-pill {
    padding: 0.45rem 0.95rem;
    border-radius: 9999px;
    border: 1px solid transparent;
    background: transparent;
    color: #e4e4e7;
    font-family: var(--font-sans);
    font-size: 0.75rem;
    font-weight: 500;
    cursor: pointer;
    transition:
      background-color 160ms ease,
      border-color 160ms ease,
      color 160ms ease;
  }

  .fs-pill:hover {
    background: rgba(255, 255, 255, 0.1);
    color: #fff;
  }

  .fs-pill--active {
    background: rgba(20, 184, 166, 0.22);
    border-color: rgba(20, 184, 166, 0.65);
    color: #2dd4bf;
  }

  .fs-pill--danger {
    color: #fda4af;
  }

  .fs-pill--danger:hover {
    background: rgba(244, 63, 94, 0.2);
    color: #fff;
  }

  /* (phone rules consolidated into the canonical 640px block at the bottom) */

  .split-scrubber {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    margin: 0;
    opacity: 0;
    cursor: ew-resize;
    z-index: 2;
  }

  .src-video {
    position: absolute;
    width: 1px;
    height: 1px;
    opacity: 0;
    pointer-events: none;
  }

  .layer {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    /* Cover-crop keeps the frame full when .stage hits its 76dvh height cap;
       identical to contain whenever the box matches the source aspect */
    object-fit: cover;
    pointer-events: none;
  }

  .mirror-x {
    transform: scaleX(-1);
  }

  .veil {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 0.5rem;
    padding: 2rem;
    text-align: center;
    background:
      radial-gradient(circle at 50% 30%, rgba(20, 184, 166, 0.08), transparent 60%),
      #09090b;
    color: #f4f4f5;
  }

  .veil-dot {
    width: 0.6rem;
    height: 0.6rem;
    border-radius: 9999px;
    background: var(--accent-teal);
    margin-bottom: 0.25rem;
  }

  .veil-dot--pulse {
    animation: pulse-dot 1.6s ease-in-out infinite;
  }

  @keyframes pulse-dot {
    0%,
    100% {
      opacity: 1;
      transform: scale(1);
    }
    50% {
      opacity: 0.4;
      transform: scale(0.8);
    }
  }

  .veil-title {
    margin: 0;
    font-family: var(--font-montserrat);
    font-size: var(--text-xl);
    font-weight: 700;
    letter-spacing: -0.02em;
    color: #f4f4f5;
  }

  .veil-sub {
    margin: 0;
    max-width: 42ch;
    font-size: var(--text-sm);
    color: #a1a1aa;
  }

  .veil-err {
    margin: 0;
    max-width: 46ch;
    font-size: var(--text-sm);
    color: var(--accent-danger);
  }

  .veil-actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 0.75rem;
    margin-top: 1rem;
  }

  .expressions-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.6rem;
    padding-inline: 0.25rem;
  }

  .expressions-label {
    font-size: var(--text-xs);
    font-weight: 500;
    color: var(--text-muted);
  }

  .expressions-list {
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem;
  }

  .expr-pill {
    padding: 0.25rem 0.65rem;
    border-radius: 9999px;
    border: 1px solid var(--border-primary);
    background: var(--bg-surface-subtle);
    font-family: var(--font-mono);
    font-size: 0.7rem;
    color: var(--text-secondary);
    text-transform: capitalize;
  }

  /* --- Glassmorphic Control Deck (.bento-card spirit) --- */
  .studio-panel {
    border-radius: var(--bento-radius);
    border: 1px solid var(--border-primary);
    background: var(--bg-surface);
    backdrop-filter: blur(20px);
    -webkit-backdrop-filter: blur(20px);
    padding: clamp(1.25rem, 2.5vw, 1.75rem);
    display: flex;
    flex-direction: column;
    gap: 1.25rem;
    transition:
      background-color 300ms ease,
      border-color 300ms ease;
  }

  .sliders {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 220px), 1fr));
    gap: 1.25rem 1.75rem;
  }

  .slider {
    display: flex;
    flex-direction: column;
    gap: 0.6rem;
  }

  .slider-meta {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 0.5rem;
  }

  .slider-label {
    font-size: var(--text-sm);
    font-weight: 500;
    color: var(--text-secondary);
  }

  .slider-value {
    font-family: var(--font-mono);
    font-size: var(--text-xs);
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    color: var(--text-primary);
  }

  .slider input[type='range'] {
    -webkit-appearance: none;
    appearance: none;
    width: 100%;
    height: 1.75rem;
    margin: 0;
    background: transparent;
    cursor: pointer;
  }

  .slider input[type='range']::-webkit-slider-runnable-track {
    height: 4px;
    border-radius: 9999px;
    background: linear-gradient(
      to right,
      var(--accent-teal) 0%,
      var(--accent-teal) var(--pct, 50%),
      var(--border-primary) var(--pct, 50%),
      var(--border-primary) 100%
    );
  }

  .slider input[type='range']::-webkit-slider-thumb {
    -webkit-appearance: none;
    appearance: none;
    width: 16px;
    height: 16px;
    margin-top: -6px;
    border-radius: 9999px;
    background: var(--text-primary);
    border: 2px solid var(--bg-primary);
    box-shadow: 0 1px 4px rgba(0, 0, 0, 0.3);
    transition: transform 180ms var(--ease-smooth);
  }

  .slider input[type='range']:hover::-webkit-slider-thumb {
    transform: scale(1.15);
  }

  .slider input[type='range']::-moz-range-track {
    height: 4px;
    border-radius: 9999px;
    background: var(--border-primary);
  }

  .slider input[type='range']::-moz-range-progress {
    height: 4px;
    border-radius: 9999px;
    background: var(--accent-teal);
  }

  .slider input[type='range']::-moz-range-thumb {
    width: 16px;
    height: 16px;
    border-radius: 9999px;
    background: var(--text-primary);
    border: 2px solid var(--bg-primary);
    box-shadow: 0 1px 4px rgba(0, 0, 0, 0.3);
  }

  .panel-divider {
    height: 1px;
    background: var(--border-secondary);
  }

  .toggles {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.625rem;
  }

  .chip {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    min-height: 2.75rem;
    padding: 0.45rem 1.05rem;
    border-radius: 9999px;
    border: 1px solid var(--border-primary);
    background: var(--bg-surface-subtle);
    color: var(--text-secondary);
    font-family: var(--font-sans);
    font-size: var(--text-xs);
    font-weight: 500;
    cursor: pointer;
    transition:
      background-color 200ms ease,
      border-color 200ms ease,
      color 200ms ease,
      transform 200ms var(--ease-smooth);
  }

  .chip:hover {
    border-color: var(--border-strong);
    color: var(--text-primary);
  }

  .chip:active {
    transform: scale(0.98);
  }

  .chip-dot {
    width: 0.4rem;
    height: 0.4rem;
    border-radius: 9999px;
    background: var(--text-muted);
    transition: background-color 200ms ease;
  }

  .chip--active {
    background: var(--text-primary);
    border-color: var(--text-primary);
    color: var(--bg-primary);
  }

  .chip--active:hover {
    color: var(--bg-primary);
  }

  .chip--active .chip-dot {
    background: var(--accent-teal);
  }

  /* --- Unified 4-Category Face Attributes Deck --- */
  .attr-top {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem 1rem;
  }

  .category-tabs {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.35rem;
    padding: 0.3rem;
    border-radius: 9999px;
    border: 1px solid var(--border-primary);
    background: var(--bg-surface-subtle);
  }

  .category-tab {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    min-height: 2.5rem;
    padding: 0.4rem 1rem;
    border-radius: 9999px;
    border: 1px solid transparent;
    background: transparent;
    color: var(--text-secondary);
    font-family: var(--font-sans);
    font-size: var(--text-xs);
    font-weight: 600;
    cursor: pointer;
    transition:
      background-color 200ms ease,
      color 200ms ease,
      border-color 200ms ease,
      transform 200ms var(--ease-smooth);
  }

  .category-tab:hover {
    color: var(--text-primary);
  }

  .category-tab:active {
    transform: scale(0.98);
  }

  .category-code {
    font-family: var(--font-mono);
    font-size: 0.6rem;
    font-weight: 500;
    letter-spacing: 0.04em;
    opacity: 0.68;
  }

  .category-tab--active {
    background: var(--text-primary);
    color: var(--bg-primary);
    box-shadow: var(--shadow-pill);
  }

  .category-tab--active:hover {
    color: var(--bg-primary);
  }

  .category-tab--active .category-code {
    opacity: 0.78;
  }

  @media (max-width: 640px) {
    .category-tabs {
      width: 100%;
      border-radius: 1.25rem;
    }

    .category-tab {
      flex: 1 1 auto;
      justify-content: center;
    }

    .category-code {
      display: none;
    }
  }

  /* --- Studio section tabs (Skin / Mask grouping) --- */
  .section-tabs {
    display: flex;
    align-items: center;
    gap: 0.35rem;
    flex: 1 1 auto;
    min-width: 0;
    padding: 0.3rem;
    border-radius: 9999px;
    border: 1px solid var(--border-primary);
    background: var(--bg-surface-subtle);
    /* Four studio tabs outgrow narrow columns — scroll inside the pill
       instead of widening the page */
    overflow-x: auto;
    scrollbar-width: none;
    -ms-overflow-style: none;
  }

  .section-tabs::-webkit-scrollbar {
    display: none;
  }

  .section-tab {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    flex: none;
    min-height: 2.5rem;
    padding: 0.4rem 1.15rem;
    border-radius: 9999px;
    border: 1px solid transparent;
    background: transparent;
    color: var(--text-secondary);
    font-family: var(--font-sans);
    font-size: var(--text-xs);
    font-weight: 700;
    letter-spacing: 0.02em;
    cursor: pointer;
    transition:
      background-color 200ms ease,
      color 200ms ease,
      transform 200ms var(--ease-smooth);
  }

  .section-tab:hover {
    color: var(--text-primary);
  }

  .section-tab:active {
    transform: scale(0.98);
  }

  .section-tab--active {
    background: var(--accent-primary, #14b8a6);
    color: var(--bg-primary);
    box-shadow: var(--shadow-pill);
  }

  /* --- On-stage skin insight HUD --- */
  .stage-insight {
    position: absolute;
    left: max(0.85rem, env(safe-area-inset-left));
    bottom: max(0.85rem, env(safe-area-inset-bottom));
    z-index: 20;
    display: flex;
    align-items: flex-end;
    gap: 0.6rem;
    pointer-events: none;
  }

  .insight-card {
    display: flex;
    align-items: center;
    gap: 0.65rem;
    max-width: min(300px, 46vw);
    padding: 0.6rem 0.75rem;
    border-radius: 0.85rem;
    border: 1px solid rgba(255, 255, 255, 0.14);
    border-left-width: 3px;
    background: rgba(10, 14, 18, 0.62);
    -webkit-backdrop-filter: blur(14px);
    backdrop-filter: blur(14px);
    box-shadow: 0 8px 28px rgba(0, 0, 0, 0.35);
    color: #e8edf2;
    font-family: var(--font-sans);
    text-align: left;
    cursor: pointer;
    pointer-events: auto;
    transition:
      border-color 240ms ease,
      background-color 240ms ease,
      transform 200ms var(--ease-smooth);
  }

  .insight-card:hover {
    background: rgba(14, 19, 24, 0.72);
  }

  .insight-card:active {
    transform: scale(0.985);
  }

  .stage-insight--warn .insight-card {
    border-left-color: #f59e0b;
  }

  .stage-insight--tip .insight-card {
    border-left-color: #14b8a6;
  }

  .stage-insight--ok .insight-card {
    border-left-color: #34d399;
  }

  .insight-swap {
    display: flex;
    align-items: flex-start;
    gap: 0.55rem;
    min-width: 0;
    animation: insight-in 260ms var(--ease-smooth) both;
  }

  @keyframes insight-in {
    from {
      opacity: 0;
      transform: translateY(5px);
    }
    to {
      opacity: 1;
      transform: none;
    }
  }

  .insight-dot {
    flex: none;
    width: 7px;
    height: 7px;
    border-radius: 50%;
    margin-top: 4px;
    background: currentColor;
  }

  .stage-insight--warn .insight-dot {
    color: #f59e0b;
  }

  .stage-insight--tip .insight-dot {
    color: #14b8a6;
  }

  .stage-insight--ok .insight-dot {
    color: #34d399;
  }

  .insight-text {
    display: flex;
    flex-direction: column;
    gap: 0.15rem;
    min-width: 0;
  }

  .insight-title {
    font-size: 0.68rem;
    font-weight: 700;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: #f2f5f8;
  }

  .insight-detail {
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
    font-size: 0.68rem;
    line-height: 1.4;
    color: rgba(232, 237, 242, 0.72);
  }

  .insight-pips {
    display: flex;
    flex-direction: column;
    gap: 3px;
    align-self: center;
    flex: none;
  }

  .insight-pip {
    width: 4px;
    height: 4px;
    border-radius: 50%;
    background: rgba(255, 255, 255, 0.28);
  }

  .insight-pip--on {
    background: #f2f5f8;
  }

  .insight-ring {
    position: relative;
    flex: none;
    width: 52px;
    height: 52px;
    border-radius: 50%;
    background: rgba(10, 14, 18, 0.62);
    -webkit-backdrop-filter: blur(14px);
    backdrop-filter: blur(14px);
    border: 1px solid rgba(255, 255, 255, 0.14);
    display: grid;
    place-items: center;
    pointer-events: auto;
  }

  .insight-ring svg {
    position: absolute;
    inset: 3px;
    width: calc(100% - 6px);
    height: calc(100% - 6px);
    transform: rotate(-90deg);
  }

  .ring-track {
    fill: none;
    stroke: rgba(255, 255, 255, 0.14);
    stroke-width: 2.4;
  }

  .ring-fill {
    fill: none;
    stroke: #14b8a6;
    stroke-width: 2.4;
    stroke-linecap: round;
    stroke-dasharray: 100;
    transition: stroke-dashoffset 600ms ease;
  }

  .stage-insight--warn .ring-fill {
    stroke: #f59e0b;
  }

  .stage-insight--ok .ring-fill {
    stroke: #34d399;
  }

  .ring-v {
    font-family: var(--font-mono);
    font-size: 0.78rem;
    font-weight: 700;
    color: #f2f5f8;
    line-height: 1;
    margin-top: -2px;
  }

  .ring-k {
    position: absolute;
    top: calc(100% + 4px);
    left: 50%;
    transform: translateX(-50%);
    font-family: var(--font-mono);
    font-size: 0.52rem;
    font-weight: 600;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: rgba(232, 237, 242, 0.6);
    white-space: nowrap;
  }

  .stage--thumbnail .stage-insight {
    left: 0.5rem;
    bottom: 0.5rem;
  }

  .stage--thumbnail .insight-ring {
    width: 40px;
    height: 40px;
  }

  .stage--thumbnail .ring-v {
    font-size: 0.62rem;
  }

  .stage--thumbnail .ring-k {
    display: none;
  }

  @media (prefers-reduced-motion: reduce) {
    .insight-swap {
      animation: none;
    }

    .ring-fill {
      transition: none;
    }
  }

  /* --- Fine-tune collapsible slider group --- */
  .finetune,
  .guide {
    margin-top: 0.75rem;
    border: 1px solid var(--border-primary);
    border-radius: 0.9rem;
    background: var(--bg-surface-subtle);
    overflow: hidden;
  }

  .finetune-summary,
  .guide-summary {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0.7rem 0.9rem;
    font-family: var(--font-sans);
    font-size: var(--text-xs);
    font-weight: 700;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: var(--text-secondary);
    cursor: pointer;
    list-style: none;
    user-select: none;
  }

  .finetune-summary::-webkit-details-marker,
  .guide-summary::-webkit-details-marker {
    display: none;
  }

  .finetune-summary:hover,
  .guide-summary:hover {
    color: var(--text-primary);
  }

  .finetune-count {
    font-family: var(--font-mono);
    font-size: 0.6rem;
    font-weight: 500;
    letter-spacing: 0.06em;
    opacity: 0.65;
    text-transform: none;
  }

  .sliders--finetune {
    padding: 0 0.9rem 0.9rem;
  }

  /* --- Live advice strip --- */
  .adv-strip {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
    gap: 0.6rem;
  }

  .adv-card {
    display: flex;
    gap: 0.6rem;
    padding: 0.65rem 0.75rem;
    border-radius: 0.75rem;
    border: 1px solid var(--border-primary);
    border-left-width: 3px;
    background: var(--bg-surface-subtle);
  }

  .adv-card--warn {
    border-left-color: #f59e0b;
  }

  .adv-card--tip {
    border-left-color: var(--accent-primary, #14b8a6);
  }

  .adv-card--ok {
    border-left-color: #34d399;
  }

  .adv-k {
    font-family: var(--font-mono);
    font-size: 0.58rem;
    font-weight: 600;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    padding-top: 0.15rem;
    color: var(--text-tertiary);
  }

  .adv-card--warn .adv-k {
    color: #f59e0b;
  }

  .adv-card--tip .adv-k {
    color: var(--accent-primary, #14b8a6);
  }

  .adv-card--ok .adv-k {
    color: #34d399;
  }

  .adv-title {
    font-size: var(--text-xs);
    font-weight: 700;
    color: var(--text-primary);
    margin: 0 0 0.15rem;
  }

  .adv-detail {
    font-size: 0.72rem;
    line-height: 1.45;
    color: var(--text-secondary);
    margin: 0;
  }

  /* --- Healthy skin guide --- */
  .guide-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(230px, 1fr));
    gap: 0.6rem;
    padding: 0 0.9rem;
  }

  .guide-card {
    padding: 0.75rem 0.8rem;
    border-radius: 0.75rem;
    border: 1px solid var(--border-primary);
    background: var(--bg-primary);
  }

  .guide-card-head {
    display: flex;
    align-items: center;
    gap: 0.55rem;
    margin-bottom: 0.45rem;
  }

  .guide-k {
    flex: none;
    font-family: var(--font-mono);
    font-size: 0.6rem;
    font-weight: 700;
    letter-spacing: 0.06em;
    color: var(--bg-primary);
    background: var(--accent-primary, #14b8a6);
    border-radius: 0.35rem;
    padding: 0.2rem 0.4rem;
  }

  .guide-title {
    font-size: var(--text-xs);
    font-weight: 700;
    color: var(--text-primary);
    margin: 0;
  }

  .guide-body {
    font-size: 0.72rem;
    line-height: 1.5;
    color: var(--text-secondary);
    margin: 0 0 0.5rem;
  }

  .guide-steps {
    margin: 0;
    padding-left: 1rem;
    font-size: 0.7rem;
    line-height: 1.55;
    color: var(--text-tertiary);
  }

  .guide-disclaimer {
    margin: 0;
    padding: 0.6rem 0.9rem 0.75rem;
    font-family: var(--font-mono);
    font-size: 0.6rem;
    letter-spacing: 0.04em;
    color: var(--text-tertiary);
  }

  /* --- 3D Mask Attribute Selector --- */
  .mask-head {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    justify-content: space-between;
    gap: 0.75rem 1.25rem;
  }

  .mask-desc {
    margin: 0.45rem 0 0;
    color: var(--text-secondary);
    font-size: var(--text-xs);
    max-width: 64ch;
  }

  .mask-grid {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
  }

  .mask-chip {
    min-height: 2.5rem;
    padding: 0.35rem 0.9rem;
  }

  .mask-badge {
    font-family: var(--font-mono);
    font-size: 0.625rem;
    font-weight: 600;
    letter-spacing: 0.04em;
    padding: 0.1rem 0.45rem;
    border-radius: 9999px;
    border: 1px solid var(--border-primary);
    background: var(--bg-secondary);
    color: var(--text-muted);
  }

  .mask-chip--vermilion .mask-badge {
    border-color: color-mix(in srgb, var(--accent-danger) 40%, var(--border-primary));
    color: var(--accent-danger);
  }

  .mask-chip--anonymous .mask-badge {
    border-color: color-mix(in srgb, var(--accent-teal) 45%, var(--border-primary));
    color: var(--accent-teal-strong);
  }

  .mask-chip.chip--active .mask-badge {
    border-color: color-mix(in srgb, var(--bg-primary) 28%, transparent);
    background: color-mix(in srgb, var(--bg-primary) 16%, transparent);
    color: var(--bg-primary);
  }

  .pick--compact {
    min-height: 2.5rem;
    padding: 0.35rem 0.95rem;
  }

  /* --- Fan Tribute & Credits Grid --- */
  .credits-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 250px), 1fr));
    gap: 1rem;
  }

  .credit-card {
    border-radius: calc(var(--bento-radius) - 0.5rem);
    border: 1px solid var(--border-primary);
    background: var(--bg-surface);
    backdrop-filter: blur(20px);
    -webkit-backdrop-filter: blur(20px);
    padding: 1.25rem 1.35rem;
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    transition:
      border-color 200ms ease,
      background-color 300ms ease;
  }

  .credit-card:hover {
    border-color: var(--border-strong);
  }

  .credit-meta {
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
  }

  .credit-title {
    font-size: var(--text-md);
    font-weight: 700;
    letter-spacing: -0.015em;
  }

  .credit-origin {
    font-family: var(--font-mono);
    font-size: 0.6875rem;
    color: var(--accent-danger);
  }

  .credit-role {
    margin: 0;
    font-size: var(--text-xs);
    font-weight: 500;
    color: var(--text-primary);
  }

  .credit-note {
    margin: 0;
    font-size: var(--text-xs);
    color: var(--text-secondary);
    line-height: 1.5;
  }

  .credit-link {
    margin-top: auto;
    padding-top: 0.45rem;
  }

  /* --- Native Replay --- */
  .replay-stage {
    width: 100%;
    border-radius: var(--bento-radius);
    overflow: hidden;
    background: #09090b;
    border: 1px solid var(--border-primary);
    box-shadow: var(--shadow-premium);
  }

  .replay-stage canvas {
    display: block;
    width: 100%;
    height: auto;
  }

  .hidden {
    display: none;
  }

  .replay-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.75rem;
  }

  .pick {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: 3.125rem;
    padding: 0.5rem 1.25rem;
    border-radius: 9999px;
    border: 1px dashed var(--border-strong);
    background: var(--bg-surface-subtle);
    color: var(--text-secondary);
    font-size: 0.75rem;
    font-weight: 500;
    cursor: pointer;
    transition:
      border-color 200ms ease,
      color 200ms ease,
      background-color 200ms ease;
  }

  .pick:hover {
    border-color: var(--text-primary);
    color: var(--text-primary);
  }

  .pick:focus-within {
    outline: 2px solid var(--accent-teal);
    outline-offset: 2px;
  }

  .pick input {
    position: absolute;
    width: 1px;
    height: 1px;
    opacity: 0;
    pointer-events: none;
  }

  .replay-stats {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
    margin-left: auto;
  }

  .err-inline {
    font-size: var(--text-xs);
    color: var(--accent-danger);
  }

  /* --- Minimal Studio Footer --- */
  .studio-footer {
    padding-top: 2rem;
    border-top: 1px solid var(--border-primary);
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
  }

  .footer-note {
    margin: 0;
    font-size: var(--text-xs);
    color: var(--text-muted);
  }

  .footer-links {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.75rem 1.5rem;
  }

  .footer-link {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    font-size: var(--text-xs);
    font-weight: 500;
    color: var(--text-secondary);
    text-decoration: none;
    transition: color 200ms ease;
  }

  .footer-link:hover {
    color: var(--text-primary);
  }

  .footer-logo {
    width: 1rem;
    height: 1rem;
    border-radius: 9999px;
    display: block;
  }

  /* --- Canonical breakpoints: 640px = phone, landscape-height = short screens --- */
  @media (max-width: 640px) {
    .stage,
    .studio-panel,
    .replay-stage {
      border-radius: 1.5rem;
    }

    .replay-stats {
      margin-left: 0;
    }

    .fs-widget-head {
      flex-wrap: wrap;
    }

    .fs-widget-body .sliders {
      grid-template-columns: 1fr;
    }

    /* Fullscreen dock → bottom sheet on phones: edge-to-edge with sheet
       corners; the FAB parks in the bottom-right thumb zone instead of
       covering the face */
    .fs-widget {
      left: 0;
      right: 0;
      bottom: 0;
      width: 100%;
      transform: none;
      align-items: flex-end;
    }

    .fs-widget-fab {
      margin-right: max(0.75rem, env(safe-area-inset-right));
      margin-bottom: max(0.75rem, env(safe-area-inset-bottom));
    }

    .fs-widget-panel {
      border-radius: 1.25rem 1.25rem 0 0;
      border-bottom: 0;
      max-height: 58dvh;
    }

    .fs-widget-body {
      padding-bottom: calc(1.05rem + env(safe-area-inset-bottom));
    }

    .stage--thumbnail {
      right: max(0.75rem, env(safe-area-inset-right));
      bottom: max(0.75rem, env(safe-area-inset-bottom));
      width: 175px;
    }
  }

  /* Phones held landscape: reclaim the vertical space the hero would otherwise eat */
  @media (orientation: landscape) and (max-height: 480px) {
    .studio {
      padding-top: 4.5rem;
      gap: 2.25rem;
    }

    .hero-title {
      margin-block: 1rem 1.25rem;
    }

    .hero-footer {
      padding-top: 1rem;
    }
  }

  /* --- Coarse pointers (phones & tablets): WCAG 2.5.5 ≥44px touch targets ---
     Kept last so equal-specificity base rules can't override touch sizes. */
  @media (pointer: coarse) {
    .stage-icon-btn {
      width: 2.75rem;
      height: 2.75rem;
    }

    .stage--thumbnail .stage-icon-btn {
      width: 2.25rem;
      height: 2.25rem;
    }

    .category-tab {
      min-height: 2.75rem;
    }

    .mask-chip,
    .fs-widget-collapse {
      min-height: 2.75rem;
    }

    /* The fullscreen dock reuses the same controls deck — keep its chips ≥44px too */
    .fs-widget-body .chip {
      min-height: 2.75rem;
    }

    .fs-widget-collapse {
      width: 2.75rem;
    }

    /* Roomier hit area & thumb for every range control */
    .slider input[type='range'] {
      height: 2.5rem;
    }

    .slider input[type='range']::-webkit-slider-thumb {
      width: 22px;
      height: 22px;
      margin-top: -9px;
    }

    .slider input[type='range']::-moz-range-thumb {
      width: 20px;
      height: 20px;
    }

    /* Fullscreen dock: the collapse button and pills stay finger-friendly */
    .fs-pill {
      padding: 0.6rem 1.1rem;
    }

    /* Small file-picker & text-link controls grow a 44px hit area (visual size unchanged) */
    .pick--compact {
      min-height: 2.75rem;
    }

    .footer-link {
      min-height: 2.75rem;
    }
  }
</style>
