# native — Blood + C++ face detection

Desktop/embedded counterpart to `../web`. Blood orchestrates; C++ does the
pixels. The two halves meet at a plain C ABI (`cpp/include/facedetect.h`).

```
native/
├── blood/            # Blood package `facees.detect`
│   ├── package.blood #   ffi { symbols, libs, lib_dirs }
│   ├── sys.blood     #   extern service Sys -> fd_* C functions
│   ├── detect.blood  #   validated wrapper + linear Detector + JSON report
│   ├── ppm.blood     #   pure-Blood P6 PPM decoder
│   ├── main.blood    #   CLI entry
│   ├── detect_tests.blood
│   └── lib/          #   facedetect.lib + runtime DLLs staged here (gitignored)
├── cpp/
│   ├── include/facedetect.h   # extern "C" API (the ABI contract)
│   ├── src/facedetect.cpp     # OpenCV YuNet (cv::FaceDetectorYN)
│   ├── src/cli.cpp            # standalone C++ smoke test
│   ├── CMakeLists.txt         # builds facedetect (SHARED) + facedetect_cli
│   └── build-msvc.bat         # cmake-free Windows build vs prebuilt OpenCV
├── models/             # face_detection_yunet_2023mar.onnx (vendored)
└── samples/face.ppm    # lena test frame (ready-to-run CLI input)
```

## Division of labor

- **C++** owns inference: OpenCV `FaceDetectorYN` (YuNet), RGB→BGR, returns
  `FdBox{x,y,w,h,score}` through a caller-owned buffer — no OpenCV types in the
  ABI, no allocations crossing the boundary.
- **Blood** owns everything else: CLI args, file I/O, PPM decoding, the
  detector's lifetime (a `linear` struct the compiler forces you to `close`),
  input validation, and JSON output via `@derive(std.Json)`.

## Build

1. **C++ library.** Needs OpenCV (`opencv_objdetect`, `dnn`, `imgproc`, `core`).

   **Windows (verified, no cmake):** extract the official prebuilt pack
   (`opencv-*-windows.exe -o<dir> -y`) and run:
   ```bat
   cd cpp
   build-msvc.bat                    :: defaults to %USERPROFILE%\opencv\opencv
   ```
   This builds `facedetect.dll` + import `facedetect.lib` + `facedetect_cli.exe`
   and stages the lib plus runtime DLLs (`facedetect.dll`,
   `opencv_world*.dll`) into `blood/lib/`.

   Or with cmake (vcpkg or the prebuilt pack):
   ```sh
   cd cpp
   cmake -B build -DCMAKE_TOOLCHAIN_FILE=<vcpkg>/scripts/buildsystems/vcpkg.cmake  # vcpkg
   cmake -B build -DOpenCV_DIR=<opencv>/build/x64/vc16/lib                         # prebuilt
   cmake --build build --config Release
   ```

   **Linux:** `sudo apt install libopencv-dev`, then `cmake -B build && cmake
   --build build`; copy `libfacedetect.so` into `blood/lib/`.

   The library is SHARED so OpenCV stays inside the ABI boundary — the Blood
   side links only `facedetect`. At runtime the DLLs must sit beside the Blood
   exe or on `PATH` (`blood/lib/` works from the package dir).

   Optional smoke test without Blood:
   ```sh
   PATH=blood/lib:$PATH cpp/build/facedetect_cli models/face_detection_yunet_2023mar.onnx photo.jpg
   ```

2. **Blood.** Install the toolchain (`install.ps1` /
   `curl -fsSL https://blood-lang.org/install.sh | sh`), then:
   ```sh
   cd blood
   blood check . && blood lint .     # no native lib needed
   PATH="$PWD/lib:$PATH" blood test  # links facedetect, runs tests
   PATH="$PWD/lib:$PATH" blood run -- ../samples/face.ppm ../models/face_detection_yunet_2023mar.onnx
   ```

   Input is P6 PPM (keeps the demo dependency-free):
   ```sh
   ffmpeg -i photo.jpg -pix_fmt rgb24 face.ppm
   ```

## Interop with the web app

The CLI's stdout JSON (`{"width","height","faces":[{x,y,w,h,score}]}`, pixel
coords) is the shared contract — schema in `../shared/report.schema.json`.
The web app's **Native replay** section renders it: upload the report (plus the
source image), or hit *Load bundled sample*. A future daemon can emit the same
shape over WebSocket/stdout and reuse this renderer unchanged.

```sh
cd native/blood
blood run -- ../samples/face.ppm ../models/face_detection_yunet_2023mar.onnx > report.json
# then: web app -> Native replay -> report.json (+ native-sample.png)
```

## Verified

Blood 0.0.26 + MSVC 19.29 + OpenCV 4.10 (vc16 prebuilt), windows-x64:
`blood check`, `blood lint` (0 findings), `blood test` (3/3) and `blood run`
all pass against the real `facedetect.dll`. On `samples/face.ppm` (lena
512×512) both `blood run` and `facedetect_cli` emit the same detection:
`{"x":208.2,"y":183.3,"w":145.3,"h":206.2,"score":0.909}` — replayed in the
web app's Native replay section (`web/public/native-sample.json`).
