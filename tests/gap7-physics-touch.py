"""Playwright mobile touch harness for Gap 7 physics scene editor panel.

Follows tests/gap5-rig-touch.py conventions (390x844 touch viewport, SwiftShader).
Works in two modes:
  - Wired mode (once coordinator attaches #gap7-physics-panel / #gap7-physics-root in index.html):
    exercises the wired panel directly with touch taps and >=44px target checks.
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


def exercise_panel(page):
    targets = assert_touch_targets(page, '#gap7-physics-panel button, #gap7-physics-panel select, #gap7-physics-panel input')
    print('Touch targets verified:', len(targets), [round(t['h'], 1) for t in targets])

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

    page.tap('#gap7-physics-play-btn')
    expect(page.locator('#gap7-physics-status')).to_contain_text('Playing')

    page.tap('#gap7-physics-step-btn')
    expect(page.locator('#gap7-physics-status')).to_contain_text('Stepped to 1')

    page.tap('#gap7-physics-pause-btn')
    expect(page.locator('#gap7-physics-status')).to_contain_text('Paused')

    page.tap('#gap7-physics-undo-btn')
    expect(page.locator('#gap7-physics-status')).to_contain_text('Undid')

    page.tap('#gap7-physics-redo-btn')
    expect(page.locator('#gap7-physics-status')).to_contain_text('Redid')

    page.tap('#gap7-physics-reset-btn')
    expect(page.locator('#gap7-physics-status')).to_contain_text('Reset')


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

            page.goto(f'http://127.0.0.1:{server.server_port}/index.html')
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
                exercise_panel(page)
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
                exercise_panel(page)

            if screenshot := os.getenv('SCULTA_GAP7_TOUCH_SCREENSHOT'):
                page.screenshot(path=screenshot)

            assert not errors, f'Browser errors: {errors}'
            print('PASS gap7-physics-touch.py')
            browser.close()
    finally:
        server.shutdown()


if __name__ == '__main__':
    main()
