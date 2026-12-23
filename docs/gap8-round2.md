# Gap 8, round 2: finish the phases

Read `docs/gap8-contract.md`, `docs/gap8.md`, your `docs/gap8-notes/<area>.md` and the phase text quoted in your task.
Now available: the Rust engine and three.js are built (linked into your worktree), and headless Chromium with software
WebGL2 works: see `/tmp/br/run.mjs` (`ROOT=<your worktree>/app/src/main/assets node script.mjs`, `open()` returns a 390x844
touch page) and `/tmp/br/all.mjs` for how the VFX panel is driven. Put your scripts in your own folder `/tmp/br-<area>/`
(import `/tmp/br/run.mjs`). Screenshots you rely on must be looked at with Read. Install nothing new.

Goal: close every gap listed for your phases that can be closed on this machine. A phone, Roblox Studio and an Android SDK
do not exist: leave those gates BLOCKED and say exactly what to run there. Update your notes with per phase:
COMPLETE (every gate that applies passed, with the evidence), or what remains and why. Never mark COMPLETE when a phone or
Studio check is part of the phase.
Edit only your own files. Shared files (vfx-host, vfx-runtime, vfx-contract, vfx-store, app.mjs, index.html, project-core,
mcp-*) belong to the lead: put the exact wiring you need in your notes and final answer. Test first. Do not commit or push.
