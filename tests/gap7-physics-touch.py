"""Playwright mobile touch harness for Gap 7 physics scene editor panel.

Follows tests/gap5-rig-touch.py conventions (390x844 touch viewport, SwiftShader).
Works in two modes:
  - Wired mode (once #gap7-physics-panel / #gap7-physics-root are wired in index.html):
    exercises the wired panel directly with touch taps, >=44px target checks,
    live physics step movement on crate_1, real bake track generation, and
    physicsScene project round-trip persistence.
  - Smoke mode (default while #gap7-physics-panel is not yet wired, unless --require-wired is passed):
    mounts registerPhysicsPanel() standalone inside a mobile overlay container,
    checks every visible button/select/input is >=44px tall, taps playback/history/inspector
    controls, and verifies role="status" updates with zero console/page errors.
"""
import argparse
import functools
import http.server
import os
import shutil
import threading
from pathlib import Path
from playwright.sync_api import expect, sync_playwright


def find_browser():
    return (
        os.getenv('CHROMIUM_EXECUTABLE_PATH')
        or shutil.which('chromium')
        or '/usr/bin/google-chrome'
    )


def assert_touch_targets(page, selector):
    heights = page.evaluate(
        """sel => Array.from(document.querySelectorAll(sel))
          .filter(el => el.offsetParent !== null)
          .map(el => ({ id: el.id || el.textContent.trim(), tag: el.tagName, h: el.getBoundingClientRect().height }))""",
        selector,
    )
    assert heights, f'No visible controls matched {selector}'
    small = [x for x in heights if x['h'] < 44]
    assert not small, f'Touch targets smaller than 44px: {small}'
    return heights


def exercise_panel(page, wired=False):
    panel_sel = '#gap7-physics-panel' if wired else '#gap7-physics-host'
    targets = assert_touch_targets(
        page,
        f'{panel_sel} button, {panel_sel} select, {panel_sel} input',
    )
    print('Touch targets verified:', len(targets), [round(t['h'], 1) for t in targets])

    if wired:
        verify_wired_qa_contracts(page)

    page.tap('#gap7-physics-validate-btn')
    expect(page.locator('#gap7-physics-status')).to_contain_text('Valid:')

    page.tap('#gap7-physics-budget-btn')
    expect(page.locator('#gap7-physics-status')).to_contain_text('Budget')

    page.tap('#gap7-physics-add-body-btn')
    expect(page.locator('#gap7-physics-status')).to_contain_text('Added body')

    page.select_option('#gap7-physics-profile-select', 'low')
    expect(page.locator('#gap7-physics-status')).to_contain_text('Profile: low')

    page.tap('#gap7-physics-debug-btn')
    expect(page.locator('#gap7-physics-status')).to_contain_text('Debug viz: on')

    page.tap('#gap7-physics-undo-btn')
    expect(page.locator('#gap7-physics-status')).to_contain_text('Undid')

    page.tap('#gap7-physics-redo-btn')
    expect(page.locator('#gap7-physics-status')).to_contain_text('Redid')

    page.tap('#gap7-physics-reset-btn')
    expect(page.locator('#gap7-physics-status')).to_contain_text('Reset')

    page.tap('#gap7-physics-play-btn')
    expect(page.locator('#gap7-physics-status')).to_contain_text('Playing')

    page.tap('#gap7-physics-pause-btn')
    expect(page.locator('#gap7-physics-status')).to_contain_text('Paused')

    page.tap('#gap7-physics-reset-btn')
    expect(page.locator('#gap7-physics-status')).to_contain_text('Reset')

    if not wired:
        page.tap('#gap7-physics-step-btn')
        expect(page.locator('#gap7-physics-status')).to_contain_text('Step')


def verify_wired_qa_contracts(page):
    """Verify Gap 7 QA contracts in the live wired browser runtime:
    1) Live Step moves crate_1 downward (UI tap + 120-step MCP check + reset to 1.5 m).
    2) Bake returns real non-empty animation tracks (keyframes.length >= 2) with displacement.
    3) physicsScene is wired in app.mjs and survives v5 JSON + packed project round-trip.
    """
    # --- 1. Live Step Movement (Bug 1) ---
    initial_y = page.evaluate(
        """async () => {
          const host = window.__gap7Physics?.host;
          if (host?.getScene) {
            const c = host.getScene().bodies.find(b => b.id === 'crate_1');
            if (c) return c.position[1];
          }
          const { runGap7McpTool } = await import('/js/gap7-physics-host.mjs');
          const exp = runGap7McpTool('sculta_phys_export', { target: 'sculta' });
          const c = exp.value?.scene?.bodies?.find(b => b.id === 'crate_1');
          return c ? c.position[1] : null;
        }"""
    )
    assert initial_y is not None and abs(initial_y - 1.5) < 1e-3, (
        f'Expected initial crate_1 y=1.5 m, got {initial_y}'
    )

    # Tap #gap7-physics-step-btn 5 times and verify crate_1 moves downward
    for _ in range(5):
        page.tap('#gap7-physics-step-btn')
    expect(page.locator('#gap7-physics-status')).to_contain_text('Step')

    tap_y = page.evaluate(
        """async () => {
          const host = window.__gap7Physics?.host;
          if (host?.getScene) {
            const c = host.getScene().bodies.find(b => b.id === 'crate_1');
            if (c) return c.position[1];
          }
          const { runGap7McpTool } = await import('/js/gap7-physics-host.mjs');
          const exp = runGap7McpTool('sculta_phys_export', { target: 'sculta' });
          const c = exp.value?.scene?.bodies?.find(b => b.id === 'crate_1');
          return c ? c.position[1] : null;
        }"""
    )
    assert tap_y is not None and tap_y < initial_y - 1e-4, (
        f'Tapping #gap7-physics-step-btn did not move crate_1 downward (before={initial_y}, after 5 taps={tap_y})'
    )

    # Step 120 fixed frames through MCP hook and verify crate_1 reaches ground (~0.25 m)
    step120 = page.evaluate(
        """async () => {
          const { runGap7McpTool } = await import('/js/gap7-physics-host.mjs');
          runGap7McpTool('sculta_phys_reset', {});
          const res = runGap7McpTool('sculta_phys_step', { steps: 120 });
          const bodies = res.value?.result?.bodies
            ?? res.value?.result?.scene?.bodies
            ?? res.value?.bodies
            ?? res.value?.scene?.bodies
            ?? runGap7McpTool('sculta_phys_export', { target: 'sculta' }).value?.scene?.bodies;
          const crate = bodies?.find(b => b.id === 'crate_1');
          return { ok: res.ok, y: crate ? crate.position[1] : null };
        }"""
    )
    assert step120['ok'] is True, f'sculta_phys_step failed: {step120}'
    assert step120['y'] is not None and abs(step120['y'] - 1.5) > 1.0 and 0.10 <= step120['y'] <= 0.45, (
        f'120 steps did not drop crate_1 to ground (~0.25 m): {step120}'
    )
    print(f"Live step verified: crate_1 y {initial_y:.3f} -> (5 taps) {tap_y:.4f} -> (120 steps) {step120['y']:.4f} m")

    # Reset button restores crate_1 back to 1.5 m
    page.tap('#gap7-physics-reset-btn')
    expect(page.locator('#gap7-physics-status')).to_contain_text('Reset')
    reset_y = page.evaluate(
        """async () => {
          const host = window.__gap7Physics?.host;
          if (host?.getScene) {
            const c = host.getScene().bodies.find(b => b.id === 'crate_1');
            if (c) return c.position[1];
          }
          const { runGap7McpTool } = await import('/js/gap7-physics-host.mjs');
          const exp = runGap7McpTool('sculta_phys_export', { target: 'sculta' });
          const c = exp.value?.scene?.bodies?.find(b => b.id === 'crate_1');
          return c ? c.position[1] : null;
        }"""
    )
    assert reset_y is not None and abs(reset_y - 1.5) < 1e-3, (
        f'Reset did not restore crate_1 to 1.5 m, got {reset_y}'
    )

    # --- 2. Bake Real Animation Tracks (Bug 3) ---
    if page.locator('#gap7-physics-bake-btn').count() > 0:
        page.tap('#gap7-physics-bake-btn')

    bake_info = page.evaluate(
        """async () => {
          const { runGap7McpTool } = await import('/js/gap7-physics-host.mjs');
          const res = runGap7McpTool('sculta_phys_bake', {
            targetId: 'crate_1',
            targetKind: 'object',
            fps: 30,
            durationSec: 2
          });
          const tracks = res.value?.tracks ?? null;
          const track = Array.isArray(tracks)
            ? (tracks.find(t => t?.objectId === 'crate_1') ?? tracks[0])
            : null;
          const kfs = track?.keyframes ?? [];
          const ys = kfs.map(k => k?.transform?.position?.[1]).filter(Number.isFinite);
          return {
            ok: res.ok,
            keys: Object.keys(res.value ?? {}),
            trackCount: Array.isArray(tracks) ? tracks.length : 0,
            keyframeCount: kfs.length,
            yStart: ys.length ? ys[0] : null,
            yEnd: ys.length ? ys[ys.length - 1] : null,
            ySpan: ys.length ? (Math.max(...ys) - Math.min(...ys)) : 0
          };
        }"""
    )
    assert bake_info['ok'] is True, f'sculta_phys_bake failed: {bake_info}'
    assert bake_info['trackCount'] >= 1 and bake_info['keyframeCount'] >= 2, (
        f'Bake must return non-empty animation tracks with >= 2 keyframes: {bake_info}'
    )
    assert bake_info['ySpan'] > 0.5, (
        f'Baked track must capture real downward displacement (> 0.5 m): {bake_info}'
    )
    print(
        f"Bake verified: {bake_info['trackCount']} track(s), {bake_info['keyframeCount']} keyframes, "
        f"y {bake_info['yStart']:.3f} -> {bake_info['yEnd']:.3f} m"
    )

    # --- 3. Project physicsScene Round-Trip Wiring (Bug 2) ---
    rt_info = page.evaluate(
        """async () => {
          const appResp = await fetch('/js/app.mjs');
          const appSrc = await appResp.text();
          const hasAppWiring = /physicsScene\\s*:/.test(appSrc) && /project\\.physicsScene/.test(appSrc);

          const { runGap7McpTool } = await import('/js/gap7-physics-host.mjs');
          const {
            createProject, serializeProject, parseProject, packProject, unpackProject
          } = await import('/js/project-core.mjs');

          runGap7McpTool('sculta_phys_set_settings', { qualityProfile: 'low', seed: 4242 });
          runGap7McpTool('sculta_phys_step', { steps: 30 });

          const host = window.__gap7Physics?.host;
          const activeScene = host?.getScene
            ? host.getScene()
            : runGap7McpTool('sculta_phys_export', { target: 'sculta' }).value?.scene;

          const project = createProject({
            name: 'Touch Roundtrip Test',
            script: 'box(1, 1, 1)',
            physicsScene: activeScene
          });
          const jsonParsed = parseProject(serializeProject(project));
          const dummyGlb = new Uint8Array([0x67, 0x6c, 0x54, 0x46, 2, 0, 0, 0, 12, 0, 0, 0]);
          const unpacked = unpackProject(packProject(project, dummyGlb));

          // Simulate reset + reopen restore into live host
          runGap7McpTool('sculta_phys_reset', {});
          if (host?.loadScene) host.loadScene(unpacked.project.physicsScene);
          else if (host?.setScene) host.setScene(unpacked.project.physicsScene);

          const restoredScene = host?.getScene
            ? host.getScene()
            : runGap7McpTool('sculta_phys_export', { target: 'sculta' }).value?.scene;

          const activeCrateY = activeScene?.bodies?.find(b => b.id === 'crate_1')?.position?.[1] ?? null;
          const restoredCrateY = restoredScene?.bodies?.find(b => b.id === 'crate_1')?.position?.[1] ?? null;

          return {
            hasAppWiring,
            hasGlobalHost: Boolean(host),
            jsonMatch: JSON.stringify(jsonParsed.physicsScene) === JSON.stringify(activeScene),
            packedMatch: JSON.stringify(unpacked.project.physicsScene) === JSON.stringify(activeScene),
            activeProfile: activeScene?.qualityProfile,
            restoredProfile: restoredScene?.qualityProfile,
            activeSeed: activeScene?.seed,
            restoredSeed: restoredScene?.seed,
            activeCrateY,
            restoredCrateY
          };
        }"""
    )
    assert rt_info['hasAppWiring'] is True, f'app.mjs missing physicsScene save/open wiring: {rt_info}'
    assert rt_info['jsonMatch'] is True and rt_info['packedMatch'] is True, (
        f'project-core v5 JSON/packed physicsScene round-trip mismatch: {rt_info}'
    )
    assert rt_info['restoredProfile'] == 'low' and rt_info['restoredSeed'] == 4242, (
        f'Restored physicsScene settings mismatch after simulated reopen: {rt_info}'
    )
    assert (
        rt_info['activeCrateY'] is not None
        and rt_info['restoredCrateY'] is not None
        and abs(rt_info['activeCrateY'] - rt_info['restoredCrateY']) < 1e-4
    ), f'Restored crate_1 Y mismatch after simulated reopen: {rt_info}'
    print(
        f"Project round-trip verified: profile={rt_info['restoredProfile']}, seed={rt_info['restoredSeed']}, "
        f"crate_1 y={rt_info['restoredCrateY']:.4f} m"
    )


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument(
        '--require-wired',
        action='store_true',
        help='Fail if #gap7-physics-panel / #gap7-physics-root are not wired into index.html',
    )
    args = parser.parse_args()

    assets = Path(__file__).resolve().parents[1] / 'app/src/main/assets'
    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(assets))
    server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(
                executable_path=find_browser(),
                args=['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
            )
            page = browser.new_page(has_touch=True, viewport={'width': 390, 'height': 844})
            page.set_default_timeout(18000)
            errors = []
            page.on('pageerror', lambda e: (print('ERROR', e), errors.append(str(e))))
            page.on(
                'console',
                lambda m: (
                    None
                    if (
                        m.type != 'error'
                        or 'frame-ancestors' in m.text
                        or (m.location and m.location.get('url', '').endswith('/favicon.ico'))
                    )
                    else (print('CONSOLE_ERR', m.text[:200]), errors.append(m.text[:200]))
                ),
            )

            page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all')
            page.wait_for_selector('.scene-item')
            page.wait_for_selector('#run-button:enabled')

            wired = (
                page.locator('#gap7-physics-panel').count() > 0
                and page.locator('#gap7-physics-root').count() > 0
            )
            if args.require_wired and not wired:
                raise AssertionError('#gap7-physics-panel / #gap7-physics-root are not wired in index.html')

            if wired:
                print('MODE: wired (#gap7-physics-panel and #gap7-physics-root present)')
                panel = page.locator('#gap7-physics-panel')
                if panel.evaluate('e => e.tagName === "DETAILS" && !e.open'):
                    page.tap('#gap7-physics-panel > summary')
                expect(page.locator('#gap7-physics-root')).to_be_attached()
                exercise_panel(page, wired=True)
            else:
                print('MODE: smoke (shared #gap7-physics-panel wiring not yet on branch; mounting registerPhysicsPanel)')
                page.evaluate(
                    """async () => {
                      const { registerPhysicsPanel } = await import('/js/physics-panel.mjs');
                      const { createPhysicsScene } = await import('/js/physics-contract.mjs');

                      const hostWrap = document.createElement('div');
                      hostWrap.id = 'gap7-physics-host';
                      hostWrap.style.cssText = 'position:fixed;left:8px;right:8px;bottom:8px;max-height:70vh;overflow:auto;z-index:9999;background:#1a2026;color:#fff;padding:12px;border-radius:10px;';
                      const root = document.createElement('div');
                      root.id = 'gap7-physics-root';
                      hostWrap.appendChild(root);
                      document.body.appendChild(hostWrap);

                      window.__gap7Scene = createPhysicsScene({
                        seed: 1001,
                        qualityProfile: 'balanced',
                        bodies: [
                          { id: 'ground', name: 'Ground', mode: 'static', mass: 0, position: [0, -0.5, 0], rotation: [0, 0, 0, 1] },
                          { id: 'crate-0', name: 'Crate 0', mode: 'dynamic', mass: 5, position: [0, 0.5, 0], rotation: [0, 0, 0, 1] }
                        ]
                      });

                      window.__gap7Panel = registerPhysicsPanel({
                        root,
                        viewport: null,
                        getScene: () => window.__gap7Scene,
                        setScene: (next) => { window.__gap7Scene = next; }
                      });
                    }"""
                )
                exercise_panel(page, wired=False)

            if screenshot := os.getenv('SCULTA_GAP7_TOUCH_SCREENSHOT'):
                page.screenshot(path=screenshot)

            assert not errors, f'Browser errors: {errors}'
            print('PASS gap7-physics-touch.py')
            browser.close()
    finally:
        server.shutdown()


if __name__ == '__main__':
    main()
