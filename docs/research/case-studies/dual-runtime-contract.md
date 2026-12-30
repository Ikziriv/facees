# Case Study: One Contract, Two Runtimes

| Version | Date | Status |
|---------|------|--------|
| 0.1.0 | 2026-12-30 | Describes shipped design |

## Context

facees has two runtimes that never share code:

- **Web** — Svelte 5 + MediaPipe FaceLandmarker (478 landmarks, blendshapes, head pose): the full product.
- **Native** — Blood orchestrating C++/OpenCV YuNet over a C ABI: a minimal detection pipeline.

They needed to interoperate without either runtime depending on the other's internals.

## Problem

How do you get a Blood+C++ CLI's output rendered by a web app without:

- serializing across a language boundary more complex than necessary,
- coupling the web renderer to OpenCV or Blood types,
- or building a transport (sockets, files, IPC) that the demo doesn't need?

## Design

**One artifact: `shared/report.schema.json`.**

- **Producer side (native).** The C ABI exposes only `fd_create / fd_detect / fd_destroy` with a caller-owned `FdBox` buffer — no OpenCV types, no cross-boundary allocation. Blood validates inputs, owns the `linear Detector` lifetime (compiler-forced `close`), and emits `{"width","height","faces":[…]}` on stdout via `@derive(std.Json)`. Plain stdout JSON = no transport code at all.
- **Contract.** JSON Schema draft 2020-12, committed to `shared/` — the only file both runtimes "see."
- **Consumer side (web).** `report.ts` re-validates the shape at runtime (`Number.isFinite` on every field, throws on malformed) — the schema documents intent, the parser enforces it. `drawReportBoxes` draws report entries on the image, reusing the same overlay path as live detections.

## Why it works

| Decision | Payoff |
|----------|--------|
| stdout JSON, not a socket or file protocol | Zero transport code; `blood run -- f.ppm > report.json` is the whole integration |
| Schema file + independent runtime validation | Contract is documented *and* enforced without codegen or a shared lib |
| Caller-owned buffer at the ABI | No ownership bugs across languages; `linear Detector` makes the lifetime a compile error |
| Same renderer for live + replay | Future daemon emitting the same shape needs **zero** renderer changes |

## Trade-offs accepted

- Contract is detection-level only (`x,y,w,h,score`) — landmarks can't cross it. Acceptable: the native side's job is detection proof, not effects (see [model-selection.md](../model-selection.md)).
- One-shot CLI reloads the model per run (~191 ms cold, [EXP-001](../experiments/001-yunet-cli-benchmark.md)) — fine for demo/batch; a daemon is the documented upgrade path.
- PPM-only input on the Blood side (dependency-free decoder) — the C++ `facedetect_cli` accepts jpg/png via `cv::imread` for convenience.

## Verified

`blood run` and `facedetect_cli` emit byte-identical detections on `samples/face.ppm` (`score 0.909`), rendered by the web app's Native replay (`web/public/native-sample.json`).

## Files

- Contract: `shared/report.schema.json`
- Producer: `native/cpp/include/facedetect.h`, `native/cpp/src/facedetect.cpp`, `native/blood/{main,detect,sys,ppm}.blood`
- Consumer: `web/src/lib/face/report.ts`, `web/src/lib/face/draw.ts`
