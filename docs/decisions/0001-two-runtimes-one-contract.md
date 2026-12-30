# ADR-0001: Two runtimes joined by a JSON contract, not shared code

**Date:** 2026-12-30
**Status:** accepted

## Context

The product (web app) and the native pipeline (Blood + C++/OpenCV) are different languages, different processes, different lifecycles. They needed to interoperate. Options: shared library, network protocol, or a serialized document contract.

## Decision

Share exactly one artifact — `shared/report.schema.json` — and let the native side emit it on stdout while the web side validates and renders it. No shared code, no transport beyond a file/stdout.

## Consequences

- **Good:** zero coupling; the web renderer is reusable by any future producer of the same shape (e.g. a live daemon); the boundary is testable from both sides independently (`facedetect_cli`, `parseReport`).
- **Bad:** contract is limited to detection-level data; extending it (landmarks, blendshapes) requires a schema version bump and both sides updating.
- Full analysis: [../research/case-studies/dual-runtime-contract.md](../research/case-studies/dual-runtime-contract.md)
