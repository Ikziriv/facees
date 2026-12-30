# Experiments

Reproducible experiment reports. Each experiment is one numbered file:

```
NNN-short-name.md
```

## Template

```markdown
# EXP-NNN: <title>

**Date:** YYYY-MM-DD
**Status:** draft | verified | superseded
**Question:** <what this answers>

## Setup
- Hardware: <CPU/GPU/RAM>
- OS/toolchain: <versions>
- Input: <exact input files/params>
- Command: <exact command>

## Result
<raw output / table>

## Measurement notes
<what the number includes/excludes — e.g. "includes process start + model load">

## Conclusion
<answer to the question>

## Reproduce
<one-liner someone can run>
```

## Rules

- One question per experiment. If you're asking two things, write two files.
- Raw output goes in verbatim — summarize below it, don't edit it.
- State what the measurement **includes** (a cold-start number is fine if you say so).
- If a result is later found wrong, mark `Status: superseded` and link the new experiment — never silently edit numbers.

## Index

| # | Title | Status |
|---|-------|--------|
| [001](./001-yunet-cli-benchmark.md) | YuNet CLI cold-run benchmark on lena 512×512 | verified |
