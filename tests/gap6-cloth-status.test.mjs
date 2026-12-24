import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
// The real updateAnimationPanel controls the progress label and allows cancellation.
// The Chromium integration test exercises actual Play/Stop and cached replay.
const app = readFileSync(new URL('../app/src/main/assets/js/app.mjs', import.meta.url),'utf8');
const index=readFileSync(new URL('../app/src/main/assets/index.html',import.meta.url),'utf8');
test('timeline exposes preparation before PLAYING and announces status accessibly',()=>{
  assert.ok(/state\.clothPreparing\s*\?\s*`PREPARING CLOTH/.test(app), "missing preparation label");
  assert.ok(/<span id="animation-status" role="status"/.test(index), "missing status role");
});
