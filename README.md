# The K·Generator by 404 Studio

Make karaoke videos on your own computer. Bring a music video (or fetch one from YouTube), import the lyrics, let the app time every word to the singing, style the lyrics, countdown and logo, and export to the format you need.

Runs on Windows (with or without an NVIDIA GPU) and macOS (Apple Silicon or Intel). Everything happens locally; nothing is uploaded.

## What it does

- **Video in.** Import any common video format, or paste a YouTube link to download it at full resolution. Files the preview can't play directly get a lightweight preview copy; exports always use the original.
- **Lyrics in.** TXT, LRC (including word-timed LRC), SRT, VTT, ASS/SSA karaoke. Or skip the file and let the analyser write the lyrics from the singing.
- **Automatic timing.** Whisper (tiny, 31 MB) listens for each word; imported lyrics are aligned to what it hears, so the words on screen are yours and the timing is automatic. A beat tracker finds the tempo for beat-based countdowns, or set it yourself (BPM and first beat) under Countdown → Tempo → Manual. Every word stays editable on the timeline afterwards: drag, resize, nudge with the keyboard, or tap-time with the K key while the song plays.
- **Vocal isolation add-on (optional, ~30 MB).** Separates the voice from the band before timing, which makes automatic timing far more reliable, and gives you an instrumental track. Ticked in the Windows installer, or downloadable from inside the app.
- **Lyric styling.** Any installed font, size, letter spacing, line gap, fill and outline colours before and after singing, outline widths, overall opacity, optional shadow or glow, margins. Defaults match FITTO's karaoke layout: two lines, the upper one left-aligned and the lower one right-aligned.
- **Countdown dots** before each verse, counting beats or seconds, with their own colours, size and spacing.
- **Logo entries**: bring the logo in as many times as you like, each with its own typed enter and exit times, sharing nine entry styles (including a swing-across), easing, an exit style and placement.
- **Mixer.** Faders, mute, solo and offset for every audio track, plus a master fader with meters.
- **Style profiles** you can save, update, share and import (`.kgstyle`), and **projects** you can save and reopen (`.kgen`).
- **Export** to MP4, MOV, MKV or WebM with H.264, HEVC, AV1, VP9 or ProRes, and AAC, FLAC, ALAC, Opus, MP3, PCM or AC-3 audio (FLAC in MP4 included). GPU encoders (NVENC, VideoToolbox, AMF, Quick Sync) are used when present. Audio-only exports to M4A, MP3, FLAC, WAV, Ogg or MKA.
- **Your layout.** Drag the edges of the side panels and the top of the timeline to resize them; double-click an edge to reset it.
- **Keyboard first.** Tap Alt (Option on a Mac) or press F10 and every control shows a letter code; type it to press that control. Esc steps back.
- **Updates.** The app checks this repository's releases when it starts (switch this off in Settings). On Windows it downloads the new version and installs it when you restart; on macOS it opens the download page.
- English (UK) and Traditional Chinese (Hong Kong) interface.

## Develop

Requires Node.js 22.12 or newer.

```bash
npm install
npm run fetch-binaries              # ffmpeg, ffprobe, yt-dlp, whisper-cli and the Whisper model
npm run fetch-binaries -- --with-addon   # also the vocal isolation model, for testing
npm run dev
```

On macOS `fetch-binaries` builds `whisper-cli` from source, which needs Xcode command line tools and CMake.

```bash
npm test          # logic tests: FFT, STFT, tempo, lyric parsing, alignment, layout
npm run typecheck
npm run dist:win  # Windows installer in ./release
npm run dist:mac  # macOS DMG in ./release
```

Tagging `v*` runs `.github/workflows/build.yml`, which builds the Windows installer and both macOS DMGs and attaches them to a draft release. Publishing that release is what makes installed copies offer the update: Windows reads `latest.yml` from it, macOS reads the release itself.

## How it works

- `src/shared/render.ts` draws the overlay (lyrics, countdown, logo). The same code runs in the preview and in the exporter, so what you see is what you export.
- Export renders overlay frames in a hidden window and streams them into ffmpeg, which lays them over the original video and mixes the audio tracks.
- `src/main/analysis` runs vocal isolation (MDX-Net via ONNX Runtime: DirectML on Windows, Core ML on Apple Silicon, CPU elsewhere), whisper.cpp, alignment and beat tracking.

## Licences

The K·Generator is MIT licensed. It ships third-party tools as separate programs under their own licences: FFmpeg (GPL build from BtbN/FFmpeg-Builds or martin-riedl.de), whisper.cpp (MIT), yt-dlp (Unlicense), ONNX Runtime (MIT), the UVR MDX-Net model (MIT), Noto Sans/Serif HK and Outfit (SIL Open Font License).

Only download videos you have the right to use. YouTube's terms of service restrict downloading.

© 2026, 404 Studio.
