# EXP-001: YuNet CLI cold-run benchmark on lena 512×512

**Date:** 2026-12-30
**Status:** verified
**Question:** What does the native C++ detector return on the bundled sample, and how long does a cold CLI invocation take?

## Setup

- Hardware: Windows x64 workstation (see Measurement notes — CPU model not captured; refine on re-run)
- OS/toolchain: Windows, MSVC 19.29 build, OpenCV 4.10 vc16 prebuilt
- Model: `native/models/face_detection_yunet_2023mar.onnx`
- Input: `native/samples/face.ppm` (lena, 512×512, P6→loaded via `cv::imread` by the CLI)
- Command:
  ```sh
  cd native/blood
  PATH="$PWD/lib:$PATH" ../cpp/build/facedetect_cli.exe \
    ../models/face_detection_yunet_2023mar.onnx ../samples/face.ppm
  ```

## Result

Detection output (verbatim):

```json
{"width":512,"height":512,"faces":[{"x":208.2,"y":183.3,"w":145.3,"h":206.2,"score":0.909}]}
```

Timing: **3819.7 ms for 20 sequential invocations ≈ 191 ms per run.**

## Measurement notes

- The 191 ms is a **cold end-to-end number**: process start + `cv::imread` decode + `fd_create` (ONNX model load) + one `fd_detect` + teardown. Inference alone is a small fraction — the CLI reloads the model every run.
- This matches the behavior a real integration should expect per cold start, not per frame. A long-lived process amortizes `fd_create` to once.
- Verified against the documented expected value in `native/README.md` — identical box and score, and identical to `web/public/native-sample.json` (the bundled replay sample).

## Conclusion

1. The C ABI + YuNet pipeline produces correct, schema-conformant output on the reference sample.
2. Cold-start cost is dominated by model load, so the CLI shape is fine for batch/demo use; a streaming daemon would keep the handle alive and only pay `fd_detect` per frame.
3. Cross-runtime parity holds: Blood `run` and `facedetect_cli` emit the same detection (per `native/README.md`), and the web replay renders it.

## Reproduce

```sh
cd native/blood
PATH="$PWD/lib:$PATH" ../cpp/build/facedetect_cli.exe \
  ../models/face_detection_yunet_2023mar.onnx ../samples/face.ppm
```

Timing (20 runs):

```powershell
Measure-Command { 1..20 | % {
  ../cpp/build/facedetect_cli.exe ../models/face_detection_yunet_2023mar.onnx ../samples/face.ppm | Out-Null
} }
```
