# facees Documentation

On-device, real-time face analysis and effects — two runtimes, one JSON contract.

## Document map

| Doc | Audience | What's in it |
|-----|----------|--------------|
| [product/BRD.md](./product/BRD.md) | Everyone | Why the project exists, stakeholders, objectives, risks (slim — OSS project) |
| [product/PRD.md](./product/PRD.md) | Product/dev | Vision, personas, user stories, acceptance criteria, scope |
| [engineering/SDD.md](./engineering/SDD.md) | Dev | Architecture, components, design decisions, data flow |
| [engineering/TSD.md](./engineering/TSD.md) | Dev/integrator | C ABI, JSON contract, APIs, build matrix, testing, security checklist |
| [research/model-selection.md](./research/model-selection.md) | Dev/curious | Why FaceLandmarker (web) vs YuNet (native) |
| [research/experiments/](./research/experiments/README.md) | Dev | Reproducible benchmark reports |
| [research/case-studies/dual-runtime-contract.md](./research/case-studies/dual-runtime-contract.md) | Dev | How the two runtimes interoperate |
| [decisions/](./decisions/README.md) | Dev | ADRs — one file per significant decision |

## Reading order

- **New to the project:** BRD → PRD → SDD → TSD
- **Building on it:** TSD → SDD → relevant case study
- **Evaluating it (portfolio/study):** PRD → case studies → experiments

## Conventions

- Docs describe the code as built; when they disagree, the code wins and the doc gets a version bump.
- Every doc carries a version header. Update the header when the doc changes.
- Experiments are immutable once `verified` — supersede, don't rewrite numbers.
- Product/technical claims cite the file that implements them.

## Root docs

- [README.md](https://github.com/Ikziriv/facees/blob/main/README.md) — project overview + run instructions
- [shared/report.schema.json](https://github.com/Ikziriv/facees/blob/main/shared/report.schema.json) — the contract
- [native/README.md](https://github.com/Ikziriv/facees/blob/main/native/README.md) — native build/verify steps
- [web/README.md](https://github.com/Ikziriv/facees/blob/main/web/README.md) — web app notes
