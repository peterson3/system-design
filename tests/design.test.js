import test from 'node:test';
import assert from 'node:assert/strict';
import { addComponent, connect, loadDesign, parseDesign, removeComponent, removeEdge, renameComponent, serialize, setAuto } from '../src/design.js';
import { COMP_DEFS } from '../src/components/index.js';
import { reset, step } from '../src/engine/index.js';
import { emit, on, setLoad, state } from '../src/state.js';
import { GIFEncoder } from '../src/export/gif-encoder.js';

const blank = () => loadDesign({ nodes: [], auto: true });
test('conexão automática segue a ordem da tela', () => {
  blank(); const b = addComponent('redis', 300, 0), a = addComponent('apiserver', 100, 0);
  assert.deepEqual(state.edges.map(e => [e.from, e.to]), [[0, a.id], [a.id, b.id]]);
  removeComponent(a.id); assert.deepEqual(state.edges.map(e => [e.from, e.to]), [[0, b.id]]);
});
test('conectar desliga o modo automático e recusa duplicata e ciclo', () => {
  blank(); const a = addComponent('apiserver', 0, 0), b = addComponent('redis', 300, 0);
  assert.match(connect(b.id, a.id), /ciclo/); assert.match(connect(a.id, b.id), /já estão/); assert.equal(connect(a.id, a.id), null); assert.equal(connect(a.id, 0), null);
  assert.equal(connect(0, b.id), null); assert(!state.auto); assert.equal(state.edges.length, 3);
  removeEdge(state.edges[0].id); assert.equal(state.edges.length, 2); setAuto(true); assert.equal(state.edges.length, 2);
});
test('salvar e abrir não perde nem muda nada', () => {
  blank(); addComponent('sqlserver', 10, 20); setLoad({ rps: 77 }); const d = serialize(); loadDesign(JSON.parse(JSON.stringify(d))); assert.deepEqual(serialize(), d);
});
test('arquivo adulterado é recusado ou saneado', () => {
  for (const bad of [null, {}, { nodes: [{ id: 1, type: '__proto__' }] }, { nodes: [{ id: 0, type: 'redis' }] }, { nodes: [{ id: 1, type: 'redis' }, { id: 1, type: 'redis' }] }, { nodes: [{ id: 1, type: 'redis' }, { id: 2, type: 'redis' }], edges: [{ from: 1, to: 2 }, { from: 2, to: 1 }] }]) assert.throws(() => parseDesign(bad));
  const d = parseDesign({ nodes: [{ id: 1, type: 'redis', x: 'a', config: { cacheHit: 900, zzz: 1 }, findings: [{ severity: 'x', link: 'javascript:1' }] }], edges: [{ from: 1, to: 99 }] });
  assert.equal(d.nodes[0].x, 0); assert.equal(d.nodes[0].config.cacheHit, 100); assert(!('zzz' in d.nodes[0].config)); assert.equal(d.nodes[0].findings[0].link, ''); assert.equal(d.edges.length, 0);
});
test('nome vazio volta ao padrão', () => { blank(); const c = addComponent('redis', 0, 0); renameComponent(c.id, '  '); assert.equal(c.name, COMP_DEFS.redis.label); });
test('carga ignora chaves e valores inválidos', () => { setLoad({ rps: 10 }); setLoad({ rps: 'x', zzz: 5 }); setLoad({ rps: '' }); assert.equal(state.load.rps, 10); assert(!('zzz' in state.load)); setLoad({ rps: -1 }); assert.equal(state.load.rps, 1); });
test('eventos chegam a todos os ouvintes', () => { let n = 0; on('teste', d => { n += d; }); on('teste', d => { n += d; }); emit('teste', 2); assert.equal(n, 4); });
test('reiniciar zera filas e histórico', () => {
  loadDesign({ nodes: [{ id: 1, type: 'queue' }, { id: 2, type: 'worker', config: { capacity: 1 } }], edges: [{ from: 0, to: 1 }, { from: 1, to: 2 }] });
  const m = { nodes: state.components, edges: state.edges }; for (let i = 0; i < 5; i++) step(m, { rps: 100 }); assert(m.edges[1].backlog > 0); reset(m); assert.equal(m.edges[1].backlog, 0);
});

// Decodificador mínimo, para conferir o GIF pixel a pixel.
function decodeGIF(b) {
  const w = b[6] | b[7] << 8, h = b[8] | b[9] << 8, frames = []; let i = 13 + 768;
  for (;;) {
    if (b[i] === 0x3b) return { w, h, frames };
    if (b[i] === 0x21) { i += 2; while (b[i]) i += b[i] + 1; i++; continue; }
    assert.equal(b[i], 0x2c); i += 10; const min = b[i++], data = []; while (b[i]) { data.push(...b.slice(i + 1, i + 1 + b[i])); i += b[i] + 1; } i++;
    const clear = 1 << min, out = []; let size = min + 1, table, prev = null, bits = 0, n = 0, p = 0;
    const start = () => { table = Array.from({ length: clear + 2 }, (_, k) => [k]); size = min + 1; prev = null; }; start();
    for (;;) {
      while (n < size) { bits |= data[p++] << n; n += 8; }
      const code = bits & ((1 << size) - 1); bits >>>= size; n -= size;
      if (code === clear) { start(); continue; } if (code === clear + 1) break;
      const seq = code < table.length ? table[code] : [...prev, prev[0]]; out.push(...seq);
      if (prev && table.length < 4096) table.push([...prev, seq[0]]); prev = seq;
      if (table.length === 1 << size && size < 12) size++;
    }
    frames.push(out);
  }
}
test('GIF decodificado é igual aos quadros originais', () => {
  const w = 60, h = 40, pal = Array.from({ length: 256 }, (_, i) => [i, i, i]), frames = [1, 7].map(k => Uint8Array.from({ length: w * h }, (_, i) => (i * k ^ i >> 3) & 255));
  const g = decodeGIF(GIFEncoder.encode(frames, [100, 100], w, h, pal)); assert.deepEqual([g.w, g.h, g.frames.length], [w, h, 2]); g.frames.forEach((f, i) => assert.deepEqual(f, [...frames[i]]));
});
