# CutStudio — YouTube Video Editor

A full browser-based video editor for YouTube creators. Import videos, images and music from your own computer, edit on a multi-track timeline (separate lanes for video, overlays, text and music), split/trim with drag & drop, add text, filters and background music, then export MP4/WebM — everything runs locally in the browser, files never leave your device.

## Host it on GitHub Pages (recommended)

This repo already contains a GitHub Actions workflow (`.github/workflows/deploy.yml`) that builds and deploys the site automatically on every push to `main`.

1. Open your repo on GitHub → **Settings → Pages**
2. Under **Build and deployment → Source**, choose **GitHub Actions**
3. Go to the **Actions** tab → the *Deploy CutStudio to GitHub Pages* workflow will run (or click **Run workflow**)
4. When it finishes, your live editor URL will be shown there (typically `https://<username>.github.io/<repo>/`)

> Note: Do **not** choose “Deploy from a branch” pointing at the repo root — the root contains source code (`src/`, `index.html` template), not the built site. The Actions workflow builds `dist/` correctly with relative paths (`--base ./`), so assets load fine under a project subpath like `/cutstudio/`.

## Run locally

```bash
pnpm install
pnpm dev        # http://localhost:3000
```

## Build for production

```bash
pnpm exec vite build --base ./   # relative base — works on GitHub Pages and inside the APK
```

## Android APK

An Android wrapper project lives in `android-app/` (WebView shell that loads the built web app from assets and saves exports to Downloads). A ready-to-install `CutStudio.apk` is also included in this repo root — download it from GitHub and install on Android 7+ (allow “install from unknown sources” when prompted).

To rebuild the APK yourself: build the web app, copy `dist/*` into `android-app/app/src/main/assets/www/`, then run `./gradlew assembleDebug` inside `android-app/` (needs JDK 17 + Android SDK 35).

## Features

- Multi-track timeline: main video, overlay lanes, text lanes, music lanes (A1, A2, …) — new clips automatically get their own track
- Drag & drop: media cards onto the timeline, clips between tracks, edges to trim
- Split video / overlay / text / music at the playhead (button, double-click, or `S`)
- Magnetic snapping, ruler scrubbing, auto-follow playhead, zoom
- Text presets, captions, emoji stickers, fonts, colors, animations
- Filters, speed, volume, fades, opacity, scale/position/rotation, flip
- Aspect presets: 16:9 YouTube, 9:16 Shorts, 1:1, 4:5, 21:9
- Export 720p/1080p MP4/WebM with mixed audio, no watermark
- Undo/redo, save/open project JSON

## Windows desktop app (.exe)

A portable Windows build is included as `CutStudio-Windows.exe` (no install needed — double-click to run, Windows 10/11 64-bit). Exported videos save to your Downloads folder.

To rebuild it: `pnpm exec vite build --base ./` then `pnpm exec electron-builder --win portable --x64` (output in `release/`). The repo also has a GitHub Actions workflow (`.github/workflows/windows-exe.yml`) that builds the EXE on a Windows runner whenever `main` changes — download it from the workflow run's Artifacts.

