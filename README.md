# facees

Face detection, one model family, two runtimes:

| Folder | Stack | Engine |
|--------|-------|--------|
| `web/` | Svelte 5 + TypeScript + `@mediapipe/tasks-vision` | MediaPipe **FaceLandmarker** (WASM + GPU delegate): 478 landmarks, iris tracking, 52 blendshape expressions |
| `native/` | **Blood** + **C++** over a C ABI — Blood CLI/validation/JSON, C++ inference | OpenCV **YuNet** (`cv::FaceDetectorYN`) — see `native/README.md` |
| `shared/` | JSON Schema | The detection-report contract both sides speak |

The two halves meet through a JSON detection report: the Blood CLI emits it
(`blood run -- frame.ppm > report.json`), and the web app's **Native replay**
section renders it onto the source image — upload a report or hit *Load bundled
sample*. Same renderer works for a future live daemon streaming the same shape.

## Run the web app

```sh
cd web
npm install
npm run dev
```

Then open the printed URL and click **Start camera**. The WASM runtime and the
model are vendored in `web/public/` (`wasm/`, `models/`), so no CDN is needed
and nothing leaves the device.

> Camera access requires `localhost` or HTTPS.

## Desktop & mobile (Tauri 2)

The same web app ships as a desktop and Android app via Tauri — the shell in
`web/src-tauri/` wraps the built `dist/` bundle in the system webview
(WebView2 / Android WebView).

```sh
cd web
npm run tauri dev          # desktop dev window (hot reload)
npm run tauri build        # NSIS + MSI installers in src-tauri/target/release/bundle/
npm run tauri android dev  # Android (needs SDK/NDK + a device or emulator)
npm run tauri android build # APK + AAB in src-tauri/gen/android/app/build/outputs/
```

Camera notes: the manifest already declares `android.permission.CAMERA`, and
the window config serves the app over `https://tauri.localhost` so
`getUserMedia` runs in a secure context. On macOS/iOS add
`NSCameraUsageDescription` to the app plist.

Emulator troubleshooting: if the Android emulator aborts with `too many
emulator instances` while `adb devices` is empty, Windows port-exclusion
ranges (WinNAT/Hyper-V) are covering the console/ADB ports (5554+). Either
launch on a free port — `emulator -avd <name> -port 5684` — or run
`net stop winnat && net start winnat` as Administrator to clear the
reservations.

### Android release signing

`gen/android/app/build.gradle.kts` reads signing credentials from
`gen/android/keystore.properties` (gitignored — a dev keystore
`facees-release.keystore` lives next to it) or from the env vars
`FACEES_KEYSTORE_FILE` / `FACEES_KEYSTORE_PASSWORD` / `FACEES_KEY_ALIAS` /
`FACEES_KEY_PASSWORD`, so CI can inject a keystore without touching the file.
To mint a new release key:

```sh
keytool -genkeypair -v -keystore facees-release.keystore \
  -alias facees -keyalg RSA -keysize 2048 -validity 10950
```

### Releases (CI)

`.github/workflows/release.yml` builds Windows (NSIS+MSI), macOS (dmg+app),
Linux (AppImage+deb) and an arm64-signed APK+AAB on every `v*` tag, and drafts
a GitHub release with all artifacts plus `latest.json` for the in-app updater
(`@tauri-apps/plugin-updater`, checked on launch in `src/main.ts`).

Required repo secrets:

| Secret | Value |
|--------|-------|
| `TAURI_SIGNING_PRIVATE_KEY` | contents of `~/.tauri/facees-updater.key` |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | the updater key password |
| `FACEES_KEYSTORE_BASE64` | `base64 -w0 facees-release.keystore` |
| `FACEES_KEYSTORE_PASSWORD` / `FACEES_KEY_ALIAS` / `FACEES_KEY_PASSWORD` | keystore credentials |

### iOS

`tauri ios init` only runs on macOS. On a Mac with Xcode: `npm run tauri ios
init`, add `NSCameraUsageDescription` to the generated Info.plist, then
`npm run tauri ios build`. The iOS device flow shares the same updater-free
WebView path — the updater plugin is compiled desktop-only.

## Documentation

Full doc set in [`docs/`](docs/README.md): [BRD](docs/product/BRD.md),
[PRD](docs/product/PRD.md), [SDD](docs/engineering/SDD.md),
[TSD](docs/engineering/TSD.md), plus research notes, experiments, and a
case study on the dual-runtime contract.

## Why MediaPipe Tasks (not face-api.js)

face-api.js is unmaintained (~2022). `@mediapipe/tasks-vision` is the current
Google-supported path: same BlazeFace pipeline that the C++/Android/iOS
MediaPipe SDKs run, so web and native share detection semantics.
