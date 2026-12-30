# facees — Business Requirements Document (BRD)

| Version | Date | Author | Status |
|---------|------|--------|--------|
| 0.1.0 | 2026-12-30 | Ikziriv | Draft — slim BRD for a personal/OSS project |

> A BRD for a personal/open-source project documents *why it exists and who it serves*, not financial ROI. Product detail: [PRD.md](./PRD.md).

---

## 1. Executive Summary

### 1.1 Project overview

facees is an on-device, real-time face analysis and effects app. Two runtimes share one JSON detection contract: a Svelte/MediaPipe web app (packaged via Tauri for desktop and Android) and a Blood+C++/OpenCV native pipeline.

### 1.2 Problem

- Consumer face-effect apps (filters, masks, beauty) typically run through cloud SDKs or closed platforms — video or face data leaves the device, and the effects are locked to that platform.
- On-device ML demos are usually toy-grade: detection only, no real effects pipeline, and rarely packaged as a distributable app.
- Language-interop (a memory-safe orchestration language driving a native inference lib) is under-documented in the open.

### 1.3 Opportunity

Demonstrate that a polished, multi-effect, cross-platform face app can run entirely on-device — and show a clean engineering pattern for splitting orchestration (Blood) from inference (C++/OpenCV) across a stable C ABI with a shared JSON contract.

---

## 2. Business Objectives

| # | Objective | Success metric | Target |
|---|-----------|---------------|--------|
| O1 | Real-time face effects fully on-device | Runtime network requests | 0 |
| O2 | One codebase → web, desktop, Android | Platforms shipped | 3 |
| O3 | Credible effects pipeline | Distinct effect families | ≥3 (beauty, masks, shield) |
| O4 | Clean native↔web interop | Shared contract artifacts | 1 schema, both sides conform |
| O5 | Portfolio-grade engineering evidence | Doc set + verified builds | BRD/PRD/SDD/TSD + research docs |

Secondary: keep the codebase a reference for on-device ML + language interop.

---

## 3. Stakeholders

| Stakeholder | Role | Needs | Engagement |
|-------------|------|-------|------------|
| End users (creators, hobbyists) | Primary | Privacy, good-looking effects, zero setup | App UX, docs site |
| Developers studying the code | Secondary | Readable pipeline, working interop example | SDD/TSD, case study |
| Author (Ikziriv) | Owner/maintainer | Portfolio piece, experiment bed | All docs |
| Open-source community | Tertiary | MIT-licensed reference they can fork | README, schema, releases |

No external sponsors or revenue stakeholders — the "business case" is capability + reputation.

---

## 4. Functional Requirements (summary — see PRD)

| ID | Requirement | Priority |
|----|------------|----------|
| FR-01 | Live camera detection with landmark/blendshape/pose output | Must |
| FR-02 | Beauty/skin grading pipeline (looks + LUTs + sliders) | Must |
| FR-03 | 3D mask system tracking head pose | Must |
| FR-04 | Skin/lighting advice and shield HUD | Should |
| FR-05 | Native detection report emission + web replay | Must |
| FR-06 | Tauri desktop + Android packaging with updater | Should |
| FR-07 | Custom GLB mask import | Could |
| FR-08 | Live native daemon streaming reports | Won't (this release) |

## 5. Non-Functional Requirements (summary)

| ID | Requirement | Target |
|----|------------|--------|
| NFR-01 | On-device only | No runtime network calls; vendored assets |
| NFR-02 | Performance | Interactive FPS with GPU delegate; CPU fallback |
| NFR-03 | Security | Secure-context camera, signed updater, validated report input |
| NFR-04 | Portability | Windows desktop, Android, modern browsers |

---

## 6. Success Metrics

| Metric | Baseline | Target | How measured |
|--------|----------|--------|--------------|
| Runtime egress | n/a | 0 requests | DevTools network tab during use |
| Detection latency (native cold run) | — | documented | [experiments/001](../research/experiments/001-yunet-cli-benchmark.md) — measured ~191ms incl. model load |
| Test health | — | all suites green | `npm test`, `npm run check`, `blood test` |
| Cross-runtime parity | — | same detection on lena | `native-sample.json` replay |

---

## 7. Constraints & Assumptions

- **Constraints:** no backend/budget; must run offline; camera needs secure context; OpenCV runs with host privileges (no sandbox at the FFI boundary).
- **Assumptions:** users have a webcam-capable device; WebGL available; Blood toolchain available only for native development (not required to use the app).

---

## 8. Risks

| Risk | Likelihood | Impact | Mitigation |
|------|-----------|--------|------------|
| MediaPipe WASM perf on weak GPUs | Med | Med | CPU delegate fallback (implemented) |
| Unsigned Android builds distributed | Low | High | Signing configured (keystore.properties / env / CI secrets); release workflow signs on `v*` tags |
| `csp: null` weakens Tauri webview | Med | Med | Set CSP before public release (release blocker) |
| Doc drift vs code | High | Low | Docs cite exact files; version headers; update on change |

---

## 9. Document Control

| Version | Date | Author | Changes |
|---------|------|--------|---------|
| 0.1.0 | 2026-12-30 | Ikziriv | Initial slim BRD |
