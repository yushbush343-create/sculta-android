# Gap 20 work split: items 30 to 49

Claude and Codex work at the same time on separate branches. The acceptance text for each item is in [the roadmap](Sculta-Gaps-20-27-Roadmap.md).

| Owner | Items | Area |
|---|---|---|
| Claude | 34 to 42, 45 | Characters, muscles, hair, clothing, rigging, animation, lip sync, motion capture, procedural animation, physics |
| Codex | 30 to 33, 43, 44, 46 to 49 | Item 30, project size, sculpting, retopology, rendering, geometry nodes, compositing, AI generation, import/export, collaboration |

Items 50 to 60 are not assigned. Most need a phone, Roblox Studio or a deployed worker.

## Rules

- Start from `claude/gap20-01`. Pull requests 39 to 42 are stacked and still open, so older branches lack their changes.
- Use one branch and one draft pull request per batch: `claude/gap20-<items>` or `codex/gap20-<items>`. Do not push to the other owner's branches or merge.
- Do not change files in the other owner's area. If a fix needs one, describe it in the pull request and leave it to the owner.
- Shared files are `app.mjs`, `index.html`, `styles.css`, `viewport.mjs`, `mcp-tools.mjs` and `mcp-relay/lib/tools.mjs`. Keep edits there small, and do not reformat them. The two MCP tool lists must stay equal.
- Tick only your own lines in the roadmap. Claude writes evidence in `Gap20-verification.md`, Codex in `Gap20-verification-codex.md`.
- Follow `AGENTS.md`. Run `npm run check` before each push, and state what was not checked.
