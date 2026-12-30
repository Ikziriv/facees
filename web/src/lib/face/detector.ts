import { FaceLandmarker, FilesetResolver } from '@mediapipe/tasks-vision'

export type FaceLandmarkerResult = ReturnType<FaceLandmarker['detectForVideo']>

export interface DetectorOptions {
  /** Max simultaneous faces to track. */
  numFaces?: number
  /** Include 52 facial expression scores (smile, brow, eyes...). */
  blendshapes?: boolean
  /** Include 4x4 3D rigid head-pose matrices for AR mask placement. */
  transformationMatrices?: boolean
  /** MediaPipe running mode: VIDEO for webcam frames, IMAGE for still photos. */
  runningMode?: 'VIDEO' | 'IMAGE'
}

/**
 * Loads the WASM runtime from /wasm and the bundled face_landmarker.task
 * (BlazeFace detector + 478-point mesh + blendshape head) from /models.
 * Prefers the GPU delegate, falls back to CPU.
 */
export async function createFaceLandmarker(options: DetectorOptions = {}): Promise<FaceLandmarker> {
  const fileset = await FilesetResolver.forVisionTasks('/wasm')

  const build = (delegate: 'GPU' | 'CPU') =>
    FaceLandmarker.createFromOptions(fileset, {
      baseOptions: {
        modelAssetPath: '/models/face_landmarker.task',
        delegate,
      },
      runningMode: options.runningMode ?? 'VIDEO',
      numFaces: options.numFaces ?? 4,
      minFaceDetectionConfidence: 0.45,
      minFacePresenceConfidence: 0.45,
      minTrackingConfidence: 0.35,
      outputFaceBlendshapes: options.blendshapes ?? true,
      outputFacialTransformationMatrixes: options.transformationMatrices ?? true,
    })

  try {
    return await build('GPU')
  } catch {
    return build('CPU')
  }
}
