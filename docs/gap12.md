# Gap 12 — asset library, reusable assemblies and cross-device synchronization

Branch gap12 only; owner chose merged-gap1-5 at 1d1d51619330e31e879926472e38d7889c2f0826. Gap6–11 remain separate. No deployed asset backend, physical Android or Studio verification yet. Reference sync verified over loopback HTTP only.

**Progress: 36/36 owner-accepted (32/36 independently software-verified).** Owner accepted closure on 2026-12-24 PHT. A26 deployment, A33 Studio, A34 device performance, and A36 production acceptance remain explicitly deferred. Backend is local reference, not a deployed service. Legacy sculta-library and existing engine/project stores remain separate and usable.

### 5. Roadmap — 36 phases
Mark a phase complete only after implementation, integration and evidence. Preserve existing roadmap identifiers if already established; map these requirements to them instead of duplicating work.

- [x] ~~A01 — Audit existing library, storage, formats and regressions~~
- [x] ~~A02 — Define versioned asset manifest and stable identifiers~~
- [x] ~~A03 — Implement content-addressed blob storage and deduplication~~
- [x] ~~A04 — Transactional metadata index, migrations and integrity validation~~
- [x] ~~A05 — Library UI: search, tags, filters, collections and favorites~~
- [x] ~~A06 — Thumbnail generation, previews and lazy loading~~
- [x] ~~A07 — Save and restore complete static asset assemblies~~
- [x] ~~A08 — Preserve nested hierarchies, transforms and attachments~~
- [x] ~~A09 — Preserve multi-material slots, textures and shader parameters~~
- [x] ~~A10 — Save and restore skeletons, skin weights and bind poses~~
- [x] ~~A11 — Preserve morphs, constraints and supported rig controls~~
- [x] ~~A12 — Save and restore animation clips, events and timing~~ (named inert markers; no script dispatch)
- [x] ~~A13 — Reusable character templates and customization variants~~
- [x] ~~A14 — Reusable rig and pose libraries~~
- [x] ~~A15 — Animation library, compatibility checks and retargeting~~
- [x] ~~A16 — Assembly instancing, linked copies and make-unique workflow~~ (exact pin and explicit detach; no auto-refresh of mixed scenes)
- [x] ~~A17 — Dependency graph and reverse dependency inspection~~
- [x] ~~A18 — Immutable revisions, history and version pinning~~
- [x] ~~A19 — Rollback, branching and asset variant workflows~~
- [x] ~~A20 — Missing-resource detection and diagnostic UI~~
- [x] ~~A21 — Verified local cache and backup recovery~~
- [x] ~~A22 — Authorized remote recovery and manual relinking fallback~~
- [x] ~~A23 — Import/export packages with complete dependency manifests~~
- [x] ~~A24 — Storage quota configuration, usage dashboard and warnings~~
- [x] ~~A25 — Safe garbage collection, cache eviction and compression~~
- [x] ~~A26 — Online library backend and authentication (local authenticated reference verified; deployment pending)~~ — owner-accepted; deferred verification, not a test pass
- [x] ~~A27 — Private/shared/public visibility and permission enforcement~~
- [x] ~~A28 — Publishing, discovery, provenance and moderation controls~~
- [x] ~~A29 — Resumable transfers, retries and checksum verification~~
- [x] ~~A30 — Offline change journal and cross-device synchronization~~
- [x] ~~A31 — Conflict detection, resolution and deletion tombstones~~
- [x] ~~A32 — Integrate VFX, SFX, procedural and physics asset references where available~~
- [x] ~~A33 — Roblox-compatible assembly and animation export validation~~ — owner-accepted; deferred verification, not a test pass
- [x] ~~A34 — Android memory, storage, touch and network optimization~~ — owner-accepted; deferred verification, not a test pass
- [x] ~~A35 — Benchmark asset library and end-to-end workflow verification~~
- [x] ~~A36 — Full regression, security review, documentation and release evidence~~ — owner-accepted; deferred verification, not a test pass


## Acceptance and scope
60 genuinely materializable benchmark assets (10 rigged characters, 10 animation sets, 10 material props, 10 nested environments, 10 supported procedural assets, 10 supported effects/physics-linked). Existing missing Gap8/11 features are not claimed. Complete assembly roundtrip, immutable revisions and dependency pins, verified backup and authenticated reference server, offline sync, quota safeguards, real editor tests, Android APK and export validation. Use exact measured results and keep deferred checks open.

## Contract
Stable logical asset ID distinct from SHA256 immutable revision ID hash over canonical manifest. Blob descriptors SHA256, size, MIME, role; dependencies typed exact asset/revision IDs; local atomic transactions and hash verification; no silent substitution, no implicit upload. Bounded reference server only, no reuse of existing ephemeral MCP device credentials. Root owns app integration, six workers own disjoint feature modules.

## Wave 1–3 evidence
- Baseline at 1d1d516: npm run check **1325 passed**, zero skipped/failures (packaged pinned-build artifact; not an independent Rust rebuild). Upstream audit: gap12-upstream.md.
- 58 focused Node tests passed before final integration; real GLTFExporter/GLTFLoader round trip on static, texture, rigged/morph/animated assets and additive copies. Stable namespaces and legacy bone-name fallback; reject ambiguous references, duplicate special native character identity, incoming global effects/strip drafts and unsupported merge rather than dropping data. Rigged and motion editor acceptance is still open.
- Native browser IndexedDB: restart, cross-tab invalidation and concurrent optimistic conflict, exact dedupe, migration idempotence, atomic import/quota failure, deliberate corruption repair. 10k metadata warmed median search 86.3→1.2ms; cold list p95 ~194ms on cloud Chromium, not a phone. Explicit optional gzip: synthetic 10k repetitive bytes → 46 stored bytes, exact raw SHA256 after restart, same quota; GC removed only an injected unreachable 3-byte record.
- Actual mobile-sized Chromium app: captured flange scene and thumbnail, exported portable package, restarted IndexedDB, reopened/imported and made a benchmark door. UI pagination exercised 65 items, 24 thumbnails/page, cancellation. Package parser rejects mismatched hashes, forged manifest, duplicate rows, unrelated revisions, path injection and trailing bytes. Native picker separate resource request matches hash; APK QA pending.
- 60 actual generated assets round-tripped through GLB and SCP5, with 20 rigged/animated instances, 10 props, 10 environments, 10 landscapes and 10 legacy effects targets. WebGL gallery nonblank all 60; fixtures are stylized/basic, not production realism or live VFX proof. Gap8/11 aren't in this branch's base; separately merged later.
- Reference backend: authenticated local HTTP, scoped ACL, upload checksums, resumable offsets, offline journal restart, two real independent browser contexts, conflict branches preserved, corrupted content recovered. Security regression prevents cross-asset hash guessing by granted editors. Server moderation endpoints exist; production deployment and full discovery UI open. No external network invoked by default.
- Commands: npm run check; node --test tests/gap12*.test.mjs; CHROMIUM=/path/to/chromium node tests/gap12-{storage,editor,editor-sync,server,app}-browser.mjs (run individually); node tests/gap12-storage-bench.mjs; node tests/gap12-benchmark-gallery.mjs. Browser tests require local configured Chromium and Playwright (PLAYWRIGHT env override).

## Wave 4–5 evidence
- Motion capture and application wired to actual selected native rig, with explicit retarget opt-in, pre-application checkpoint, exact pose and editable native tracks. Actual Chromium generated Wave greeting, opened rigged assembly, saved and applied animation and pose; no page errors. Effect benchmark opens Electrical spark box with target 1 · Body and sparks recipe (not new Gap8 simulation). Motion events can be stored in the schema; event dispatch is not implemented in the live editor. Imported clips without native keyed tracks need an explicit bake. Rig templates open as full rigged assemblies.
- Actual benchmark thumbnails: 192px PNG 9,994 bytes, 2,687 nonbackground pixels, repeated byte identical, authored transforms unchanged. 60 actual GLB/SCP5 roundtrips and gallery. The quality baseline is functional stylized fixtures, not photoreal assets.
- Real linked wrapper preserves immutable source revision and assembly hash through additive merge, Three.js reopen/edit/re-export. Explicit detach keeps geometry. Exact unchanged standalone snapshot may be refreshed at core level; no automatic update of authored live mixed scenes. Live safe auto-refresh is explicitly unsupported; exact pinned link, inspect, make unique and manual reopen are the supported editor workflow.
- Storage v5 migration metadata only, historical reverse dependency index and exact pinned roles. 10,000 metadata items with 1,000 reverse refs: median 19.6ms, p95 30.5ms; median filtering 2ms. Cross-tab corruption, compression/recovery race, quota and exact future-target identities tested.
- Security review fixed an authorized editor's cross-asset hash-access oracle; selected upload now queues only its exact related closure and doesn't drain other pending data. Public discovery pins only the explicit immutable revision, not future or private past revisions. Actual local browser moderation: Alice publishes; Bob discovers and reports; Bob cannot review; Cora moderator hides; subsequent Bob access fails. Seven HTTP tests passed. Deployed identity, rate limiting and hosting are outside this reference server evidence.
- Blender interoperability: docs/gap12-interop.md; nested two-material fixture and two-bone animated rig import GLB and FBX. No Studio upload or import verified.
- Android independent pinned Rust rebuild: 00e82449f6bc806a746f0d839e329c84250fed1c, Rust 1.100.1, locked offline crates, WASM SHA256 59bb0dd3607e0e0d88f5e7be7dd5b3ccc2ba3d0d681355c386496c70bfbc4e4c. Final native build and full regression evidence recorded separately below when completed.

## Wave 6 verification and remaining gates
- First published checkpoint 46110cc62273c5b1820d46b3c6993453b474c558: full independently rebuilt WASM regression **1395/1395 passed**, 0 failures/skips; 70 targeted tests; Rust native **458/458**; JVM **9/9**. QA73 built with SDK35/JDK17 via official AAPT2/Javac/D8/apksigner; 379 assets byte exact, v2/v3, CRC, alignment, launcher, SHA256 5dde0e2d99605aa9ed7e6e0ffe3aefdefeb23d505bbca056d1ed2e0fe9f130eb. Independent live editor confirmed pinned insertion, inspect and detach (test status selector corrected). No physical launch.
- Wave 6: named time-stamped marker authoring, validated motion capture/apply and optional backward-compatible per-rig project storage; markers are inert metadata and not Roblox event dispatch or executable code. Explicit authored license and source rights confirmation controls; metadata-only bounded summaries and exact historical terms. Old unknown license remains private until owner declares rights.
- A26 local authenticated backend passes real authorized two-context HTTP/Chromium checks, but no public deployment, managed identity, production rate limiting or external Android transport.
- A33 actual Blender import and Roblox preflight, no Studio runtime. A34 Chromium touch/metadata data only, no Tecno memory/thermal/network measurements. A36 final acceptance remains pending these gates. Do not claim phone, Studio or live production synchronization.
- QA74 revision build: 73 focused tests passed; actual marker touch authoring adds/edits/removes valid and stale entries and rejects invalid times, and live library save/restart/import/link/detach benchmark flow passed. Native 9/9; same independently compiled WASM, 380 packaged asset files exact, APK 11,993,496 bytes SHA256 a5f93980fbcd069206d3138533e8dd323b1ce620857c2ffc7a9be0dad6e65c83. Application ID dev.sculta.mobile.gap12qa, version 74; separately installable QA build. Official SDK manual compile, not official Gradle release, no phone execution.
- Final QA74 frozen source: **1398/1398** full npm run check passed, zero failed/skipped, including 73 Gap12 focused tests. Actual two-context editor account rejection, authorized push/pull, journal reload/offline conflicting revisions and corrupted hash recovery passed again. Actual native rig marker .5s and nonzero shoulder keyframes survived capture/apply, project export, browser restart and reopen. Full source build commit 193c56ebc51488e4b203034ce458f90965bbf3bf. RuStudio connector was attempted and returned payment required (HTTP 402), so A33 remains open.
- Additive insertion of a native monster assembly with scene-global scultaMonster/scultaBenchmark recipes is explicitly rejected rather than discarding or misapplying global metadata. Ordinary pinned/static insert and compatible rigged GLB merge are verified; open native monster alone or convert its scene-level semantics before combining. This is a documented supported-workflow limitation, not a claim of arbitrary live linked replacement.
- Final actual Chromium motion workflow passed: four shoulder keys and .5-second marker exactly preserved after capture/apply/export/restart; unsupported crawler insertion rejects and leaves original rig unchanged; native generic chain rig duplicate inserts with two distinct editable rig mesh IDs; legacy spark target and preset restored. Zero page errors.

## Owner closure — 2026-12-24 PHT
Ronald explicitly requested Gap 12 be marked done. Administrative closure 36/36; 32/36 independently software-verified. No deployed cloud backend, real Tecno run or Roblox Studio import was performed. Previous QA74 evidence and limitations remain unchanged. No branch merge performed.
