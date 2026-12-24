# Gap 16 — Scene management and project workflow (12 phases)
- [x] ~~16-01 Stable scene IDs, collections, tags, search, filters and dependency graph with cycle detection.~~ (software verified; documented supported scope)
- [x] ~~16-02 Virtualized large-scene hierarchy, bulk selection, reparenting and visibility/locking.~~ (software verified; documented supported scope)
- [ ] 16-03 Linked assets, external project references, overrides and missing-resource recovery; reuse Gap 12.
- [x] ~~16-04 Transactional cross-tool undo/redo, grouped operations and memory budgets.~~ (software verified; documented supported scope)
- [x] ~~16-05 Atomic autosave, crash journal, recovery UI and corruption tests.~~ (software verified; documented supported scope)
- [x] ~~16-06 Versioned project schema and backward-compatible migrations with backups.~~ (software verified; documented supported scope)
- [x] ~~16-07 Project packaging, manifests, checksums, deduplication and configurable storage limits.~~ (software verified; documented supported scope)
- [x] ~~16-08 Version history, snapshots, diffs, restore and conflict handling.~~ (software verified; documented supported scope)
- [ ] 16-09 Cloud sync protocol, authentication, authorization, offline queue and resumable transfers.
- [x] ~~16-10 Collaborative editing with presence, operation ordering, conflict resolution and explicit locking for incompatible mesh edits.~~ (verified local collaboration; unsupported structural/topology merges and deployed accounts remain outside verified scope)
- [x] ~~16-11 Multi-user permission tests, concurrent edit convergence, disconnect/reconnect and recovery.~~ (software verified; documented supported scope)
- [ ] 16-12 End-to-end large project workflow across two devices/accounts; distinguish local simulation from actual deployed cloud verification.

Candidates: https://github.com/godotengine/godot, https://github.com/blender/blender, https://github.com/sqlite/sqlite, https://github.com/yjs/yjs, https://github.com/automerge/automerge, https://github.com/syncthing/syncthing, https://github.com/restic/restic. Do not deploy paid services or expose private projects without authorization.

Branch: gap15-19; base merged-gap1-5 at 1d1d51619330e31e879926472e38d7889c2f0826. Original owner roadmap retained. Status: implementation and verification in progress. No physical or external app claim without evidence.

## Status and evidence
**9/12 software-verified.** Stable project and scene IDs, dependency validation, transactional existing history, preserved legacy migrations, checked local source bundles and version archives. Paged outliner verified at 2,000 objects; recovery with abort/corruption and local two-tab permission/conflict workflow verified. Position-only collaboration now transfers checksum-verified geometry between two actual local editor tabs with lease, stale-write protection and global undo/redo. Dev-only loopback HTTP reference now implements authenticated/resumable project bundle transfer with exact download and offline conflict tests; its actual localhost two-context host/invite/upload/download/restore/revocation workflow passed in serial Chromium QA. External saved-project position-only links now have actual editor verification of explicit local snapshot pin, geometry refresh, retained transform/material, undo/redo/reopen and missing-resource recovery; portable source packaging now includes typed source pins and transactional recovery (focused tests passed; cross-client visual rerun pending); general external hierarchy references and Gap12 reuse remain open. Full topology collaboration/cloud, real accounts and devices remain open. See [detailed implementation and QA](gap16-evidence.md).

16-10: actual local editor static position collaboration, ordered authoritative metadata, conflict and expiring exclusive mesh lease, and explicit 30-second opt-in selection presence. Two Chromium tabs successfully shared/refreshed/cleared presence, separate geometry and metadata workflows verified. Remote account deployment and general topology merge remain open under 16-09/12.
