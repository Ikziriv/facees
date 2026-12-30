import { FilesetResolver, ImageSegmenter, type MPMask } from '@mediapipe/tasks-vision'

/**
 * Optional person/background segmenter powering Anime Studio scene compositing.
 * The model is not bundled in npm — when `/models/selfie_segmenter.tflite` is
 * absent `init()` resolves false and the studio degrades to toon-only mode.
 */
export class PersonSegmenter {
  private segmenter: ImageSegmenter | null = null
  private ready = false
  /** Person confidence rendered as a grayscale canvas (R = person 0..1). */
  readonly canvas: HTMLCanvasElement
  private readonly ctx: CanvasRenderingContext2D
  private imageData: ImageData | null = null

  constructor() {
    this.canvas = document.createElement('canvas')
    this.ctx = this.canvas.getContext('2d')!
  }

  get isReady(): boolean {
    return this.ready
  }

  async init(): Promise<boolean> {
    if (this.ready) return true
    try {
      const fileset = await FilesetResolver.forVisionTasks('/wasm')
      const build = (delegate: 'GPU' | 'CPU') =>
        ImageSegmenter.createFromOptions(fileset, {
          baseOptions: {
            modelAssetPath: '/models/selfie_segmenter.tflite',
            delegate,
          },
          runningMode: 'VIDEO',
          outputCategoryMask: false,
          outputConfidenceMasks: true,
        })
      try {
        this.segmenter = await build('GPU')
      } catch {
        this.segmenter = await build('CPU')
      }
      this.ready = true
      return true
    } catch {
      this.segmenter = null
      return false
    }
  }

  /**
   * Segments one frame into `canvas` (R channel = person confidence).
   * Returns false when the segmenter is unavailable or produced no mask.
   */
  segment(source: HTMLVideoElement | HTMLImageElement, timestampMs: number): boolean {
    if (!this.segmenter) return false

    let mask: MPMask | undefined
    this.segmenter.segmentForVideo(source, timestampMs, (result) => {
      const masks = result.confidenceMasks
      // selfie_segmenter classes are [background, person] — person is the last mask
      mask = masks && masks.length > 0 ? masks[masks.length - 1] : undefined
    })
    if (!mask) return false

    const mw = mask.width
    const mh = mask.height
    if (this.canvas.width !== mw || this.canvas.height !== mh) {
      this.canvas.width = mw
      this.canvas.height = mh
      this.imageData = this.ctx.createImageData(mw, mh)
    }
    if (!this.imageData) return false

    const src = mask.getAsFloat32Array()
    const px = this.imageData.data
    for (let i = 0; i < src.length; i++) {
      const i4 = i * 4
      const v = src[i] <= 1 ? src[i] * 255 : src[i]
      px[i4] = v
      px[i4 + 1] = v
      px[i4 + 2] = v
      px[i4 + 3] = 255
    }
    this.ctx.putImageData(this.imageData, 0, 0)
    mask.close()
    return true
  }

  dispose(): void {
    this.segmenter?.close()
    this.segmenter = null
    this.ready = false
  }
}
