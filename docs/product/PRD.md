# facees — Product Requirements Document (PRD)

| Version | Date | Author | Status |
|---------|------|--------|--------|
| 0.1.0 | 2026-12-30 | Ikziriv | Draft — documents shipped behavior |

> Business framing: [BRD.md](./BRD.md). Technical detail: [SDD](../engineering/SDD.md) and [TSD](../engineering/TSD.md).

---

## 1. Product Vision

**A private, on-device camera studio that detects faces, grades skin, and wears expressive masks — no cloud, no upload, works as a web app, desktop app, and Android app.**

### 1.1 Target users

- **Primary:** creators and hobbyists who want real-time face effects (masks, beauty looks) without sending video to a service
- **Secondary:** developers studying on-device ML pipelines (MediaPipe WASM, OpenCV, language interop)
- **Tertiary:** privacy-conscious users who want a "shield" visualization over their face

### 1.2 Product goals

1. Real-time face effects entirely on-device (no network dependency at runtime)
2. One face-analysis pipeline powering multiple effects (beauty, masks, advice, shield)
3. Cross-platform from one codebase (web, Windows desktop, Android)
4. A clean interop story: native detection results replayable in the web UI

---

## 2. User Stories

### 2.1 Camera & detection

- US-01 As a user, I want to start my camera and see my face detected instantly, so that I know the app works without setup.
- US-02 As a user, I want to see the landmark mesh and bounding box over my face, so that I can tell tracking is accurate.
- US-03 As a user, I want live FPS and face count, so that I can judge performance on my device.
- US-04 As a user, I want detection to keep working when my GPU is weak (CPU fallback), so that the app doesn't hard-fail.

### 2.2 Beauty & skin

- US-05 As a user, I want to pick a named look (Natural, Beauty, Handsome families), so that I get a coherent grade instead of tuning raw sliders.
- US-06 As a user, I want to adjust smoothing, freshness, contour, and warmth, so that I can personalize a look.
- US-07 As a user, I want filmic color grades (LUTs: glass, idol, kdrama), so that the frame looks graded, not just smoothed.
- US-08 As a user, I want live skin/lighting advice cards, so that I can improve lighting or reduce glare while framing.

### 2.3 Masks & effects

- US-09 As a user, I want to wear a 3D mask that tracks my head pose, so that it stays planted while I move.
- US-10 As a user, I want masks organized in collections (Vermilion, Anonymous, Mech helms, custom GLB), so that I can browse a theme.
- US-11 As a user, I want the app to suggest a mask matching my detected face shape, so that the fit looks right with no tuning.
- US-12 As a user, I want aura effects keyed to the mask, so that the effect reads as a single composed look.
- US-13 As a user, I want my mask fit tuning (flat/lift/dome) remembered between sessions, so that I don't re-tune every launch.

### 2.4 Creative studios

- US-21 As a user, I want a whole-frame anime cel-shade look with named scene presets, so that the frame reads as illustration, not a filter.
- US-22 As a user, I want optional procedural backdrops (sunset, city, sakura, inkwash) composited behind me with a subject outline, so that the scene reads as a cutout sticker.
- US-23 As a user, I want a robot/mech studio with frame presets (Sentinel, Vanguard, Void Unit, Brass) and an optional landmark-fitted armor helm, so that I can mechanize my appearance.
- US-24 As a user, I want per-studio sliders (cel/hatch/ink for anime; seams/plates/scanlines/glow/tint for robot), so that I can tune each preset.

### 2.4 Privacy & replay

- US-14 As a user, I want a visible shield/protection score over my face, so that I can see how "covered" I am.
- US-15 As a user, I want to upload a native detection report (or load the bundled sample) and see it drawn on the image, so that I can verify the native pipeline's output.
- US-16 As a user, I want nothing to leave my device, so that I can use the app offline with confidence.

### 2.5 Platform

- US-17 As a desktop user, I want a native Windows app, so that I don't need a browser.
- US-18 As an Android user, I want the same app on my phone, so that I can use it on the go.
- US-19 As a desktop user, I want signed auto-updates, so that I stay current safely.
- US-20 As a user, I want a focus mode that hides the hero, replay, and credits sections, so that the app is just the camera studio; my preference persists between sessions. Focus is also entered automatically while a session runs, exits on Escape, and crossfades via the View Transitions API (skipped under `prefers-reduced-motion`).

---

## 3. Functional Specifications

### 3.1 Camera stage

- **Start camera** → `getUserMedia` → video element → FaceLandmarker `detectForVideo` loop (GPU delegate, CPU fallback).
- **Sources:** live `camera` or still `sample` image; running modes VIDEO / IMAGE respectively.
- **Stage views:** inline, thumbnail, fullscreen (`stageView`).
- **HUD:** face count, FPS, active expressions (from blendshapes), detected face shape.

### 3.2 Effects dock

- Collapsible dock (`dockExpanded` with auto-collapse timer).
- Studio tabs (`ATTRIBUTE_GROUPS`): Skin Studio (`natural | beauty | handsome`), Mask Studio, Anime Studio, Robot Studio.
- Per-category look presets (`getLookPreset`), sliders defined by `SliderSpec`.
- Mask controls: mask picker (`activeMaskId`), scale/depth/flatness/lift/dome, `autoMaskShape` toggle, aura style.
- Anime Studio: `ANIME_CATALOG` presets → `AnimeGrade` (ink, cel, edge, sat, hatch) + `faceKeep` chip; `ANIME_SCENES` backdrops and subject outline drive `PersonSegmenter` (lazy-loaded `selfie_segmenter.tflite`) for person/background compositing.
- Robot Studio: `ROBOT_CATALOG` presets → `RobotGrade` (seam, plate, scan, glow, tint, edge); optional mech helm (`mech-*` masks) auto-equipped on entry via `activeMechId`.
- Focus mode: `focus` = manual `focusMode` ∨ `sessionFocus`; `focusMode` persists to `localStorage` under `facees-focus-mode`.
- Shell tune (`flat`/`lift`/`dome`) persists to `localStorage` under `mask-shell-tune`, clamped to safe ranges on load; falls back to session-only if storage is unavailable (private mode).

### 3.3 Skin analysis & advice

- `SkinMetrics` (protection 0–100, exposure, evenness, status) computed per frame from the face ROI.
- `buildAdvice` returns ≤4 cards, ordered warn > tip > ok, deterministic; `SKIN_GUIDE` supplies educational content.

### 3.4 Native replay

- Accepts uploaded `report.json` + source image, or bundled sample (`web/public/native-sample.json`).
- Validates via `parseReport`; draws `drawReportBoxes` on the image — same renderer path as live detections.

### 3.5 Platform shell (Tauri)

- Desktop window 800×600, resizable, `useHttpsScheme` (secure context for camera).
- Android: CAMERA permission declared; release builds unsigned until signing configured.
- Updater: minisign-signed, checks GitHub Releases `latest.json`.

---

## 4. Non-Functional Specifications

| Area | Target |
|------|--------|
| Performance | Real-time on mid-range webcam (GPU delegate); CPU fallback must remain interactive |
| Privacy | Zero network egress at runtime; all models/WASM vendored |
| Reliability | GPU→CPU fallback; malformed report upload rejected cleanly |
| Compatibility | Chrome/Edge/Firefox (WebGL), Windows 10+ (WebView2), Android (WebView) |
| Usability | One-click camera start; named looks before raw sliders; dock auto-collapses |

---

## 5. UI Notes

Single-screen app: stage canvas stack (WebGL beauty layer → Three.js mask layer → Canvas2D overlay) + collapsible control dock + advice cards + `AsciiRain` ambient background. `Header.svelte` holds branding + theme toggle (`theme.svelte.ts` store) + focus-mode toggle (`aria-pressed`, always reachable).

---

## 6. Acceptance Criteria

### 6.1 Camera start (US-01)

```gherkin
Given the app is open on localhost or HTTPS
When I click "Start camera" and grant permission
Then the video shows my face with a landmark overlay within 3 seconds
```

### 6.2 Look selection (US-05)

```gherkin
Given the camera is running
When I select "beauty-glass"
Then the beauty params update to that preset and the frame re-grades without restart
```

### 6.3 Mask tracking (US-09)

```gherkin
Given the camera is running and a mask is selected
When I rotate and translate my head
Then the mask follows via the head-pose matrix without visible lag or jitter
```

### 6.4 Auto face-shape (US-11)

```gherkin
Given autoMaskShape is on
When a face is detected
Then detectedFaceShape is set and a matching mask preset is applied
```

### 6.5 Native replay (US-15)

```gherkin
Given the Native replay section
When I load the bundled sample report
Then the stored face boxes render on the sample image
And a malformed JSON upload is rejected with an error message
```

### 6.6 Offline (US-16)

```gherkin
Given the app is loaded
When I disconnect the network
Then camera, detection, effects, and replay all keep working
```

---

## 7. Out of Scope

- Cloud inference, accounts, galleries, sharing/export to social
- Recording/export of processed video (not implemented)
- Multiple simultaneous runtimes (native is CLI/demo, not a live daemon — yet)
- iOS/macOS packaging (camera-usage plist not yet configured)

---

## 8. Release Criteria

- [ ] `npm run check` and `npm test` clean in `web/`
- [ ] `blood check`, `blood lint`, `blood test` clean in `native/`
- [ ] Camera works over `https://tauri.localhost` in desktop build
- [x] Android release signing configured (`keystore.properties` / `FACEES_KEYSTORE_*` / CI secrets)
- [x] CI release workflow (`v*` tag → bundles + `latest.json`)
- [ ] CSP set in `tauri.conf.json` (currently `null`)

---

## 9. Document Control

| Version | Date | Author | Changes |
|---------|------|--------|---------|
| 0.1.0 | 2026-12-30 | Ikziriv | Initial — shipped behavior documented |
