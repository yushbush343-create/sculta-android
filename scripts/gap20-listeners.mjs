// Test browser only. Record source locations and HTML constraints without collecting field values.
import { open } from '../tests/gap8-browser-kit.mjs';

export async function listenerSnapshot() {
  const { page, close, errors } = await open();
  try {
    await page.addInitScript(() => {
      const registry = new WeakMap();
      function record(target, type) {
        if (
          !(target instanceof HTMLElement) ||
          !['click', 'change', 'input', 'pointerdown', 'touchstart', 'keydown', 'submit'].includes(type)
        )
          return;
        const location = new Error().stack.match(/\/js\/([\w-]+\.mjs:\d+:\d+)/)?.[1];
        if (!location) return;
        const events = registry.get(target) ?? [];
        events.push({ type, location });
        registry.set(target, events);
      }
      const original = EventTarget.prototype.addEventListener;
      EventTarget.prototype.addEventListener = function (type, ...args) {
        record(this, type);
        return original.call(this, type, ...args);
      };
      for (const key of [
        'onclick',
        'onchange',
        'oninput',
        'onpointerdown',
        'ontouchstart',
        'onkeydown',
        'onsubmit',
      ]) {
        const descriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, key);
        if (!descriptor?.set || !descriptor.configurable) continue;
        Object.defineProperty(HTMLElement.prototype, key, {
          ...descriptor,
          set(fn) {
            if (typeof fn === 'function') record(this, key.slice(2));
            return descriptor.set.call(this, fn);
          },
        });
      }
      window.qualityRegistrations = (element) => registry.get(element) || [];
    });
    await page.reload();
    await page.locator('#run-button:enabled').waitFor({ timeout: 90000 });
    await page.locator('.scene-item').first().waitFor({ timeout: 90000 });
    // Chromium reports this meta-only deployment warning on each page load.
    for (const message of errors) {
      if (
        message !==
        "The Content Security Policy directive 'frame-ancestors' is ignored when delivered via a <meta> element."
      )
        throw Error(message);
      console.warn(message);
    }
    return await page.evaluate(() =>
      Array.from(
        document.querySelectorAll(
          'button,input:not([type=hidden]),select,textarea,canvas[tabindex],input[type=file]',
        ),
        (e) => {
          const direct = window.qualityRegistrations(e),
            ancestors = [];
          for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) {
            for (const event of window.qualityRegistrations(p))
              ancestors.push({ ...event, ancestor: p.id || p.tagName });
          }
          const limits = {};
          for (const k of ['min', 'max', 'step', 'maxlength', 'accept', 'required', 'multiple'])
            if (e.hasAttribute(k)) limits[k] = e.getAttribute(k);
          if (e.tagName === 'SELECT') limits.options = e.options.length;
          return { id: e.id || null, tag: e.tagName.toLowerCase(), direct, ancestors, limits };
        },
      ),
    );
  } finally {
    await close();
  }
}
