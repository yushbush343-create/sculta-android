# Sculta gap9-10-integration roadmap

Branch: gap9-10; base merged-gap1-5 at 1d1d51619330e31e879926472e38d7889c2f0826.

Progress: 2/6 supported software requirements verified or integrated (waves 1–6); physical/production gates remain open. Gap6–8, Gap11/12 remain separate branches.

## 6. Shared integration gates (6)
- [x] ~~INT-01 Shared scene snapshot, frame/timebase, color and audio contracts; schema migration and compatibility tests.~~
- [x] ~~INT-02 Render passes → compositor → video timeline; preserve alpha, HDR metadata and frame timing.~~
- [ ] INT-03 Gap 8 particles, smoke, SFX and physics events → rendered animation and synchronized audio.
- [ ] INT-04 End-to-end MP4 and WebM export with independent decoding and timestamp validation.
- [ ] INT-05 Android stress testing, interrupted exports, low storage, background/resume and thermal throttling.
- [ ] INT-06 Full regression, documentation, reproducible builds, artifact manifest and release evidence.

## Baseline and reuse audit
- Gap9-10 created from the same confirmed base as Gap8/11/12, no existing Gap9/10 branch. No merge of other gaps. Gap8 graph and SFX future integration explicitly dependent on merge.
- Existing Three r180 renderer, studio and render.mjs PNG/APNG; 17 jittered aperture raster samples, AVI MJPEG/PCM in effects-film.mjs, existing native WAV parse/mix and independent 3D strip composer. None is a production path tracer or NLE.
- Three.js r180 MIT already pinned; preserve runtime version. gkjohnson/three-gpu-pathtracer current dependency requires newer Three, no forced upgrade. Independently implement PBRT equations/BVH from published math; no copied source. CPU mode explicit, no hardware RT claim.
- OpenTimelineIO/MLT workflow research; original media schema and graph, no source copy. WebCodecs from platform for H264/AAC and VP8/Opus; container format implementations based on standards, no bundled proprietary/GPL codecs. Android native MediaCodec/Muxer candidates require real device capability. Host FFmpeg and Blender are QA tools only; not redistributed.
- Reference links: https://pbr-book.org/4ed/ , https://www.w3.org/TR/webcodecs/ , https://www.matroska.org/technical/elements.html , https://github.com/mrdoob/three.js/tree/r180 , https://developer.android.com/reference/android/media/MediaCodec .
- Initial engine artifact sculta-3d 0.4.6 SHA256 ecc2059dc9b40a2a5a0be4de0147a12227dbd45405714ecfccac6bb23f4513d3; pinned fork source rebuild planned. Android target Tecno, physical not connected.

## Integrated milestone
59 focused tests on frozen wave5 source passed; actual browser CPU rendering → compositor → timeline → VP8/Opus WebM with audio independently decoded; HDR output independently decoded. Source pinned Rust 00e82449 rebuilt with Rust1.89, SHA256 2eb8f20ce8784a1a91410f96c33f5a85165781ce82730f6c8c14cc6aa3117775. Full frozen regression and QA APK underway. No physical Android/Studio or merged Gap8 claim.

## Wave 6
Base corrected dependency setup: 1325/1325 existing tests passed (packaged WASM). First full wave5 run got gait module missing due QA script cp -a following source symlink incorrectly; fixed packaging to cp -aL, isolated gait rerun 4/4 pass. Final isolated regression underway.
- Checkpoint f0ab38169aaf658f2839ea8464e2fa1ae314194e pushed to gap9-10 only. QA76 frozen source manual SDK35/JDK17 verified: 386 packaged assets exact, unchanged source, ZIP CRC, alignment, v2/v3, launcher dev.sculta.mobile.gap910; 11/11 JVM. SHA256 4384d5bcdc792b75b819c5c67a1ec6c08c40af4f56cf26376d4d878b36a05f51. 13,570,905 bytes. No physical execution.
- Pinned Rust1.89 offline WASM SHA as above. Native Rust 1.89 existing fuzz chain seed48 exceeded its 20s watchdog, abort (not waived). Official Rust1.100.1 serial rerun underway. No claim tests pass until verified.

## Latest verified milestones
- Full isolated wave6 regression **1390/1390** passed, zero failures/skips. Wave7 66 focused tests; chronology includes QA76 11/11 JVM and 386 exact packaged assets. QA77 SHA256 b4570880007843bc01e46a1e25de09ffac714732dc253512566f30346e835e96, 387 exact assets, 11/11 JVM, v2/v3 signature, CRC and alignment, same pinned WASM. No physical launch. Wave7 checkpoint 3e20deb858aea812c3497810b1e6d4eae74108fe.
- Reference backend supported rendering/media workflows complete to documented limits; final acceptance deferred physical, Android AVC/AAC hardware runtime, Gap8 integration, full production SSS and smoke, full independent reference suite and direct streaming multi-minute HD exports.

## Final QA78 evidence (2026-12-24 PHT)
Source commit 664f631a03837031f6057f348645085d6c51b4d0. Full independent isolated regression **1391/1391**, zero failures/skips. Official Rust1.100.1 native six-package locked suite **458/458**, zero failures/ignored (including previous seed48 watchdog test; no changes to test). Final APK uses separately rebuilt pinned WASM with Rust1.89 SHA256 2eb8f20ce8784a1a91410f96c33f5a85165781ce82730f6c8c14cc6aa3117775; APK QA78 SHA256 ca6b66b4618887eaf9c0a0c0acafbec03b65eb91012fd83d649c999637dbdd11, 13,575,080 bytes, 387 hashes/CRC exact packaged assets, 11/11 JVM, v2/v3 signing, zip alignment and launcher verified. Actual final browser proxy recovery/relink/export/cancellation passed. Supported 25/30 Gap9 and 25/30 Gap10; 2/6 shared integration gates, total 52/66. Remaining phases require stronger physically based SSS reference, merged Gap8 features, physical Android performance/codec verification, disk-streaming longer HD export and full reference suite/release gate. No other branches changed; no device execution claim.
