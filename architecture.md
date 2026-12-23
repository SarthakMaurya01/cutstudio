# CutStudio — Architecture

## Stack
- Vite + React + TypeScript (static frontend, no server/database — editing happens 100% in the browser on the user's own computer; media files never leave the device except user-initiated export).
- Canvas-based preview + export engine: one `drawScene(ctx, w, h, time)` function renders video frames (hidden `<video>` elements), images, text overlays, filters and fades onto canvas. Preview shows the same canvas; export records it with `canvas.captureStream()` + `MediaRecorder`, with WebAudio mixing for clip audio + music.

## Design
- **Movement**: Professional dark NLE (CapCut/Premiere-inspired) — near-black studio, violet accent, red record/export.
- **Principles**: Timeline-first layout; everything draggable; properties panel reacts to selection; keyboard-first (Space, arrows, Delete, S to split).
- **Color**: `#0b0b10` panels, `#15151d` surfaces, violet `#8b5cf6` selection/accent, YouTube-red `#ff2d55` for play/export.
- **Layout**: Top bar (project, undo/redo, export) · left icon rail + tool panel · center canvas preview with transport · right properties inspector · bottom multi-track timeline (V2/V1/Text/Audio).
- **Signature**: Glowing violet playhead, clip thumbnails with filmstrip, filter preset tiles that preview the look.
- **Typography**: Inter/system UI, tabular timecode numbers.
- **Brand**: "CutStudio — Edit like a creator." Bold, fast, no watermarks.

## Data model
- `MediaAsset`: id, kind (video/image/audio), name, objectURL/remote URL, duration, thumbnail, width/height, element refs kept outside state.
- `Clip`: assetId, track (V1 sequential / V2 overlay), trimStart, duration (timeline s), speed, volume, filter, opacity, scale, x/y, rotation, flipH, fadeIn/Out.
- `TextOverlay`: text, start, duration, x/y, fontSize, color, bgColor/enabled, bold, align, animation (none/fade/pop/slide).
- `MusicClip`: assetId, start, duration, volume, fadeIn/Out.
- V1 starts are computed cumulatively (ripple editing); V2/Text/Audio have manual starts.
- Undo/redo: snapshot history of {clips, texts, music, settings}.

## Export
Canvas captureStream(30fps) + MediaRecorder (WebM default, MP4 where supported), realtime render with progress, WebAudio mix of video audio + music. Resolutions: 720p/1080p per aspect (16:9, 9:16 Shorts, 1:1, 4:5).
