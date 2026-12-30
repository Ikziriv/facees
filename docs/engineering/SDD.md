# facees — Software Design Document (SDD)

| Version | Date | Author | Status |
|---------|------|--------|--------|
| 0.1.0 | 2026-12-30 | Ikziriv | Draft — describes as-built system |

> This document covers **architecture and design decisions**. Interface signatures, contracts, and build steps live in [TSD.md](./TSD.md); product rationale in [../product/PRD.md](../product/PRD.md).

---

## 1. Introduction

### 1.1 Purpose

facees is an on-device, real-time face analysis and effects application. It detects faces, tracks a dense landmark mesh with expression blendshapes, and renders a live effects pipeline: skin grading ("looks"), 3D masks, aura FX, and a privacy/shield HUD. A second, independent runtime (Blood + C++ over a C ABI) performs OpenCV YuNet detection and emits a shared JSON report the web app replays.

### 1.2 Scope

The whole system: `web/` (Svelte 5 app + Tauri shell), `native/` (Blood CLI + C++ inference lib), `shared/` (JSON contract).

### 1.3 Definitions

| Term | Definition |
|------|------------|
| FaceLandmarker | MediaPipe task: BlazeFace detect → 478-pt mesh → blendshapes + head pose |
| Blendshape | One of 52 facial-expression scores (smile, brow, squint…) |
| Report | Shared JSON detection report (`shared/report.schema.json`) |
| SkinMask | 256×256 face-region texture driving beauty shader channels |
| Look | A named `LookGrade` preset (natural/beauty/handsome families) |
| LUT | 16³ runtime-baked color-grading atlas applied as a final grade |
| `linear` (Blood) | Type that must be consumed exactly once — compile-time RAII |

---

## 2. System Architecture

### 2.1 High-level

```
┌──────────────────────────── facees ─────────────────────────────┐
│                                                                 │
│   web/ (Svelte 5 + TS, Tauri 2 shell)          native/          │
│   ┌──────────────────────────────┐            ┌───────────────┐ │
│   │ App.svelte (orchestrator)    │            │ Blood CLI     │ │
│   │  camera → detect → render    │            │  args/IO/PPM  │ │
│   ├──────────────────────────────┤            │  validation   │ │
│   │ detector  draw  mask         │            │  JSON emit    │ │
│   │ beauty  attributes luts      │            ├─────── C ABI ─┤ │
│   │ advice  shield report        │            │ C++ / OpenCV  │ │
│   │ masks/ (three.js renderer)   │            │ YuNet detect  │ │
│   └──────────┬───────────────────┘            └───────┬───────┘ │
│              │                                        │         │
│              └────────────► shared/report.schema.json ◄┘         │
│                     Native replay renders native output          │
└─────────────────────────────────────────────────────────────────┘
```

The two runtimes are **decoupled by design**: they share exactly one artifact — the JSON report — not code, not a process, not a protocol.

### 2.2 Design patterns

| Pattern | Where | Why |
|---------|-------|-----|
| Contract/data pipe | `report.schema.json` | Two runtimes interoperate without sharing code; a future daemon emitting the same shape needs zero renderer changes |
| C ABI seam | `facedetect.h` | Stable FFI boundary; OpenCV types never escape; testable standalone via `facedetect_cli` |
| Linear type / RAII | `Detector` (`linear struct`) | Handle lifetime enforced at compile time — no leak, no double-free |
| Factory + graceful degradation | `createFaceLandmarker` | GPU delegate attempted, CPU fallback |
| Preset catalogue | `MASK_CATALOG`, `LOOK_CATALOG`, `ANIME_CATALOG`, `ROBOT_CATALOG`, `ANIME_SCENES`, `LUT_IDS` | Effects as data; new looks/masks/scenes are entries, not code paths |
| Strategy | `MaskRenderer` GLB vs procedural mesh | Same fit/placement code, swappable geometry source |

### 2.3 Technology stack

| Layer | Tech | Purpose |
|-------|------|---------|
| UI | Svelte 5 (runes), TypeScript | Single-page camera app |
| Inference (web) | MediaPipe tasks-vision, WASM+GPU delegate | Landmarks, blendshapes, pose |
| Render | Canvas2D (overlay), WebGL (beauty), Three.js (masks) | Three render paths composited |
| Shell | Tauri 2 (WebView2 / Android WebView) | Desktop + mobile packaging |
| Inference (native) | OpenCV `FaceDetectorYN` (YuNet ONNX) | Detection only |
| Orchestration | Blood 0.0.26 | CLI, FFI, linear resource handling, JSON |

---

## 3. Component Design

### 3.1 `App.svelte` — orchestrator (~3.9k LOC)

Single component owning the pipeline. Key state (runes):

- `status: idle|loading|running|error`, `sourceMode: camera|sample`
- Stage: `stageEl`, `video`, `glCanvas`, `maskCanvas`, `overlayCanvas` — three layered canvases
- Dock UI: `dockExpanded`, `stageView: inline|thumbnail|fullscreen`
- Effect selection: `activeCategory` (`FaceCategory`: natural|beauty|handsome|mask|anime|robot), `activeMaskId`/`activeMechId`, mask tuning (`maskScale/Depth/Flat/Lift/Dome`), `autoMaskShape` + `detectedFaceShape`
- Studio state: `activeAnimeId`/`animeGrade`/`animeScene`/`animeOutline`/`animeFaceClean`; `activeRobotId`/`robotGrade`; `personSegmenter` + `segmenterReady`/`segmenterFailed` (lazy init)
- Focus mode: `focus = focusMode ∨ sessionFocus` — `focusMode` is the persisted manual toggle (`facees-focus-mode` localStorage), `sessionFocus` auto-engages while a session runs; swaps hero⇄studio via View Transitions

**Design decision:** one orchestrator rather than routed screens — the app is a single live canvas with a control dock; splitting state across routes would complicate the render loop for no benefit.

### 3.2 `face/detector.ts`

Wraps `FaceLandmarker.createFromOptions`. Vendored fileset (`/wasm`), model `/models/face_landmarker.task`. GPU delegate first, CPU fallback. See TSD §3.4.

### 3.3 Render paths

**`beauty.ts` — `BeautyRenderer` (WebGL).** Shader pipeline consuming `BeautyParams`: bilateral skin smoothing with `detailKeep` grain retention, `fresh`/`warmth` tone work, `contour` via SkinMask B channel, `vline` geometric warp (anchors from `faceWarpFrame`), `warp` feature adjustments, `makeup` (blush/lip/aegyo-sal/teeth), optional `lut` atlas blend, `shield` translucent glow. Two whole-frame regrade passes sit downstream: `toon` (Anime Studio — cel bands, ink outlines, hatch, palette pop, optional `faceKeep` face blend) and `mech` (Robot Studio — posterized metal bands, Sobel panel seams, emissive accents, scanlines, bipolar brass↔teal alloy tint). `scene`/`outline`/`time` drive procedural backdrop compositing and the rim-light ring against the `u_person` segmentation texture.

**`segmenter.ts` — `PersonSegmenter`.** Wraps MediaPipe `ImageSegmenter` (`selfie_segmenter.tflite`, vendored). Lazy-initialized only when Anime Studio requests a backdrop or outline; produces a person-mask canvas uploaded as `u_person` (texture unit 4). Failure degrades gracefully — backdrop picker stays, the `real` scene just renders without compositing.

**`mask.ts` — `SkinMask`.** Builds the 256×256 region texture from landmark loops (`FACE_OVAL_LOOP`, eye/brow/lip rings). Produces `FaceLighting` (tint, brightness, direction) and `SkinMetrics` (protection 0–100, exposure, evenness, status bucket) that feed `advice.ts` and `shield.ts`.

**`masks/renderer.ts` — `MaskRenderer` (Three.js).** Fits a mask to the face using the 4×4 head-pose matrix + landmarks. Two geometry sources: vendored `.glb` (GLTFLoader) or `buildProceduralMask` fallback. Face-shape classification (`shape.ts`) can auto-pick a mask (`autoMaskShape`).

**`draw.ts` — Canvas2D overlay.** Landmark mesh (teal), contours, report boxes (rose). Also renders native-replay boxes — the same function draws both live detections and JSON report entries.

**`aura.ts` + `shield.ts` — HUD FX.** Aura styles (crimson-flame, smoke, cat-gleam, crack-pulse) keyed to mask; shield is a protection-score gauge lerping amber→teal.

### 3.4 `advice.ts` — rule engine

Pure function `buildAdvice(metrics, lighting, grade, blend, facePresent) → SkinAdvice[]`. Deterministic ordering (warn > tip > ok), capped at 4 cards. **Decision:** keep advice pure/testable — no DOM, no inference calls; hence `advice.test.ts` can assert on plain inputs.

### 3.5 `attributes.ts` + `luts.ts` — look system

`LookGrade` is the param struct; `LookId` presets (11 looks across natural/beauty/handsome) map to grades. The same pattern extends to the creative studios: `ANIME_CATALOG` (4 cel-shade presets → `AnimeGrade` + `ANIME_SCENES` procedural backdrops) and `ROBOT_CATALOG` (4 mech presets → `RobotGrade`). LUTs are baked at runtime into a 16³ atlas (~16 KB GPU upload) — cheaper than shipping texture assets and allows parametric generation.

### 3.6 Native runtime

**C++ (`facedetect.cpp`).** Thin YuNet wrapper: `cv::FaceDetectorYN::create` → `detect` → caller `FdBox[]`. BGR→RGB handled at the seam.

**Blood (`facees.detect`).** Capabilities restricted to `[.Fs, .Env, .Stdio]`. `main.blood` is ~30 lines of orchestration: read PPM → `create` → `detect` → `close` → encode JSON. All validation (dims, buffer sizes, NUL-termination) happens in the Blood wrapper, not in C++.

**Why this split exists:** it demonstrates a capability-scoped, memory-safe orchestration layer (Blood `linear` types) over an unsafe native lib — the interesting engineering, and the subject of the case study in [../research/case-studies/dual-runtime-contract.md](../research/case-studies/dual-runtime-contract.md).

---

## 4. Data Models

Primary runtime data is MediaPipe's `FaceLandmarkerResult` (landmarks, blendshapes, matrices) — transient, per-frame, never persisted. The only persistent/serialized model is the detection report (TSD §3.1). Effect presets (`MaskAttributePreset`, `LookGrade`) are static data in code, not user data.

---

## 5. State Management

Svelte 5 runes (`$state`) in the orchestrator + a small `theme.svelte.ts` store. No global state manager — the app's state is the render-loop's inputs and it lives at the single point that needs it.

Per-frame flow: `detectForVideo` → landmarks/blendshapes/pose → three renderers write to their canvases → HUD state (`faceCount`, `fps`, `expressions`, `detectedFaceShape`) updated → advice recomputed.

---

## 6. Error Handling

| Layer | Strategy |
|-------|----------|
| Detector init | GPU→CPU fallback; failure → `status = 'error'` + message |
| Camera | `getUserMedia` failure → error state with reason |
| Report upload | `parseReport` throws → surfaced to user, no partial render |
| Blood | typed `fails` (`IoError`, `Malformed`, `Overflow`, `DetectError`) — no exceptions crossing FFI |
| C ABI | return codes only (`0` handle, `-1` detect) |

---

## 7. Performance Considerations

- **Three renderers, three canvases** — beauty (WebGL), masks (Three.js), overlay (Canvas2D) composite in the DOM; each can degrade independently.
- **GPU delegate preferred** for FaceLandmarker; CPU fallback keeps the app alive on weak GPUs at lower FPS.
- **Runtime-baked LUTs** (~16 KB) avoid shipping atlas textures.
- **`numFaces` default 4** bounds per-frame inference cost.
- **Native:** single-shot CLI; model load dominates cold start (~190 ms/process invocation measured, see [experiments](../research/experiments/001-yunet-cli-benchmark.md)).

---

## 8. Security & Privacy

All inference on-device; assets vendored. See TSD §8 checklist — the open items (Android signing, Tauri CSP) are there.

---

## 9. Deployment

Web (Vite → `dist/`) wrapped by Tauri 2 → Windows installers (NSIS/MSI), Android (APK/AAB), with signed updater against GitHub Releases. `.github/workflows/release.yml` builds all desktop bundles + signed Android artifacts on every `v*` tag and drafts the GitHub release with `latest.json`; the updater check runs on app launch (`main.ts`). Native is a dev/demo runtime, not shipped to end users.

---

## 10. Document Control

| Version | Date | Author | Changes |
|---------|------|--------|---------|
| 0.1.0 | 2026-12-30 | Ikziriv | Initial — architecture as built |
