# Sculta development workflow

Use this workflow for Android changes and coordinated work in the Sculta Rust checkout. Keep app sources, developer tooling and generated engine assets separate.

## Before coding

- Read the handover, current roadmap, recent commits, local instructions and CI build configuration. Identify dependencies, acceptance criteria, regression risks and the smallest independently testable change.
- Check which skills and MCP tools are actually available. Open only relevant guidance. Use Superpowers for planning, test-first implementation, debugging and verification. Apply Agent Skills, Karpathy and Ponytail to keep changes focused. Use Serena for symbol lookup when exposed, otherwise search source directly.
- For mobile UI, use UI UX Pro Max for touch and accessibility. Review legibility and consistency with Impeccable and Taste. Use the two Awesome Design collections as references when helpful. Preserve the existing editor conventions.
- Use RTK for routine command summaries and Token Skill, Headroom or Context Mode for large logs when available. Retain raw errors and evidence. Missing integrations should not stop local work. Keep project-local tool installs, credentials and machine-specific paths out of commits and APKs.

## Implement and verify

- Reproduce a bug or write a failing test before changing behavior. Verify the fix and cover adjacent operations, cancellation, undo, invalid input, project reload and legacy data as applicable.
- Review the diff with Agent Skills or gstack. Use relevant Awesome Claude Skills for specialized checks. Exercise touch input in a mobile-size WebView or Chromium with Playwright. Check actual output, including export in an independent viewer. Never infer device behavior from compilation.
- Run npm run check with the prepared engine, locked Rust tests for core, lang, CLI, MCP, server and print, Android debug unit tests and assembleDebug. Prefer local Cloud builds. Check APK signature, test reports and packaged assets. Retest regressions after fixes.
- Track viewport, editing, sculpting, remeshing, detail, masks, retopology, texture painting, materials, rigging, animation, MCP and import/export. Distinguish physical Android checks from simulations. Defer optional performance settings until after Phase 20.

## Handover

Update the roadmap and device checklist. Use Humanizer for clear documentation and Caveman for concise updates without dropping technical facts. Report changes, bugs, commit, APK, patch, verification evidence, limitations and next phase. No external publishing, messaging or merging without user authorization.

After each development batch, commit the project changes, push to GitHub and verify the remote commit. Use a feature branch unless the user requests a merge to main. Exclude local tools, generated dependencies and signing material.
