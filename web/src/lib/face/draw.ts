import {
  DrawingUtils,
  FaceLandmarker,
  type NormalizedLandmark,
} from '@mediapipe/tasks-vision'

export interface FaceBox {
  x: number
  y: number
  width: number
  height: number
}

/** Tight pixel-space bounding box of a normalized landmark set. */
export function landmarkBounds(
  landmarks: NormalizedLandmark[],
  videoWidth: number,
  videoHeight: number,
): FaceBox {
  let minX = 1, minY = 1, maxX = 0, maxY = 0
  for (const lm of landmarks) {
    if (lm.x < minX) minX = lm.x
    if (lm.x > maxX) maxX = lm.x
    if (lm.y < minY) minY = lm.y
    if (lm.y > maxY) maxY = lm.y
  }
  return {
    x: minX * videoWidth,
    y: minY * videoHeight,
    width: (maxX - minX) * videoWidth,
    height: (maxY - minY) * videoHeight,
  }
}

const MESH_COLOR = 'rgba(20, 184, 166, 0.32)'
const CONTOUR_COLOR = '#14b8a6'
const BOX_COLOR = '#f43f5e'

export function drawFaces(
  ctx: CanvasRenderingContext2D,
  faces: NormalizedLandmark[][],
  videoWidth: number,
  videoHeight: number,
  mirror = false,
): void {
  ctx.save()
  if (mirror) {
    ctx.translate(videoWidth, 0)
    ctx.scale(-1, 1)
  }
  const utils = new DrawingUtils(ctx)
  for (const landmarks of faces) {
    utils.drawConnectors(landmarks, FaceLandmarker.FACE_LANDMARKS_TESSELATION, {
      color: MESH_COLOR,
      lineWidth: 1,
    })
    utils.drawConnectors(landmarks, FaceLandmarker.FACE_LANDMARKS_CONTOURS, {
      color: CONTOUR_COLOR,
      lineWidth: 1.5,
    })
    utils.drawConnectors(landmarks, FaceLandmarker.FACE_LANDMARKS_LEFT_IRIS, {
      color: CONTOUR_COLOR,
      lineWidth: 1.5,
    })
    utils.drawConnectors(landmarks, FaceLandmarker.FACE_LANDMARKS_RIGHT_IRIS, {
      color: CONTOUR_COLOR,
      lineWidth: 1.5,
    })

    const box = landmarkBounds(landmarks, videoWidth, videoHeight)
    ctx.strokeStyle = BOX_COLOR
    ctx.lineWidth = 2
    ctx.strokeRect(box.x, box.y, box.width, box.height)
  }
  ctx.restore()
}

const NATIVE_BOX_COLOR = '#eab308'

/** Pixel-space boxes from a native detection report (Blood+C++ pipeline). */
export function drawReportBoxes(
  ctx: CanvasRenderingContext2D,
  faces: { x: number; y: number; w: number; h: number; score: number }[],
): void {
  ctx.strokeStyle = NATIVE_BOX_COLOR
  ctx.lineWidth = 2
  ctx.font = '13px ui-monospace, monospace'
  for (const f of faces) {
    ctx.strokeRect(f.x, f.y, f.w, f.h)
    ctx.fillStyle = NATIVE_BOX_COLOR
    ctx.fillText(f.score.toFixed(2), f.x + 4, f.y - 6)
  }
}
