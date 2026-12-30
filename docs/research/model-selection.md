# Research: Face Model Selection

| Version | Date | Status |
|---------|------|--------|
| 0.1.0 | 2026-12-30 | Documents the decision as implemented |

## Question

Which face-analysis models should each runtime use, given the constraints (on-device only, no GPU guarantee on web, C ABI boundary on native)?

## Candidates evaluated

| Model | Output | Runtime fit | Notes |
|-------|--------|-------------|-------|
| **MediaPipe FaceLandmarker** (BlazeFace + 478-pt mesh + blendshape head) | bbox, 478 landmarks, iris, 52 blendshapes, 4×4 pose | Web (WASM + GPU delegate) | Single `.task` bundle; expression + pose needed for masks/beauty — not just detection |
| MediaPipe BlazeFace (short range) | bbox + 6 keypoints | Web | Vendored (`blaze_face_short_range.tflite`) as the detector head; too sparse alone for mesh effects |
| **OpenCV YuNet** (`cv::FaceDetectorYN`) | bbox + score | Native C++ | In `opencv_objdetect` since 4.5.4; single ONNX, no extra deps beyond `opencv_world`; ideal for the minimal C ABI |
| RetinaFace / SCRFD | bbox + 5 kp | Native (alternative) | Heavier ONNX, more postprocessing; YuNet wins on simplicity and OpenCV integration |
| MTCNN / Haar cascades | bbox | Either | Legacy accuracy/perf; rejected |

## Decision

- **Web → FaceLandmarker.** The product needs landmarks (mask fit, skin ROIs), blendshapes (expressions HUD), and head pose (3D mask placement). One model delivers all three; nothing else in the class does. GPU delegate with CPU fallback covers weak hardware.
- **Native → YuNet.** The native side only emits boxes + scores (the report contract has no landmark fields). YuNet is the smallest correct tool: one vendored ONNX, first-class OpenCV API, no postprocessing code to maintain across the C boundary.

## Why not one model everywhere?

The runtimes have different jobs. The web app renders effects — it needs dense geometry. The native CLI proves the detection pipeline and interop — it needs only boxes. Shipping FaceLandmarker's 478-point machinery into the C++ side would add complexity with no consumer.

## Consequences

- The shared contract (`report.schema.json`) is detection-level only: `x, y, w, h, score`. Landmarks/blendshapes are web-runtime internals, never serialized.
- A future native daemon that *does* need landmarks would require a contract extension — documented as out-of-scope in [PRD §7](../product/PRD.md).

## References

- `web/public/models/face_landmarker.task`, `blaze_face_short_range.tflite` (vendored)
- `native/models/face_detection_yunet_2023mar.onnx` (vendored)
- `web/src/lib/face/detector.ts`, `native/cpp/src/facedetect.cpp`
