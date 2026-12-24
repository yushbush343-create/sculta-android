# Gap12 upstream and licensing
Existing app GPL-3.0-or-later. No new upstream code or assets copied at preflight. Verify individual source revision/license before adoption; existing bundled pins and notices are authoritative.

| Candidate | Reuse decision |
|---|---|
| Three.js r180 MIT | Existing GLTFLoader, GLTFExporter, hierarchy and materials; do not add another renderer dependency |
| glTF 2.0 specification https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html | Embedded GLB validation and interoperable format; original validators |
| Blender Asset Browser / Godot resource UIDs / OpenUSD | Concept review only; no subsystem copied |
| restic / git-lfs | Content-addressable identity concepts, no code copied |
| Syncthing / Automerge | Conflict/recovery concept, no code copied |
| tus 1.0 https://tus.io/protocols/resumable-upload/1-0-x | Resumable offsets/checksum protocol concepts, no full conformance claim |
| RFC9110 https://www.rfc-editor.org/rfc/rfc9110.html | Conditional request semantics and explicit conflicts |
| SQLite atomic commit https://sqlite.org/atomiccommit.html | Transaction/reference research; native IndexedDB on supported editor |
| Existing MakeHuman CC0 bundled character assets | Preserve repository CC0 notices; original generated outfits/recipes only |

Sources are candidate design references. Record actual borrowed revisions, SPDX and test evidence if introducing upstream files. No marketplace scraping or external uploads.
