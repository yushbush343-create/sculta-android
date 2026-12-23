# Sculta gap10 roadmap

Branch: gap9-10; base merged-gap1-5 at 1d1d51619330e31e879926472e38d7889c2f0826.

**Owner acceptance (2026-12-24 PHT): Gap 10 development closed at 30/30 owner-accepted (QA78).** The roadmap closure is the owner's scope decision, not a new implementation or test result.

Progress: 25/30 supported software requirements independently verified; 5 owner-accepted as deferred. G10-03 native Android AVC/AAC hardware verification, G10-19 merged Gap 8 sound, G10-24 long HD direct-disk streaming, G10-28 Android performance/lifecycle, and G10-30 physical release verification remain deferred. All prior evidence and limitations are retained. Gap6–8, Gap11/12 remain separate branches.

## 5. Gap 10 — Video and audio roadmap (30 phases)
- [x] ~~G10-01 **Media architecture:** Audit timeline, Gap 8 SFX, codecs and storage; define shared timebase.~~
- [x] ~~G10-02 **Media ingest:** Import video/audio/images with metadata and robust malformed-input handling.~~
- [x] ~~G10-03 **MP4/H.264 export:** Use supported MediaCodec or licensed compatible encoder and muxer; validate output.~~ — **OWNER-ACCEPTED (deferred; not fully verified).**
- [x] ~~G10-04 **WebM export:** VP8/VP9 with compatible audio and container; capability-based fallback.~~
- [x] ~~G10-05 **Audio formats:** WAV, FLAC, MP3, AAC/M4A, Ogg Vorbis and Opus where supported; report unsupported variants.~~
- [x] ~~G10-06 **Timeline model:** Non-destructive clips, tracks, rational timestamps and project serialization.~~
- [x] ~~G10-07 **Visual sequence editor:** Touch-friendly timeline, zoom, snapping, selection and undo.~~
- [x] ~~G10-08 **Clip editing:** Trim, split, ripple, roll, slip and slide operations.~~
- [x] ~~G10-09 **Multi-track video:** Layer ordering, opacity, transforms and compositing integration.~~
- [x] ~~G10-10 **Transitions:** Crossfade, wipes and configurable transitions.~~
- [x] ~~G10-11 **Video effects:** Color correction, speed changes, reverse and keyframed parameters.~~
- [x] ~~G10-12 **Proxy workflow:** Generate proxies, relink originals and preserve exact timing.~~
- [x] ~~G10-13 **Waveform editing:** Peak caches, zoom, selection, cuts and non-destructive fades.~~
- [x] ~~G10-14 **Audio tracks:** Independent sources, mute, solo, pan, gain and routing.~~
- [x] ~~G10-15 **Audio mixer:** Buses, meters, clipping prevention and master output.~~
- [x] ~~G10-16 **DSP effects:** EQ, compressor, limiter, delay, reverb and filters.~~
- [x] ~~G10-17 **Automation:** Sample-accurate or bounded-error gain/effect envelopes and keyframes.~~
- [x] ~~G10-18 **Spatial audio:** Listener/source transforms, attenuation, panning and optional HRTF.~~
- [x] ~~G10-19 **Gap 8 SFX integration:** Reuse presets, event triggers, physics sounds and editable generated audio.~~ — **OWNER-ACCEPTED (deferred; not fully verified).**
- [x] ~~G10-20 **Synchronization:** Shared scene/timeline clock, seek, scrub and drift correction.~~
- [x] ~~G10-21 **Offline mixing:** Deterministic audio rendering and resampling; avoid realtime-only dependencies.~~
- [x] ~~G10-22 **Render ingestion:** Consume Gap 9 frame sequences and render passes without flattening source projects.~~
- [x] ~~G10-23 **Export settings:** Resolution, FPS, bitrate, quality, audio sample rate and channel controls.~~
- [x] ~~G10-24 **Long exports:** Streaming encoding, bounded buffers, disk estimates and cancellation.~~ — **OWNER-ACCEPTED (deferred; not fully verified).**
- [x] ~~G10-25 **Storage and track budgets:** Configurable limits, cache eviction, deduplication and clear errors.~~
- [x] ~~G10-26 **Recovery:** Autosave, missing media relink and resumable export stages where feasible.~~
- [x] ~~G10-27 **Interchange:** Image sequences, WAV stems and supported timeline interchange.~~
- [x] ~~G10-28 **Android optimization:** Hardware codec probing, software fallback, audio latency and lifecycle tests.~~ — **OWNER-ACCEPTED (deferred; not fully verified).**
- [x] ~~G10-29 **Media validation:** Decode outputs independently, check frame counts, timestamps, A/V sync and quality.~~
- [x] ~~G10-30 **Gap 10 release gate:** Complete editor-to-export workflow, regression, APK and physical-device evidence.~~ — **OWNER-ACCEPTED (deferred; not fully verified).**


## Waves 2–5 evidence and limitations
- Integer timeline 720000 ticks, NTSC 30000/1001 exact; non-destructive trim/split/ripple/roll/slip/slide, rate/reverse, linear-light layered source-over, aspect fit/cover, fade/wipe and opacity/transform/grade keys with cut continuity. Mobile touch UI undo/redo, clock-driven playback with stale frame skipping. Actual video decode browser supports installed media codecs only.
- Local exact SHA256 resource IDs, IndexedDB dedupe/restart, quota failure preserves content; actual image decode red pixel exact. Projects contain validated refs, not embedded media; on another device use exact-hash relink. Per-file and export 25MiB native bridge limits. Proxy generation implemented, not independently verified. Recognized video audio must decode or report unsupported.
- Actual Chromium VP8/Opus WebM 320×240 30 NTSC frames duration1.001s, independent FFmpeg decoded exactly 48048 PCM samples, every video PTS within .51ms. Actual H264 MP4 30 frames same timing video-only, AAC unavailable in Chromium. Native Android AVC/AAC MediaCodec/Muxer bridge compiled and mock protocol/JVM tests pass, hardware not run; MP4 with audio remains open. Chrome support not assumed on Android.
- Actual Sculta editor CPU render to timeline, audio WAV imported and added, exported 640×360 VP8/Opus 5s WebM independently FFmpeg decoded. Audio DSP: bounded deterministic block mixer, waveform, gain/pan/solo/mute, buses, EQ/compressor/limiter/delay/reverb, automation, static spatial attenuation; user controls live; device latency/drift not verified. Gap8 SFX branch not integrated.
- Work-in-progress 10-minute stress, real 720p/1080p/24/30 FPS; 25MiB export and full PCM memory caps documented. No claim arbitrary long/mobile thermal.
- Commands: node --test tests/gap10*.test.mjs tests/gap910*.test.mjs; node tests/gap10-codecs-browser.mjs; node tests/gap10-sequence-ui-browser.mjs; node tests/gap910-media-browser.mjs; node tests/gap910-app-browser.mjs.

## Wave 6
- Actual independent FFmpeg-generated WAV, FLAC, MP3, AAC/M4A, Ogg Vorbis and Opus fixture ingests passed desktop Chromium decoding. Supported codec varies on Android. The source asset stores actual decoded sample duration (Vorbis padding differs from nominal); no assumption of all variants.
- Real 10-minute 64×36 24fps VP8/Opus mono WebM: 14,400 frames, 600s, 1,123,635 bytes, every PTS within .51ms, full FFmpeg decode and seek599s, abort frame8. Desktop elapsed43.26s, JS heap 1.39→17.65MB, excludes native/GPU. Eight actual 720p/1080p short24/30fps VP8/Opus & H264 video-only outputs independently decoded, exact duration/frame counts, WebM48,000 stereo PCM frames, peak observed JS heap13MB, desktop encode1.81–16.23s. Still compressed packet buffering, not direct-disk streaming or full-HD ten-minute end-to-end Android. G10-24 open.
- Proxy actual encode stores verified hash linked to original with timing validation, preview prefers proxy/fallback original and export always uses original. UI resolution/rational FPS, cancel and waveform playhead tested. Actual proxy preview/export after restart still pending.
- Native cancellation now queues serialized cleanup before pending guard; no failed cancellation leaves an active session deliberately. Hardware AAC+H264 remains unrun; browser AAC encoding unsupported here. Device gate remains open.

## Wave 7
- Media storage budget configurable 1 MiB–1 GiB (default128MiB, max25MiB per imported file), atomic dedupe and exact relink; refuse decrease below usage, unused current-project references may be removed with undo; no unsafe global deletion while other projects may still refer to bytes.
- Actual configurable 24/25/30/29.97/23.976/60/custom frame rates, output dimensions, bitrate, audio rate/channel/bitrate; mono mixdown, WAV exact range cut and ZIP stems with CRC and bounded size, native cancellation queue fix. Browser WebM platform Opus encodes 48kHz regardless of chosen source mix sample rate, MP4 uses requested supported rate.
- Focused aggregate 66/66 passed after wave7 changes. Actual media app export passes; proxy/relink end-to-end test in progress.

- Real proxy workflow: generated second SHA256 blob, saved/reopened project, deleted original in disposable test IndexedDB, preview still used proxy, final export rejected missing original; wrong relink rejected, exact restored. Waveform/play clock and export cancellation passed; final 64×48 VP8/Opus stereo 48kHz WebM 1.000s independently decoded. Serialized provider queue prevents overlapping seeks; aborted decode and two successive queued decodes passed.
