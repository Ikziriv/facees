import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import type { Matrix, NormalizedLandmark } from '@mediapipe/tasks-vision'
import type { FaceLighting } from '../mask'
import { getMaskPreset, type MaskAttributePreset, type MaskId } from './catalog'
import {
  applyCrownAttachments,
  applyLandmarksToMask,
  buildProceduralMask,
  cloneMaskForSlot,
  disposeMaskGroup,
  disposeSlotGeometries,
  type ShellTune,
} from './procedural'
import {
  classifyFaceShape,
  createDefaultFaceShape,
  lerpFaceShape,
  measureFaceShape,
  profileConfidence,
  type DetectedFaceShape,
  type FaceShapeLabel,
} from './shape'

export interface MaskRenderOptions {
  /** Active mask attribute preset ID. */
  maskId: MaskId
  /** Automatically conform mask contour, aspect ratio & eye cutouts to the detected face shape. */
  autoShape: boolean
  /** User scale multiplier (0.75..1.35, default 1.0). */
  fitScale: number
  /** User forward Z standoff offset (-0.15..0.2, default 0). */
  depthOffset: number
  /** Vertical alignment fine-tune (-0.15..0.15, default 0). */
  verticalOffset: number
  /** Mirror horizontally via CSS; affects Before/After scissor side. */
  mirror: boolean
  /** Before/After split x in [0..1]; <= 0 disables scissor clipping. */
  split: number
  /** Sampled real-time face lighting for physically grounded shading. */
  lighting: FaceLighting
  /** Per-face jawOpen blendshape scores (0..1) for mask-to-jaw coupling. */
  jawOpen: number[]
  /** Live rigid-shell tuning (relief flatness, plate standoff, centre dome). */
  shellTune: ShellTune
  /** Respect user prefers-reduced-motion (disables equip spring animation). */
  reducedMotion: boolean
}

const MAX_FACES = 4
const FOV_DEG = 40
const CAM_Z = 1 / Math.tan((FOV_DEG * Math.PI) / 360)
const GRACE_HOLD_MS = 160

// One Euro Filter tuning: heavy damp when the head is still, tight tracking during fast turns
const POS_MIN_CUTOFF = 1.4
const POS_BETA = 3.2
const Z_MIN_CUTOFF = 0.9
const Z_BETA = 1.6
const ROT_MIN_CUTOFF = 1.15
const ROT_BETA = 2.4
// Display spring: slightly underdamped so the mask carries a hint of physical inertia
const SPRING_OMEGA = 12
const SPRING_ZETA = 0.85
const SPRING_OMEGA_RM = 17
const SPRING_ZETA_RM = 1.15

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v))
}

/** One Euro Filter: adaptive low-pass — strong smoothing at low speed, minimal lag at high speed. */
class OneEuroFilter {
  private xPrev = 0
  private dxPrev = 0
  private hasInit = false

  constructor(
    private readonly minCutoff: number,
    private readonly beta: number,
    private readonly dCutoff = 1,
  ) {}

  reset(): void {
    this.hasInit = false
    this.xPrev = 0
    this.dxPrev = 0
  }

  filter(x: number, dt: number): number {
    if (!this.hasInit || dt <= 0) {
      this.hasInit = true
      this.xPrev = x
      return x
    }
    const aD = 1 / (1 + 1 / (2 * Math.PI * this.dCutoff * dt))
    const dx = (x - this.xPrev) / dt
    this.dxPrev += (dx - this.dxPrev) * aD
    const cutoff = this.minCutoff + this.beta * Math.abs(this.dxPrev)
    const a = 1 / (1 + 1 / (2 * Math.PI * cutoff * dt))
    this.xPrev += (x - this.xPrev) * a
    return this.xPrev
  }
}

/** Converts a (shortest-path) quaternion to a scaled axis-angle rotation vector. */
function quatToRotVec(q: THREE.Quaternion, out: THREE.Vector3): void {
  let w = q.w
  let x = q.x
  let y = q.y
  let z = q.z
  if (w < 0) {
    w = -w
    x = -x
    y = -y
    z = -z
  }
  const s = Math.sqrt(Math.max(0, 1 - w * w))
  if (s < 1e-4) {
    // Small-angle limit: rotvec ≈ 2·xyz
    out.set(2 * x, 2 * y, 2 * z)
    return
  }
  const scale = (2 * Math.acos(Math.min(1, w))) / s
  out.set(x * scale, y * scale, z * scale)
}

/** Builds a quaternion from a scaled axis-angle rotation vector. */
function quatFromRotVec(out: THREE.Quaternion, v: THREE.Vector3): void {
  const angle = v.length()
  if (angle < 1e-8) {
    out.identity()
    return
  }
  const half = angle * 0.5
  const s = Math.sin(half) / angle
  out.set(v.x * s, v.y * s, v.z * s, Math.cos(half))
}

interface FaceSlot {
  root: THREE.Group
  occluder: THREE.Mesh
  maskHolder: THREE.Group
  /** One-Euro-filtered target pose (ground truth). */
  pos: THREE.Vector3
  quat: THREE.Quaternion
  /** Spring-integrated display pose carrying physical inertia. */
  dispPos: THREE.Vector3
  dispVel: THREE.Vector3
  dispQuat: THREE.Quaternion
  dispAngVel: THREE.Vector3
  shape: DetectedFaceShape
  /** Self-calibrating baseline face span driving depth parallax. */
  refSpan: number
  /** Smoothed jawOpen score driving chin morph & mask pitch. */
  jaw: number
  /** Smoothed angular velocity for adaptive rotation cutoff. */
  rotVel: number
  fx: OneEuroFilter
  fy: OneEuroFilter
  fz: OneEuroFilter
  initialized: boolean
  lastSeenAt: number
  equipAlpha: number
}

// Reusable math scratch objects (zero per-frame allocations)
const _m4 = new THREE.Matrix4()
const _tmpPos = new THREE.Vector3()
const _tmpQuat = new THREE.Quaternion()
const _invQuat = new THREE.Quaternion()
const _tmpScale = new THREE.Vector3()
const _xAxis = new THREE.Vector3()
const _yAxis = new THREE.Vector3()
const _zAxis = new THREE.Vector3()
const _basisM4 = new THREE.Matrix4()
const _diffQuat = new THREE.Quaternion()
const _stepQuat = new THREE.Quaternion()
const _rotVec = new THREE.Vector3()
const _stepVec = new THREE.Vector3()
const _measuredShape = createDefaultFaceShape()
const _defaultShape = createDefaultFaceShape()
const _slotScale = new THREE.Vector3()

/** Fallback 3D head orientation from landmarks if transformation matrix is unavailable. */
function computeFallbackQuaternion(
  lm: NormalizedLandmark[],
  aspect: number,
  out: THREE.Quaternion,
): void {
  const lCheek = lm[454]
  const rCheek = lm[234]
  const forehead = lm[10]
  const chin = lm[152]

  _xAxis.set(
    (lCheek.x - rCheek.x) * aspect,
    -(lCheek.y - rCheek.y),
    -(lCheek.z - rCheek.z),
  )
  _yAxis.set(
    (forehead.x - chin.x) * aspect,
    -(forehead.y - chin.y),
    -(forehead.z - chin.z),
  )

  if (_xAxis.lengthSq() < 1e-6 || _yAxis.lengthSq() < 1e-6) {
    out.identity()
    return
  }

  _xAxis.normalize()
  _zAxis.crossVectors(_xAxis, _yAxis).normalize()
  _yAxis.crossVectors(_zAxis, _xAxis).normalize()
  _basisM4.makeBasis(_xAxis, _yAxis, _zAxis)
  out.setFromRotationMatrix(_basisM4)
}

/**
 * Transparent Three.js 3D AR mask renderer:
 * - Uses MediaPipe's 4×4 facialTransformationMatrixes for true 3D yaw/pitch/roll
 * - Calibrates screen anchor & foreshortening-compensated scale from 478 landmarks
 * - Renders an invisible head occluder into depth first so straps/edges clip behind cheeks
 * - Matches ambient & directional lights to real-time face illumination
 * - Supports procedural presets and custom .glb/.gltf uploads (auto-normalized to canonical face size)
 */
export class MaskRenderer {
  private readonly renderer: THREE.WebGLRenderer
  private readonly scene: THREE.Scene
  private readonly camera: THREE.PerspectiveCamera
  private readonly hemiLight: THREE.HemisphereLight
  private readonly keyLight: THREE.DirectionalLight
  private readonly rimLight: THREE.DirectionalLight
  private readonly slots: FaceSlot[] = []
  private readonly gltfLoader = new GLTFLoader()

  private activeMaskId: MaskId = 'none'
  private activePreset: MaskAttributePreset = getMaskPreset('none')
  private templateModel: THREE.Group | null = null
  private customGlbTemplate: THREE.Group | null = null
  private customGlbName = ''
  private lastTime = 0
  private width = 0
  private height = 0

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      alpha: true,
      antialias: true,
      powerPreference: 'high-performance',
    })
    this.renderer.setClearColor(0x000000, 0)
    this.renderer.outputColorSpace = THREE.SRGBColorSpace
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping
    this.renderer.toneMappingExposure = 1.05
    this.renderer.setPixelRatio(1) // Match video pixel buffer directly for crisp alignment

    this.scene = new THREE.Scene()
    this.camera = new THREE.PerspectiveCamera(FOV_DEG, 16 / 9, 0.1, 50)
    this.camera.position.set(0, 0, CAM_Z)
    this.camera.lookAt(0, 0, 0)

    this.hemiLight = new THREE.HemisphereLight(0xf6f8ff, 0x2c3242, 1.35)
    this.scene.add(this.hemiLight)

    this.keyLight = new THREE.DirectionalLight(0xfff5e8, 1.85)
    this.keyLight.position.set(1.2, 1.4, 2.8)
    this.scene.add(this.keyLight)

    this.rimLight = new THREE.DirectionalLight(0xbcd8ff, 0.65)
    this.rimLight.position.set(-1.6, 0.5, -1.2)
    this.scene.add(this.rimLight)

    // Invisible head depth-occluder shared geometry & material
    const occGeo = new THREE.SphereGeometry(0.52, 24, 18)
    const occMat = new THREE.MeshBasicMaterial({
      colorWrite: false,
      depthWrite: true,
    })

    for (let i = 0; i < MAX_FACES; i++) {
      const root = new THREE.Group()
      root.visible = false

      const occluder = new THREE.Mesh(occGeo, occMat)
      occluder.scale.set(0.92, 1.16, 1.04)
      occluder.position.set(0, 0.02, -0.34)
      occluder.renderOrder = 0
      root.add(occluder)

      const maskHolder = new THREE.Group()
      root.add(maskHolder)

      this.scene.add(root)
      this.slots.push({
        root,
        occluder,
        maskHolder,
        pos: new THREE.Vector3(),
        quat: new THREE.Quaternion(),
        dispPos: new THREE.Vector3(),
        dispVel: new THREE.Vector3(),
        dispQuat: new THREE.Quaternion(),
        dispAngVel: new THREE.Vector3(),
        shape: createDefaultFaceShape(),
        refSpan: 0,
        jaw: 0,
        rotVel: 0,
        fx: new OneEuroFilter(POS_MIN_CUTOFF, POS_BETA),
        fy: new OneEuroFilter(POS_MIN_CUTOFF, POS_BETA),
        fz: new OneEuroFilter(Z_MIN_CUTOFF, Z_BETA),
        initialized: false,
        lastSeenAt: -1,
        equipAlpha: 0,
      })
    }
  }

  get customModelName(): string {
    return this.customGlbName
  }

  /** Returns the primary detected face's classified anatomical silhouette label, or null when untracked. */
  get primaryFaceShape(): FaceShapeLabel | null {
    const slot = this.slots[0]
    if (!slot || !slot.initialized || !slot.root.visible) return null
    return classifyFaceShape(slot.shape)
  }

  /** Loads a user-provided local .glb/.gltf file and auto-fits it to canonical face dimensions. */
  async loadCustomGlbFile(file: File): Promise<string> {
    const buffer = await file.arrayBuffer()
    const gltf = await this.gltfLoader.parseAsync(buffer, '')
    const normalized = this.normalizeLoadedModel(gltf.scene)

    if (this.customGlbTemplate) {
      disposeMaskGroup(this.customGlbTemplate)
    }
    this.customGlbTemplate = normalized
    this.customGlbName = file.name

    // Force immediate remount if custom-glb is selected
    this.activeMaskId = 'none'
    this.ensureMaskBuilt('custom-glb')
    return file.name
  }

  /** Resizes the 3D viewport to match the live video/sample canvas pixel dimensions. */
  resize(w: number, h: number): void {
    if (!w || !h) return
    if (this.width === w && this.height === h) return
    this.width = w
    this.height = h
    this.renderer.setSize(w, h, false)
    this.camera.aspect = w / h
    this.camera.updateProjectionMatrix()
  }

  reset(): void {
    this.lastTime = 0
    for (const slot of this.slots) {
      slot.root.visible = false
      slot.initialized = false
      slot.lastSeenAt = -1
      slot.equipAlpha = 0
      slot.refSpan = 0
      slot.jaw = 0
      slot.rotVel = 0
      slot.dispVel.set(0, 0, 0)
      slot.dispAngVel.set(0, 0, 0)
      slot.fx.reset()
      slot.fy.reset()
      slot.fz.reset()
    }
    this.renderer.setScissorTest(false)
    this.renderer.clear()
  }

  render(
    faces: NormalizedLandmark[][],
    matrices: Matrix[] | undefined,
    w: number,
    h: number,
    now: number,
    opts: MaskRenderOptions,
  ): void {
    this.resize(w, h)

    if (opts.maskId === 'none') {
      this.renderer.setScissorTest(false)
      this.renderer.clear()
      return
    }

    this.ensureMaskBuilt(opts.maskId)

    const dt = this.lastTime > 0 ? Math.min(0.05, (now - this.lastTime) / 1000) : 1 / 60
    this.lastTime = now
    // Slower anatomical contour EMA keeps the carved mask solid while speaking, yet adapts to new faces
    const shapeAlpha = 1 - Math.exp(-dt * 4.5)
    const sizeAlpha = 1 - Math.exp(-dt * 8)
    const jawAlpha = 1 - Math.exp(-dt * 11)
    // Per-vertex landmark smoothing: fast enough to catch expressions, slow enough to kill jitter
    const meshAlpha = 1 - Math.exp(-dt * 22)
    const aspect = w / h

    // Adapt scene lights to sampled face illumination
    const l = opts.lighting
    const intensity = 0.65 + l.brightness * 1.35
    this.keyLight.color.setRGB(l.r, l.g, l.b)
    this.keyLight.intensity = 1.65 * intensity
    this.keyLight.position.set(l.dirX * 2.4, 1.35, 2.7)
    this.hemiLight.intensity = 0.85 + l.brightness * 0.85

    const preset = this.activePreset
    const count = Math.min(faces.length, MAX_FACES)

    for (let i = 0; i < MAX_FACES; i++) {
      const slot = this.slots[i]

      if (i < count) {
        const lm = faces[i]
        const matData = matrices?.[i]?.data

        if (matData && matData.length === 16) {
          _m4.fromArray(matData)
          _m4.decompose(_tmpPos, _tmpQuat, _tmpScale)
        } else {
          computeFallbackQuaternion(lm, aspect, _tmpQuat)
        }

        // Eye-anchored anatomical center so eye cutouts lock dead-center on the wearer's eyes
        const eyeMidX = (lm[33].x + lm[133].x + lm[362].x + lm[263].x) * 0.25
        const eyeMidY = (lm[33].y + lm[133].y + lm[362].y + lm[263].y) * 0.25
        const faceMidY = (lm[10].y + lm[152].y) * 0.5
        const faceSpanY = Math.max(0.05, lm[152].y - lm[10].y)
        // Expected mask center Y that puts canonical eye line (v = +0.165) right over eyeMidY
        const eyeAlignedY = eyeMidY + 0.165 * 0.5 * faceSpanY

        // Weights sum to 1.0 across the landmark group (cheek pair contributes 0.60 total)
        const anchorX = (lm[234].x + lm[454].x) * 0.3 + eyeMidX * 0.25 + lm[168].x * 0.15
        const anchorY = eyeAlignedY * 0.68 + faceMidY * 0.32

        const wx = (anchorX * 2 - 1) * aspect
        const wy = 1 - anchorY * 2

        // Measure pose-invariant 3D anatomical face contour (forehead, cheek, jaw, chin, eye line)
        _invQuat.copy(_tmpQuat).invert()
        measureFaceShape(lm, _invQuat, aspect, _measuredShape)

        // Gate anatomical contour updates by frontal pose confidence so >45 deg profiles never collapse
        const contourAlpha = shapeAlpha * profileConfidence(_tmpQuat)

        // Depth parallax: pose-invariant face span vs a self-calibrating baseline →
        // leaning toward/away from the camera moves the mask in true perspective depth
        const spanW = Math.max(0.04, _measuredShape.worldWidth)
        if (slot.refSpan <= 0) slot.refSpan = spanW
        slot.refSpan += (spanW - slot.refSpan) * (1 - Math.exp(-dt * 0.12))
        const wz = clamp((spanW / slot.refSpan - 1) * 0.7, -0.45, 0.45)
        _tmpPos.set(wx, wy, wz)

        const jawTarget = clamp(opts.jawOpen[i] ?? 0, 0, 1)
        const firstTrack = !slot.initialized

        if (!slot.initialized) {
          slot.pos.copy(_tmpPos)
          slot.quat.copy(_tmpQuat)
          slot.dispPos.copy(_tmpPos)
          slot.dispQuat.copy(_tmpQuat)
          slot.dispVel.set(0, 0, 0)
          slot.dispAngVel.set(0, 0, 0)
          slot.rotVel = 0
          slot.jaw = jawTarget
          slot.fx.reset()
          slot.fy.reset()
          slot.fz.reset()
          slot.fx.filter(_tmpPos.x, dt)
          slot.fy.filter(_tmpPos.y, dt)
          slot.fz.filter(_tmpPos.z, dt)
          Object.assign(slot.shape, _measuredShape)
          slot.initialized = true
          slot.equipAlpha = opts.reducedMotion ? 1 : 0.2
        } else {
          // One Euro position filtering: jitter-free when still, lag-free when moving
          slot.pos.set(
            slot.fx.filter(_tmpPos.x, dt),
            slot.fy.filter(_tmpPos.y, dt),
            slot.fz.filter(_tmpPos.z, dt),
          )
          // Adaptive rotation smoothing driven by smoothed angular velocity
          const angDelta = slot.quat.angleTo(_tmpQuat)
          const aD = 1 / (1 + 1 / (2 * Math.PI * 1.0 * dt))
          slot.rotVel += (angDelta / dt - slot.rotVel) * aD
          const rotCutoff = ROT_MIN_CUTOFF + ROT_BETA * Math.abs(slot.rotVel)
          slot.quat.slerp(
            _tmpQuat,
            Math.min(1, 1 - Math.exp(-dt * 2 * Math.PI * rotCutoff)),
          )
          lerpFaceShape(slot.shape, _measuredShape, contourAlpha, sizeAlpha)
          slot.jaw += (jawTarget - slot.jaw) * jawAlpha
          slot.equipAlpha = opts.reducedMotion ? 1 : Math.min(1, slot.equipAlpha + dt * 5.2)
        }

        slot.lastSeenAt = now
        slot.root.visible = true

        // Inertial display spring: the mask carries physical weight — it lags fast head
        // motion by a few ms and settles with a barely-perceptible overshoot
        const omega = opts.reducedMotion ? SPRING_OMEGA_RM : SPRING_OMEGA
        const damp = 2 * (opts.reducedMotion ? SPRING_ZETA_RM : SPRING_ZETA) * omega
        const kk = omega * omega

        slot.dispVel.x += (kk * (slot.pos.x - slot.dispPos.x) - damp * slot.dispVel.x) * dt
        slot.dispVel.y += (kk * (slot.pos.y - slot.dispPos.y) - damp * slot.dispVel.y) * dt
        slot.dispVel.z += (kk * (slot.pos.z - slot.dispPos.z) - damp * slot.dispVel.z) * dt
        slot.dispPos.addScaledVector(slot.dispVel, dt)

        _diffQuat.copy(slot.dispQuat).invert().multiply(slot.quat)
        quatToRotVec(_diffQuat, _rotVec)
        slot.dispAngVel.x += (kk * _rotVec.x - damp * slot.dispAngVel.x) * dt
        slot.dispAngVel.y += (kk * _rotVec.y - damp * slot.dispAngVel.y) * dt
        slot.dispAngVel.z += (kk * _rotVec.z - damp * slot.dispAngVel.z) * dt
        _stepVec.copy(slot.dispAngVel).multiplyScalar(dt)
        quatFromRotVec(_stepQuat, _stepVec)
        slot.dispQuat.multiply(_stepQuat).normalize()

        // Subtle equip lock-in snap (slides gently into place)
        const easeOut = 1 - Math.pow(1 - slot.equipAlpha, 3)
        const equipZ = (1 - easeOut) * 0.22

        slot.root.position.copy(slot.dispPos)
        slot.root.quaternion.copy(slot.dispQuat)

        if (opts.autoShape) {
          // Anisotropic face-proportional scaling
          const sx = slot.shape.worldWidth * opts.fitScale
          const sy = (slot.shape.worldHeight / 1.34) * opts.fitScale
          _slotScale.set(sx, sy, (sx + sy) * 0.5)
        } else {
          const uniformS =
            (slot.shape.worldWidth * 0.55 + (slot.shape.worldHeight / 1.34) * 0.45) * opts.fitScale
          _slotScale.setScalar(uniformS)
        }
        slot.root.scale.copy(_slotScale)
        applyCrownAttachments(slot.maskHolder, opts.autoShape ? slot.shape : _defaultShape)
        // The mask shell IS the face mesh: warp all 468 verts onto the wearer's landmarks
        applyLandmarksToMask(
          slot.maskHolder,
          lm,
          _invQuat,
          aspect,
          _slotScale,
          firstTrack ? 1 : meshAlpha,
          opts.shellTune,
        )

        slot.maskHolder.position.set(
          preset.offset[0],
          preset.offset[1] + opts.verticalOffset,
          preset.offset[2] + opts.depthOffset + equipZ,
        )
        // Worn masks ride the jaw: lips already flex the mesh, so keep just a whisper of pitch
        slot.maskHolder.rotation.x = slot.jaw * 0.025
        slot.maskHolder.scale.set(
          preset.scale[0] * (0.94 + 0.06 * easeOut),
          preset.scale[1] * (0.94 + 0.06 * easeOut),
          preset.scale[2],
        )
      } else if (slot.initialized && now - slot.lastSeenAt <= GRACE_HOLD_MS) {
        // Hold last valid pose briefly across single-frame tracking dropouts
        slot.root.visible = true
      } else {
        slot.root.visible = false
        slot.initialized = false
        slot.equipAlpha = 0
      }
    }

    // Honor Before/After split scrubber (clear full canvas first so dragged split leaves no trail)
    this.renderer.setScissorTest(false)
    this.renderer.clear()
    if (opts.split > 0.001) {
      this.renderer.setScissorTest(true)
      if (opts.mirror) {
        const sw = Math.max(0, Math.round((1 - opts.split) * w))
        this.renderer.setScissor(0, 0, sw, h)
      } else {
        const sx = Math.round(opts.split * w)
        this.renderer.setScissor(sx, 0, Math.max(0, w - sx), h)
      }
    }

    this.renderer.render(this.scene, this.camera)
    this.renderer.setScissorTest(false)
  }

  private ensureMaskBuilt(maskId: MaskId): void {
    if (this.activeMaskId === maskId) return
    this.activeMaskId = maskId
    this.activePreset = getMaskPreset(maskId)

    // Clear previous mounted clones & their per-slot morphable geometries
    for (const slot of this.slots) {
      disposeSlotGeometries(slot.maskHolder)
      slot.maskHolder.clear()
      slot.equipAlpha = 0.2
    }

    if (this.templateModel && this.templateModel !== this.customGlbTemplate) {
      disposeMaskGroup(this.templateModel)
    }
    this.templateModel = null

    if (maskId === 'none') return

    if (maskId === 'custom-glb' && this.customGlbTemplate) {
      this.templateModel = this.customGlbTemplate
    } else {
      this.templateModel = buildProceduralMask(this.activePreset)
    }

    for (const slot of this.slots) {
      slot.maskHolder.add(cloneMaskForSlot(this.templateModel))
    }

    // If preset defines an optional vendored .glb URL, hot-swap asynchronously when ready
    if (this.activePreset.modelUrl) {
      const targetId = maskId
      this.gltfLoader.load(
        this.activePreset.modelUrl,
        (gltf) => {
          if (this.activeMaskId !== targetId) return
          const normalized = this.normalizeLoadedModel(gltf.scene)
          if (this.templateModel && this.templateModel !== this.customGlbTemplate) {
            disposeMaskGroup(this.templateModel)
          }
          this.templateModel = normalized
          for (const slot of this.slots) {
            disposeSlotGeometries(slot.maskHolder)
            slot.maskHolder.clear()
            slot.maskHolder.add(cloneMaskForSlot(normalized))
          }
        },
        undefined,
        () => {
          // Keep procedural fallback if optional .glb asset is absent
        },
      )
    }
  }

  private normalizeLoadedModel(model: THREE.Group): THREE.Group {
    const wrapper = new THREE.Group()
    const box = new THREE.Box3().setFromObject(model)
    const size = new THREE.Vector3()
    const center = new THREE.Vector3()
    box.getSize(size)
    box.getCenter(center)

    const maxSpan = Math.max(size.x, size.y, 1e-4)
    const normScale = 1.18 / maxSpan
    model.position.sub(center)
    model.scale.multiplyScalar(normScale)
    model.traverse((obj) => {
      if (obj instanceof THREE.Mesh) obj.renderOrder = 2
    })
    wrapper.add(model)
    return wrapper
  }

  dispose(): void {
    for (const slot of this.slots) {
      disposeSlotGeometries(slot.maskHolder)
      slot.maskHolder.clear()
    }
    if (this.templateModel && this.templateModel !== this.customGlbTemplate) {
      disposeMaskGroup(this.templateModel)
    }
    if (this.customGlbTemplate) {
      disposeMaskGroup(this.customGlbTemplate)
    }
    const occ = this.slots[0]?.occluder
    if (occ) {
      occ.geometry.dispose()
      ;(occ.material as THREE.Material).dispose()
    }
    this.renderer.dispose()
  }
}
