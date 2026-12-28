# Gap 20 verification by Codex

## G20.30–31 on claude/gap20-01 at b97aba7

### G20.30 — tiled refinement

Before editing, a region of five 64-cell chunks across failed the 257-sample limit. The first regression also failed on the old generator. Shared terrain regions now allow 513 samples per axis. Set refinement to 2 on the Shared terrain region node to double tile counts and halve spacing without changing world extent. The graph charges the refined sample count before generation. Standalone heightfields retain their original limit.

- With seed 17, five by two 32-cell chunks become 321 × 129 samples and 40 tiles. After two hydraulic and two thermal steps, all 33 matching vertices along a central border have exactly equal positions, normals, colors and UVs. Returning to a tile reproduces it exactly. The minimum input spacing of 0.01 now works at 2×. Larger than 513 samples is rejected.
- Chromium with SwiftShader rendered the node output in a separate Three.js scene using normal shading. Camera x positions −8, 0, 8, −8 gave three distinct frames and a byte-identical return. Generation and four renders including PNG encoding took 3273 ms in one shared CPU run. No visible split in the center view. This is fixed refinement with shared erosion, without camera-driven LOD. Editor viewport navigation and phone frame times were not measured.

### G20.31 — local checkpoint transfer only, still open

Before editing, unpacking 26,214,401 bytes failed and the panel stored whole base64 revisions. The new checkpoint regression initially lacked a chunk implementation. Pack and unpack still cap project packages at 26,214,400 bytes. MainActivity import and export both declare the same ceiling, with additional import policy by type. Native limits were inspected in source only.

Save checkpoint now writes 1 MiB SHA-256-addressed chunks under a per-project Web Lock. A final IndexedDB transaction publishes the manifest and prunes unused chunks. Retrying rechecks chunks and reuses intact data. The previous intact distinct revision is retained. Old checkpoints remain readable before the first chunked save. Web Locks are required. A failed save can leave unpublished chunks until the next successful save.

- Injected storage-full on the second write. Recovery returned the old revision and retry reused one chunk. Corrupting the new tail also recovered the old revision and retry repaired the tail.
- Chromium touch saved and recovered a 30,633-byte editor project. Separately a synthetic package with a GLB header exercised IndexedDB at exactly 25 MiB in 25 distinct chunks, 2563 ms to save and read including verification. Pack and unpack rejected one extra byte. This checks packaging, not GLB validity or scene loading at that size.
- Still needed: native import/export boundary measurements, resumable external transfers and actual disk exhaustion. Serialization still allocates the full package.

### Reproduction

- `node --test tests/*terrain*.test.mjs tests/gap20*.test.mjs` passed 93/93.
- `python tests/gap20-30-31-browser.py /tmp/tiles3031` passed using locally prepared runtime assets.
- `gradle --offline --max-workers=2 --no-daemon :app:testDebugUnitTest :app:assembleDebug` succeeded. Debug APK passed apksigner verify and zipalign -c 4. All four changed JS files matched the packaged copies byte for byte. SHA-256 was 528d6f23e5be1ba4f7b11fb480f6b522d2a0ca27b282a883b1c3f7a173463414.
- No physical device, release build or Rust rebuild. Cargo unavailable.
- `python tests/gap20-touch.py` passed on retry with Chromium 156.0.8078.79, including checkpoint restore. First run failed at the 200-sphere frame comparison (25,435 differing bytes). The unchanged base passed. Retry showed 25,435 differing bytes between two pre-measurement frames and zero across measurement. Cause unresolved. No assertion changed.
- `npm run check` passed 3,300/3,300 with zero skips (518.9 s). The full run began before the final minimum-spacing and corruption assertions. The 93-test focused rerun covered those changes.
