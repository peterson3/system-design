// Carrega a página inteira em um DOM simulado. O Vite resolve CSS e import.meta.glob como no build.
import fs from 'node:fs';
import { JSDOM } from 'jsdom';
import { createServer } from 'vite';

const root = new URL('..', import.meta.url);
export async function openPage() {
  const dom = new JSDOM(fs.readFileSync(new URL('index.html', root), 'utf8').replace(/<script[\s\S]*?<\/script>/g, ''), { url: 'http://localhost/', pretendToBeVisual: true });
  const { window } = dom;
  window.matchMedia = () => ({ matches: false, addEventListener() {} });
  window.document.elementFromPoint = () => window.hit ?? null;
  // jsdom não calcula layout: tamanhos fixos bastam para o canvas
  Object.defineProperties(window.HTMLElement.prototype, { offsetWidth: { get() { return 150; } }, offsetHeight: { get() { return this.hidden ? 0 : 98; } }, clientWidth: { get() { return 1000; } }, clientHeight: { get() { return 700; } } });
  for (const k of ['window', 'document', 'localStorage', 'location', 'matchMedia', 'HTMLElement', 'Event', 'Node', 'requestAnimationFrame', 'cancelAnimationFrame', 'DOMParser', 'getComputedStyle'])
    Object.defineProperty(globalThis, k, { value: k === 'window' ? window : window[k], configurable: true, writable: true });
  for (const k of ['addEventListener', 'removeEventListener', 'dispatchEvent']) globalThis[k] = window[k].bind(window);
  const vite = await createServer({ root: root.pathname, configFile: false, appType: 'custom', logLevel: 'error', server: { middlewareMode: true, hmr: false, ws: false }, optimizeDeps: { noDiscovery: true } });
  await vite.ssrLoadModule('/src/main.js');
  const load = p => vite.ssrLoadModule(p), $ = s => window.document.querySelector(s), $$ = s => [...window.document.querySelectorAll(s)];
  const fire = (el, type, props = {}) => el.dispatchEvent(Object.assign(new window.Event(type, { bubbles: true, cancelable: true }), props));
  return {
    window, load, $, $$, fire,
    click: s => fire(typeof s === 'string' ? $(s) : s, 'click'),
    set: (s, value) => { const el = $(s); if (el.type === 'checkbox') el.checked = value; else el.value = value; fire(el, 'input'); fire(el, 'change'); },
    // aperta, move e solta o ponteiro
    drag: (el, dx, dy, over) => { window.hit = over; fire(el, 'pointerdown', { button: 0, clientX: 10, clientY: 10 }); for (const [type, x, y] of [['pointermove', 10 + dx, 10 + dy], ['pointerup', 10 + dx, 10 + dy]]) window.dispatchEvent(Object.assign(new window.Event(type), { clientX: x, clientY: y })); },
    close: async () => { await vite.close(); window.close(); },
  };
}
