# Architecture Decision Records (ADRs)

One file per significant decision: `NNNN-title.md`.

```markdown
# ADR-NNNN: <title>

**Date:** YYYY-MM-DD
**Status:** proposed | accepted | superseded by ADR-XXXX

## Context
<forces at play>

## Decision
<what was decided>

## Consequences
<good and bad>
```

Rules: ADRs are immutable once accepted — supersede, don't edit. Small decisions don't need one.

## Index

| # | Decision | Status |
|---|----------|--------|
| [0001](./0001-two-runtimes-one-contract.md) | Two runtimes joined by a JSON contract, not shared code | accepted |
