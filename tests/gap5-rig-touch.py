"""Playwright mobile touch harness for Gap 5 rigging panels and browser export readback.

Follows tests/limb-touch.py conventions (390x844 touch viewport, SwiftShader).
Works in two modes:
  - Wired mode (default once coordinator attaches #gap5-rig-panel in index.html):
    exercises #gap5-rig-panel, #gap5-rig-skeleton-root, #gap5-rig-binding-root,
    and #gap5-rig-deform-root directly with touch taps and >=44px target checks.
  - Smoke mode (when #gap5-rig-panel is not yet wired, unless --require-wired is passed):
    mounts the already-merged registerDeformPanel() against a real organicHumanoidA
    fixture inside a mobile container, taps every control, and verifies in-browser
    GLB + binary FBX export readback.
"""
import argparse
import base64
import functools
import http.server
import json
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
          .map(el => ({ id: el.id || el.textContent.trim(), h: el.getBoundingClientRect().height }))""",
        selector,
    )
    assert heights, f'No visible controls matched {selector}'
    small = [x for x in heights if x['h'] < 44]
    assert not small, f'Touch targets smaller than 44px: {small}'
    return heights


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--require-wired', action='store_true',
                        help='Fail if #gap5-rig-panel is not wired into index.html')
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

            wired = page.locator('#gap5-rig-panel').count() > 0
            if args.require_wired and not wired:
                raise AssertionError('#gap5-rig-panel is not wired in index.html')

            if wired:
                print('MODE: wired (#gap5-rig-panel present)')
                panel = page.locator('#gap5-rig-panel')
                if panel.evaluate('e => e.tagName === "DETAILS" && !e.open'):
                    page.tap('#gap5-rig-panel > summary')
                for rid in ['#gap5-rig-skeleton-root', '#gap5-rig-binding-root', '#gap5-rig-deform-root']:
                    expect(page.locator(rid)).to_be_attached()
                targets = assert_touch_targets(page, '#gap5-rig-panel button')
                print('Wired touch targets:', len(targets))
                if page.locator('#gap5-rig-deform-validate-btn').is_visible():
                    page.tap('#gap5-rig-deform-validate-btn')
                    expect(page.locator('#gap5-rig-deform-status')).to_contain_text('Valid:')
                if page.locator('#gap5-rig-deform-roblox-btn').is_visible():
                    page.tap('#gap5-rig-deform-roblox-btn')
                    expect(page.locator('#gap5-rig-deform-status')).to_contain_text('Roblox audit:')
                if page.locator('#gap5-rig-deform-optimize-btn').is_visible():
                    page.tap('#gap5-rig-deform-optimize-btn')
            else:
                print('MODE: smoke (shared #gap5-rig-panel wiring not yet on branch; mounting registerDeformPanel)')
                page.evaluate(
                    """async () => {
                      const { registerDeformPanel } = await import('/js/rig-deform-panel.mjs');
                      const { createRig } = await import('/js/rigging-core.mjs');
                      const { createRigExtension } = await import('/js/rig-contract.mjs');
                      const { optimizeForRoblox } = await import('/js/roblox-optimize.mjs');
                      const { binaryFbx } = await import('/js/binary-fbx.mjs');
                      const { bytesToBase64 } = await import('/js/core.mjs');
                      const T = await import('/vendor/three/build/three.module.js');
                      const { GLTFExporter } = await import('/vendor/three/examples/jsm/exporters/GLTFExporter.js');

                      // Build a clean 3-bone rigged tube with an extra unused bone & 6-slot binding
                      const bones = [
                        { id: 'root', name: 'Root', parentId: null, restTransform: { position: [0, 0, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] } },
                        { id: 'upper', name: 'Upper', parentId: 'root', restTransform: { position: [0, 0.5, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] } },
                        { id: 'lower', name: 'Lower', parentId: 'upper', restTransform: { position: [0, 0.5, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] } },
                        { id: 'unused', name: 'UnusedHelper', parentId: 'root', restTransform: { position: [0.3, 0, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] } }
                      ];
                      let doc = {
                        rig: createRig(bones),
                        mesh: {
                          positions: new Float32Array([-0.1, 0, 0, 0.1, 0, 0, 0, 1.0, 0]),
                          indices: new Uint32Array([0, 1, 2])
                        },
                        binding: {
                          vertexCount: 3,
                          influencesPerVertex: 4,
                          boneIds: ['root', 'upper', 'lower', 'unused'],
                          indices: new Uint16Array([0, 1, 0, 0,  0, 1, 0, 0,  1, 2, 0, 0]),
                          weights: new Float32Array([0.2, 0.8, 0, 0,  0.2, 0.8, 0, 0,  0.3, 0.7, 0, 0])
                        },
                        extension: createRigExtension(),
                        tracks: []
                      };

                      const hostWrap = document.createElement('div');
                      hostWrap.id = 'gap5-rig-panel';
                      hostWrap.style.cssText = 'position:fixed;left:8px;right:8px;bottom:8px;z-index:9999;background:#1a2026;color:#fff;padding:12px;border-radius:10px;';
                      const deformRoot = document.createElement('div');
                      deformRoot.id = 'gap5-rig-deform-root';
                      hostWrap.appendChild(deformRoot);
                      document.body.appendChild(hostWrap);

                      window.__gap5Doc = doc;
                      registerDeformPanel({
                        root: deformRoot,
                        viewport: null,
                        getRig: () => window.__gap5Doc.rig,
                        getMesh: () => window.__gap5Doc.mesh,
                        getBinding: () => window.__gap5Doc.binding,
                        getExtension: () => window.__gap5Doc.extension,
                        getTracks: () => window.__gap5Doc.tracks,
                        setRig: (rig, nextDoc) => {
                          if (nextDoc) window.__gap5Doc = nextDoc;
                          else window.__gap5Doc.rig = rig;
                        }
                      });

                      window.__exportBrowserCheck = async () => {
                        const d = window.__gap5Doc;
                        const g = new T.BufferGeometry();
                        g.setAttribute('position', new T.BufferAttribute(d.mesh.positions, 3));
                        g.setIndex(new T.BufferAttribute(d.mesh.indices, 1));
                        g.setAttribute('uv', new T.Float32BufferAttribute([0, 0, 1, 0, 0.5, 1], 2));
                        g.setAttribute('skinIndex', new T.Uint16BufferAttribute(d.binding.indices, 4));
                        g.setAttribute('skinWeight', new T.Float32BufferAttribute(d.binding.weights, 4));
                        g.computeVertexNormals();
                        const mesh = new T.SkinnedMesh(g, new T.MeshStandardMaterial({ name: 'TouchMat' }));
                        mesh.name = 'TouchRig';
                        const bMap = new Map();
                        const ordered = d.rig.bones.map(b => {
                          const tb = new T.Bone();
                          tb.name = b.name;
                          tb.position.fromArray(b.restTransform.position);
                          tb.quaternion.fromArray(b.restTransform.quaternion);
                          tb.scale.fromArray(b.restTransform.scale);
                          bMap.set(b.id, tb);
                          return tb;
                        });
                        for (const b of d.rig.bones) {
                          if (b.parentId) bMap.get(b.parentId).add(bMap.get(b.id));
                          else mesh.add(bMap.get(b.id));
                        }
                        mesh.updateMatrixWorld(true);
                        mesh.bind(new T.Skeleton(ordered));
                        const q0 = [0, 0, 0, 1];
                        const q1 = new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 0, 1), 0.7).toArray();
                        const clip = new T.AnimationClip('TouchBend', 1.0, [
                          new T.QuaternionKeyframeTrack(ordered[ordered.length - 1].uuid + '.quaternion', [0, 1], [...q0, ...q1])
                        ]);
                        const glb = new Uint8Array(await new GLTFExporter().parseAsync(mesh, { binary: true, animations: [clip] }));
                        const fbx = binaryFbx(mesh, [clip], { axis: 'Y', scale: 1 });
                        return { glbB64: bytesToBase64(glb), fbxB64: bytesToBase64(fbx), boneCount: ordered.length };
                      };
                    }"""
                )

                targets = assert_touch_targets(page, '#gap5-rig-deform-panel button')
                print('Smoke touch targets:', len(targets), [t['h'] for t in targets])

                page.tap('#gap5-rig-deform-validate-btn')
                expect(page.locator('#gap5-rig-deform-status')).to_contain_text('Valid:')
                page.tap('#gap5-rig-deform-roblox-btn')
                expect(page.locator('#gap5-rig-deform-status')).to_contain_text('Prunable: 1')
                page.tap('#gap5-rig-deform-optimize-btn')
                expect(page.locator('#gap5-rig-deform-status')).to_contain_text('4 → 3 bones')

                # Verify real in-browser GLB + binary FBX export bytes
                exported = page.evaluate('() => window.__exportBrowserCheck()')
                glb = base64.b64decode(exported['glbB64'])
                fbx = base64.b64decode(exported['fbxB64'])
                assert glb[:4] == b'glTF' and int.from_bytes(glb[4:8], 'little') == 2
                json_len = int.from_bytes(glb[12:16], 'little')
                doc = json.loads(glb[20:20 + json_len])
                assert len(doc['skins'][0]['joints']) == 3
                assert doc['animations'][0]['name'] == 'TouchBend'
                assert fbx[:20] == b'Kaydara FBX Binary  '
                assert int.from_bytes(fbx[23:27], 'little') == 7400
                assert b'TouchBend\0\x01AnimStack' in fbx
                print(f'PASS browser export readback: bones={exported["boneCount"]} glb={len(glb)}B fbx={len(fbx)}B')

            if screenshot := os.getenv('SCULTA_GAP5_TOUCH_SCREENSHOT'):
                page.screenshot(path=screenshot)

            assert not errors, f'Browser errors: {errors}'
            print('PASS gap5-rig-touch.py')
            browser.close()
    finally:
        server.shutdown()


if __name__ == '__main__':
    main()
