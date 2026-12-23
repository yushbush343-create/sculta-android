# Gap 8 SFX — professional sound creation suite

Branch gap8 only. Separate 30-phase roadmap; existing VFX phase count unchanged.
Owner specification (2026-12-24): 120 genuinely editable benchmark sounds, 12 per category, original or licensed, synchronized demos, fully integrated workflows. Starting milestone: QA64 synchronized procedural cues (see [Gap 8](gap8.md)). Do not claim a final phase based on isolated code/tests.

| Phase | Requirement | Status |
|---|---|---|
| SFX-01 | Audit, baseline, architecture, measurable criteria | IN PROGRESS |
| SFX-02 | ~~Versioned audio asset, graph, clip, preset and event models, migration~~ | COMPLETE (software) |
| SFX-03 | Native/web playback abstraction, lifecycle, resampling, offline renders | PARTIAL (WebAudio only) |
| SFX-04 | ~~Touch sound workspace, waveform, scrub, zoom, selection~~ | COMPLETE (software) |
| SFX-05 | Non-destructive trim/split/fades/reverse/gain/normalization/history | PARTIAL (split keep-half only in editor) |
| SFX-06 | ~~Typed editable audio graph, serialization, cycle rejection~~ | COMPLETE (software, typed list editor) |
| SFX-07 | ~~Oscillator/noise/envelope/LFO/seed~~ | COMPLETE (software) |
| SFX-08 | Additive/subtractive/FM/wavetable/anti-alias | PARTIAL (FM sideband aliasing) |
| SFX-09 | Granular, layers, pitch shift, time stretch | PARTIAL (WSOLA pitch/stretch now implemented; transient artifacts remain) |
| SFX-10 | ~~Filters, EQ, saturation/distortion/waveshaping~~ | COMPLETE (software) |
| SFX-11 | ~~Delay, chorus, flanger, phaser, algorithmic reverb, quality tiers~~ | COMPLETE (software offline; convolution not supplied) |
| SFX-12 | ~~Dynamics, transient, metering, clipping prevention~~ | COMPLETE (software) |
| SFX-13 | Layers, buses, sends, sidechains, automation and modulation | PARTIAL (offline mix, track/bus UI; sends/automation editing incomplete) |
| SFX-14 | Procedural variation, seed, round-robin pitch/volume | OPEN |
| SFX-15 | ~~Spectrogram, frequency, peak/RMS, offline quality~~ | COMPLETE (software) |
| SFX-16 | Multi-track timeline automation/fades/loop/markers/animation sync | PARTIAL (existing audio-core + SFX cue timeline) |
| SFX-17 | VFX emitter/burst/collision/death binding and aggregation | PARTIAL (start/stop/burst/birth/death/collision, marker/keyframe mapped; transition workflow incomplete) |
| SFX-18 | Physics impacts, friction, rolling, material and impulse | BLOCKED (no live contact telemetry) |
| SFX-19 | 3D spatial audio, attenuation, pan, moving source | PARTIAL (event-time pan, no moving voice) |
| SFX-20 | Occlusion, reverb zones, Doppler, filtering | OPEN |
| SFX-21 | Character/footstep/creature/animation event integration | OPEN |
| SFX-22 | Audio-reactive VFX amplitude/bands/onset, feedback safety | OPEN |
| SFX-23 | ~~Searchable library, previews/favorites/tags/provenance~~ | COMPLETE (software) |
| SFX-24 | Licensed sample import and WAV/OGG export, codec checks | PARTIAL (WAV output) |
| SFX-25 | ~~Original horror, creature, atmosphere~~ | COMPLETE (software) |
| SFX-26 | ~~Original combat, elemental, sci-fi, magic, environment/UI~~ | COMPLETE (software) |
| SFX-27 | Roblox audio package and event metadata, live Studio | PARTIAL (original WAV, generated Luau, no Studio) |
| SFX-28 | Voice limits, priorities, streaming/reuse, quality, Android lifecycle | PARTIAL (16 voices/cache, desktop lifecycle) |
| SFX-29 | Project, undo, dependencies, MCP, complete workflows | PARTIAL (cue round-trip) |
| SFX-30 | Full regression, render review, real device, APK, docs | BLOCKED (hardware) |

## Baseline and acceptance
- Existing audio-core.mjs has multitrack stereo offline mixing, WAV import/export, spatial distance panning; inspect existing implementation before duplicating.
- QA64 is only original procedural cues, not an unrestricted audio workstation. 30 SFX-focused tests, Chromium mobile-sized audio lifecycle and project round-trip, 4 real browser ZIP exports, standard Android build. 20 source recipes and 20 VFX scores. See gap8.md.
- Proposed software acceptance: bounded valid PCM, repeatability, frequency/peak/RMS and DSP numerical tests; valid editor workflow and persisted data; actual Chromium preview and export; original source provenance. Physical goal 8/16/32 voices, latency/underrun, 10-minute thermal and A/V drift measurement; no real device numbers available. Additional acceptance: 120 nontrivial presets and 20 synchronized demonstrations, no generated binaries/dependencies in Git.
- Reference selection: W3C Web Audio Recommendation (https://www.w3.org/TR/2021/REC-webaudio-20210617/) for browser playback and DSP conventions; current Sculta original source; candidate external sources must be license-audited before importing. Initial 20 cue sounds use original JS synthesis, no copied samples or paid APIs.

## Integrated sound studio development batch
- Versioned optional audio document with preset, graph, or imported WAV recipe, seed/rate, up to 16 effect stages, and bounded source metadata. Current source is one sound document per VFX effect; multitrack scene arrangement remains separate. PCM mono 8–48kHz, maximum 10s. Source file max 4 MiB, project envelope 25 MiB.
- Added Sound design studio to live editor: 120 original recipes (12 per category), search/category selection and layer editing, typed graph authoring, LFO and modulation routing, waveform selection/zoom, spectrum/spectrogram, peak/RMS, WAV import and immutable sample trim/reverse/fades/gain/normalization, source WAV output, undo/redo and real project persistence. Split currently keeps a selected half, not two independent timeline clips. Full DAW multitrack/bus and OGG not claimed.
- Offline graph includes oscillator/noise/gain/mix/envelope/filter/FM/wavetable/LFO; cycle rejection, bandlimited fixed-frequency harmonic tables and bounded memory. FM sidebands can alias, graph preview is offline, not native real-time node execution. 12 independent offline effects (gain automation/filter/EQ/distortion/delay/chorus/flanger/phaser/reverb/compressor/limiter/transient), mono and same-duration outputs; reserve silence for tails.
- Sound event bindings can target actual live particle start/burst/birth/collision/death plus effect keyframe. CPU fallback for hardware event types that GPU cannot emit; bounded aggregation/rate limit and view-camera pan/attenuation. Seek/replay audio history drained; authored cap at 2,048 and 32 outputs (overload intentionally drops events, not guaranteed all voices audible). Physics-contact hooks not available in Jolt wrapper; impact, surface mapping, velocity/Doppler and band mapping exist as utilities, not full live integration. Named animation markers are not direct sound triggers yet.
- Actual custom waveform exported as CustomSound.wav (standalone, upload + trigger manually) alongside editable package and timed VFX sounds; unmatched event/reactive/spatial mapping reported explicitly. No automatic Roblox asset IDs.
- 120 generated WAVs (22.05 kHz, .16–3.9s) decoded successfully with FFmpeg; exact PCM hashes all distinct, peak .226–.770, RMS .038–.225. Minimum coarse 8-band/four-time-window spectral distance .05417; no pairs <.02. Not a human listening score. All original procedural recipes and authored VFX pairing; no copyrighted audio.
- Browser 390×844 workspace: choose horror preset, edit layer, undo/redo, graph filter/LFO signal+modulation, EQ, waveform/spectrum/spectrogram, WAV import trim reverse, seek, WAV export, exact project round-trip through simulated native bridge. No physical Android picker or sound measurement.
- QA64 predecessor full npm check: 1,797 tests, 1,779 pass, zero failures, 18 driver skips; new studio focused regression 73/73 at intermediate integration, later final results below.
- Final focused VFX+audio regression (before last favorites UI polish): 502 tests, 484 passed, 0 failed, 18 headless driver skips. Favorites/search/tag tests 4/4. Additional real audio trace: seven actual Chromium buffer starts/stops, all nonzero PCM; imported 8kHz sound plays from 0.75s cursor; zero remaining voices. Custom graph/FX Roblox actual Chromium ZIP matched authored 1.2s 44.1kHz PCM byte-for-byte, CRC and Luau compile pass.
- 20 authored effects' one-cycle sound-only demo verifies 89 timed cues, max frame-quantized audio sample rounding 22.68 µs, all WAVs decode. This is offline audio evidence, not 20 full synchronized live video recordings.
- Current checklist: 10/30 software complete before final wave; remaining partial/open items deliberately retained, especially advanced timeline/mix, independent pitch/time stretch, completed effects quality tiers, physics contact, moving emitters/occlusion, character markers, live audio reactivity, OGG, native Android voice benchmarks, Studio and device acceptance.
- Final actual event panel Chromium mobile test: authored birth binding, GPU preference correctly forced CPU; 44px controls/no overflow, two native nonzero PCM starts/stops, zero live voices, paused seek silent, restart+Play repeats, complete actual project import restores event data. Library favorites actual Chromium pass (localStorage, tags, ARIA).

## Final requested swarm wave
- Independent WSOLA time stretch (.5–2×) and pitch shift (±12 semitones) with bandlimited resampling. Immutable clip operations and editor controls persist and undo; 440Hz tone fixtures verify independent duration and pitch. Sharp isolated impulses can duplicate near 2×, dense polyphony quality not claimed. Real Chromium pitch/stretch, undo and quality preview passed. Optional quality profiles 16/24/48kHz caps, bounded .25/.75/2s DSP tails, master limiter; original authored export remains intact. 2s six-effect desktop medians 84.73/159.15/515.23ms and 128/192/384 kB PCM, zero clipped, no Android measurement.
- Offline mono mixer (32 tracks, 12 acyclic buses, sends, insert chains, gain automation, sidechain, mute/solo). Editor Mixer page creates tracks with source, offset, level, bus, mute/solo; buses with output/mute/gain/sidechain threshold/ratio; source dependency and cycle validation. Preset/current graph/current sample sources are referenced, not silently copied. Full editable sends/inserts/automation lanes still open. Test fixture sidechain .300→.03777 (-18dB), recovers .29999; offline 8/16/32-track one-second mix medians 150.16/160.56/283.18ms, zero clipped, desktop under load.
- Named model-marker audio is independent of particle births; live direct marker and scheduled effect tests, paused/replayed/seek operations silent. Added emitter-stop and timeline-burst audio events, direct marker name field. CPU event routing fallback and capped dispatch preserved. Physical animation playback and event transitions still require broader integration review.
- Test wave4 focused audio/SFX/runtime/timeline 106/106 passed at current code before final cache optimization (additional document 4/4). User requested maximum four swarm waves; stop after final packaging and publishing, leave unmet requirements visible rather than claiming 30/30. Final phase count 11/30 software complete.
- QA65 predecessor official Gradle 8.9 debug, release and release lint succeeded (1m49s, 79 tasks; JVM unchanged previous 8/8, task up-to-date); all 423 assets match. Separate signed QA65 SHA `df86bca884a15e9320adbd44ca922e819ba3deaf24973a8745179dbb6720df6c`.
- Final real Chromium Mixer authoring: add two tracks and bus, route imported sample to bus, set -12 dB, export actual mix WAV and restore exact mixed audio document through project export/import, plus all previous sound studio workflows. No physical phone verification.
- QA66 frozen 436 source files, all 426 packaged assets byte exact and pinned Rust engine. Separate signed debug ID with existing QA key, CRC, v2/v3, alignment, launcher. SHA-256 `8c48786bef2b609b7ea2615d0f9115e68b7c146a9617d39f2726bf2a61fcbba8` (12,238,466 bytes). Standard Gradle debug/release/lint build succeeded in 1m03s (79 tasks; unchanged JVM task cached). Standard debug SHA `40734af3c178f1c0a24e8439fa9bbc481489c55f7f108f4f397203626b29b639`; unsigned release `565e78513bc5e70bd761e477a3351d9c4fff66cfa17275ce32eb01237e675dd9`. No launch/speaker/Tecno performance result.
- Final QA66 source Gap 8 regression: 521 tests, 503 passed, 0 failed, 18 driver skips (standalone Luau enabled). Chromium actual audio/authoring/ZIP workflows separately verified. Earlier entire app npm check: 1,797 tests, 1,779 pass, 0 fail, 18 skips; extended entire-app rerun still executing when this QA66 result was recorded.
- Extended full application npm check (studio baseline before fourth-wave additions; check executed while subsequent changes were being developed): 1,842 tests, 1,824 passed, zero failures, 18 driver skips, 460.2s. This is not asserted as frozen final QA66 full-suite run; QA66 frozen-area regression 521 tests and official builds recorded above.
