# facees — Technical Specification Document (TSD)

| Version | Date | Author | Status |
|---------|------|--------|--------|
| 0.1.0 | 2026-12-30 | Ikziriv | Draft — describes as-built system |

> Architecture rationale lives in [SDD.md](./SDD.md). Business/product context lives in [BRD](../product/BRD.md) and [PRD](../product/PRD.md). This document specifies interfaces, contracts, data formats, and build/test procedures — the "how" an engineer needs to work on or integrate with the system.

---

## 1. Technical Overview

facees runs face analysis in two independent runtimes joined by a single JSON contract:

| Runtime | Language / Stack | Model | Output |
|---------|-----------------|-------|--------|
| `web/` | Svelte 5 + TypeScript + Vite 8, Three.js, MediaPipe `@mediapipe/tasks-vision` 1.5 | BlazeFace + 478-pt mesh + 52-blendshape head (`face_landmarker.task`) | Live canvas render + HUD metrics |
| `native/` | Blood (orchestration) + C++17 via C ABI, OpenCV 4.10 | YuNet `cv::FaceDetectorYN` (`face_detection_yunet_2023mar.onnx`) | JSON report on stdout |
| `shared/` | JSON Schema draft 2020-12 | — | `report.schema.json` |

Everything runs **on-device**. No network calls at runtime: WASM runtime, models, and fonts are vendored.

---

## 2. Technology Stack

### 2.1 Web runtime (`web/`)

| Dependency | Version | Purpose |
|-----------|---------|---------|
| `svelte` | ^5.62 | UI (runes) |
| `@mediapipe/tasks-vision` | ^1.5.0 | FaceLandmarker inference (WASM + GPU delegate) |
| `three` | (see package.json) | 3D mask rendering (GLB + procedural) |
| `@tauri-apps/cli` | ^2.13.1 | Desktop/Android shell |
| `@tauri-apps/plugin-updater` | ^2.14.1 | Signed auto-updates via GitHub Releases |
| `vite` | ^8.4.5 | Dev server + build |
| `typescript` | ~6.0.3 | Language |
| `svelte-check` | ^4.8.1 | Typecheck gate |

Test runner: `node --experimental-strip-types --test src/**/*.test.ts` (no external test dep).

### 2.2 Native runtime (`native/`)

| Component | Version | Purpose |
|-----------|---------|---------|
| Blood toolchain | 0.0.26 (verified) | CLI, validation, PPM decode, JSON emit |
| MSVC | 19.29 (verified) | C++ build (`build-msvc.bat`, no cmake needed) |
| OpenCV | 4.10 vc16 prebuilt | YuNet inference (`opencv_world4100.dll`) |
| YuNet model | `face_detection_yunet_2023mar.onnx` (vendored) | Face detection |

---

## 3. Interface & Contract Definitions

### 3.1 Shared JSON detection report — `shared/report.schema.json`

The single contract between runtimes. Emitted by `facees.detect` (Blood) and `facedetect_cli` (C++); consumed by the web app's Native replay via `web/src/lib/face/report.ts`.

```json
{
  "width": 512,
  "height": 512,
  "faces": [{ "x": 208.2, "y": 183.3, "w": 145.3, "h": 206.2, "score": 0.909 }]
}
```

| Field | Type | Constraints |
|-------|------|-------------|
| `width`, `height` | integer | ≥ 1, source image dimensions |
| `faces[]` | array | may be empty |
| `faces[].x`, `.y` | number | top-left origin, pixel coords |
| `faces[].w`, `.h` | number | > 0 |
| `faces[].score` | number | 0..1 confidence |

Consumer-side validation (`parseReport`) checks `Number.isFinite` on all fields and throws on malformed input — the web app does not trust the file.

### 3.2 C ABI — `native/cpp/include/facedetect.h`

Pure C boundary; no OpenCV types cross it.

```c
typedef struct FdBox { float x, y, w, h, score; } FdBox;  // 20 bytes, @repr(C)
typedef uintptr_t fd_handle;

FD_API fd_handle fd_create(const char *model_path, float score_threshold);
FD_API int32_t  fd_detect(fd_handle, const uint8_t *rgb,
                          int32_t width, int32_t height,
                          FdBox *out, int32_t max_boxes);
FD_API void     fd_destroy(fd_handle);
```

| Function | Contract |
|----------|----------|
| `fd_create` | Returns non-zero handle on success, `0` on failure. Caller owns the handle. |
| `fd_detect` | `rgb` = packed `width*height*3` bytes. `out` = caller buffer sized `max_boxes`. Returns face count ≥ 0, or `-1` on error. **No allocations cross the boundary.** |
| `fd_destroy` | Frees the handle. Must be called exactly once per handle. |

Symbol export: `FD_API` → `__declspec(dllexport/dllimport)` on Windows (`FACEDETECT_BUILD`), empty elsewhere.

### 3.3 Blood FFI binding — `native/blood/package.blood`

```text
Package facees.detect
caps: [.Fs, .Env, .Stdio]
ffi.symbols: [fd_create, fd_detect, fd_destroy]
link: lib_dirs ["lib"], libs ["facedetect"]   (windows/linux/macos)
```

`Detector` is a `linear struct` — the compiler forces exactly one `close`, so a leaked handle is a compile error, not a runtime bug. `FdBox` is `@repr(C)` pinned to the C layout.

### 3.4 Web detector factory — `web/src/lib/face/detector.ts`

```ts
createFaceLandmarker(options?: DetectorOptions): Promise<FaceLandmarker>
```

| Option | Default | Effect |
|--------|---------|--------|
| `numFaces` | 4 | Max simultaneous faces |
| `blendshapes` | true | 52 expression scores |
| `transformationMatrices` | true | 4×4 head-pose for AR placement |
| `runningMode` | `'VIDEO'` | `VIDEO` for stream, `IMAGE` for stills |

Delegate: tries `GPU`, falls back to `CPU`. Confidences: detection 0.45, presence 0.45, tracking 0.35. Assets load from `/wasm` and `/models/face_landmarker.task` (vendored — no CDN).

Related vendored models under `web/public/models/`: `blaze_face_short_range.tflite` (short-range detector) and `selfie_segmenter.tflite` (person segmentation for Anime Studio backdrops/outline — lazy-loaded only when a backdrop or outline is requested; the app degrades to the `real` backdrop if the model is absent).

Client persistence (`localStorage`): `mask-shell-tune` (mask fit flat/lift/dome) and `facees-focus-mode` (manual focus-mode toggle). Both are best-effort — private-mode storage failures degrade to session-only state.

### 3.5 Key internal APIs (web)

| Module | API | Purpose |
|--------|-----|---------|
| `face/report.ts` | `parseReport(raw)`, `loadReport(file)` | Validate + parse native report |
| `face/mask.ts` | `SkinMask`, `faceWarpFrame`, `warpAnchors`, landmark loops | Skin/face geometry for shader pipeline |
| `face/beauty.ts` | `BeautyRenderer` (WebGL) | `BeautyParams`: smooth, detailKeep, fresh, warmth, contour, clarity, shield, bright, vline, warp[4], makeup[4], lut, toon, mech, scene, outline, time |
| `face/attributes.ts` | `LookId`, `LookGrade`, `ANIME_CATALOG`, `ROBOT_CATALOG`, `ANIME_SCENES`, `ATTRIBUTE_GROUPS` | Look, anime-scene & mech-frame presets as data |
| `face/segmenter.ts` | `PersonSegmenter` (`init`, `segmentForVideo`, `canvas`) | Selfie-segmentation person mask → `u_person` texture for anime backdrops/outline |
| `face/luts.ts` | `LutId` = `glass \| idol \| kdrama`, `getLutPixels` | Runtime-baked 16³ LUT atlas (256×16 RGBA, ~16 KB) |
| `face/advice.ts` | `buildAdvice(input)`, `SKIN_GUIDE` | ≤4 advice cards, warn > tip > ok, deterministic |
| `face/shield.ts` | `ShieldOverlay` | Protection score 0–100, amber→teal lerp |
| `face/masks/renderer.ts` | `MaskRenderer` (Three.js) | GLB/procedural mask fit from head-pose matrix |
| `face/masks/catalog.ts` | `MASK_CATALOG`, `MaskId`, `getMaskPreset` | Preset masks across vermilion/anonymous/mech collections + procedural fallbacks |
| `face/draw.ts` | `drawFaces`, `drawReportBoxes`, `landmarkBounds` | Canvas2D overlay: mesh, contours, boxes |

### 3.6 Native CLI surface

```text
blood run -- <image.ppm> [model.onnx] [max_faces]
facedetect_cli <model.onnx> <image> [max_faces]
```

Both emit the §3.1 JSON on stdout. `facedetect_cli` additionally accepts jpg/png (uses `cv::imread`); the Blood CLI accepts P6 PPM only (dependency-free decoder).

---

## 4. Data Flow

### 4.1 Web live pipeline

```
getUserMedia ──► video element ──► FaceLandmarker.detectForVideo (GPU|CPU)
                                       │ 478 landmarks + 52 blendshapes + 4×4 pose
        ┌──────────────────────────────┼───────────────────────────────┐
        ▼                              ▼                               ▼
  BeautyRenderer (WebGL)      MaskRenderer (Three.js)          Canvas2D overlay
  skin grade + LUT            mask fit + aura                  mesh/boxes + Shield HUD
        └──────────────────────────────┼───────────────────────────────┘
                                       ▼
                            composited stage + advice cards + FPS HUD
```

### 4.2 Native pipeline

```
blood run -- face.ppm
   │  std.sys.Fs.read ──► parse_ppm (pure Blood, P6)
   │  create(model, 0.7) ──► Sys.fd_create ──► fd_create ──► cv::FaceDetectorYN
   │  detect(...) ──► Sys.fd_detect ──► fd_detect ──► FdBox[]
   │  close(det)   (linear — compiler-enforced)
   ▼  to_report ──► std.json.encode ──► stdout
{"width":512,"height":512,"faces":[{"x":208.2,"y":183.3,"w":145.3,"h":206.2,"score":0.909}]}
```

### 4.3 Cross-runtime flow (Native replay)

```
native CLI stdout ──► report.json ──► web upload / bundled sample
                                  ──► parseReport ──► drawReportBoxes on source image
```

---

## 5. Implementation Guidelines

- **ABI discipline:** nothing heap-allocated crosses `facedetect.h`; caller owns `out` buffer and handle lifetime.
- **Pixel formats:** C++ expects packed RGB (`cvtColor` BGR→RGB happens inside `fd_detect` impl side for OpenCV). Blood PPM decoder emits RGB24.
- **Validation at trust boundaries:** `parseReport` re-validates schema fields on the web side; Blood wrapper validates dimensions and buffer sizes before FFI.
- **NUL termination:** Blood pushes `\0` on the model path before `fd_create`.
- **Trust note:** `ffi` links run with host privileges — Blood does not sandbox OpenCV (`package.blood` comment).

---

## 6. Testing Strategy

| Layer | Runner | Command | Current |
|-------|--------|---------|---------|
| Web units | node:test | `cd web && npm test` | `advice.test.ts`, `attributes.test.ts`, `masks/shape.test.ts` |
| Web types | svelte-check + tsc | `cd web && npm run check` | gate |
| Native units | Blood | `cd native/blood && PATH="$PWD/lib:$PATH" blood test` | 3/3 (`detect_tests.blood`) |
| Native smoke | C++ CLI | `facedetect_cli <model> <image>` | verified on lena sample |
| Contract | manual | `blood run … > report.json` → Native replay | `web/public/native-sample.json` |

Verified toolchain combo (windows-x64): Blood 0.0.26 + MSVC 19.29 + OpenCV 4.10 vc16 — `blood check`, `blood lint` (0 findings), `blood test` 3/3, `blood run` all pass against `facedetect.dll`.

---

## 7. Build & Deployment

| Target | Command | Output |
|--------|---------|--------|
| Web dev | `cd web && npm run dev` | Vite dev server (localhost — camera needs secure context) |
| Web build | `npm run build` | `dist/` |
| Desktop | `npm run tauri build` | NSIS + MSI in `src-tauri/target/release/bundle/` |
| Android | `npm run tauri android build` | APK + AAB — signed via `gen/android/keystore.properties` (gitignored) or `FACEES_KEYSTORE_*` env vars |
| CI release | tag `v*` → `.github/workflows/release.yml` | Windows (nsis+msi), macOS (dmg+app), Linux (appimage+deb), signed APK+AAB; drafts GitHub release + `latest.json` |
| Native lib | `cd native/cpp && build-msvc.bat` | `facedetect.dll` + staged into `blood/lib/` |
| Native CLI | `cd native/blood && blood run -- …` | JSON on stdout |

Tauri: `com.ikziriv.facees`, `useHttpsScheme: true` (secure context for `getUserMedia`), updater pubkey → GitHub Releases `latest.json`, `android.permission.CAMERA` declared. The updater check runs on launch in `web/src/main.ts` (`import('@tauri-apps/plugin-updater').then(({ check }) => check())`, desktop-only). Android release signing reads `keystore.properties` or `FACEES_KEYSTORE_*` env vars; CI secrets: `TAURI_SIGNING_PRIVATE_KEY`, `FACEES_KEYSTORE_BASE64`, `FACEES_KEYSTORE_*`. iOS init still requires macOS + `NSCameraUsageDescription`.

---

## 8. Security & Privacy Checklist

- [x] All inference on-device; no telemetry, no CDN (assets vendored)
- [x] Camera requires secure context (localhost/HTTPS/`tauri.localhost`)
- [x] Report upload validated (`parseReport` throws on malformed)
- [x] C ABI: no allocations/ownership cross the boundary
- [x] Signed Tauri updater (minisign pubkey, `requireSignedVersion`, checked on launch)
- [x] Android release signing configured (keystore.properties / `FACEES_KEYSTORE_*` env / CI secrets)
- [ ] `csp: null` in tauri.conf.json — set a CSP before shipping

---

## 9. Document Control

| Version | Date | Author | Changes |
|---------|------|--------|---------|
| 0.1.0 | 2026-12-30 | Ikziriv | Initial — extracted from code, runtimes verified |
