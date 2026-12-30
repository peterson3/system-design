import test from 'node:test';
import assert from 'node:assert/strict';
import { EXAMPLES, buildExample } from '../src/examples/index.js';
import { CATEGORIES } from '../src/components/categories.js';
import { VIEWS, arrowHead, blockFaces, center, edgePoints, project, shapeOf, unproject } from '../src/ui/projection.js';
import { near } from './helpers.js';

for (const view of Object.keys(VIEWS)) {
  test(`${view}: projetar e desprojetar devolve o mesmo ponto`, () => { for (const p of [[0, 0], [120, -40], [-7, 900]]) { const [x, y] = unproject(view, ...project(view, ...p)); near(x, p[0]); near(y, p[1]); } });
  test(`${view}: a seta termina no fim da conexão`, () => {
    const a = view === 'flat' ? { x: 0, y: 0, w: 150, h: 98 } : { id: 1, type: 'a', x: 0, y: 0 }, b = view === 'flat' ? { x: 300, y: 50, w: 150, h: 98 } : { id: 2, type: 'b', x: 300, y: 50 };
    const p = edgePoints(view, a, b); assert(p.length === 8 && p.every(Number.isFinite)); assert.deepEqual(arrowHead(view, p)[0], p.slice(6));
  });
}
for (const view of ['top', 'iso']) {
  test(`${view}: todas as categorias têm bloco, com réplicas empilhadas`, () => CATEGORIES.forEach(c => {
    const one = blockFaces(view, shapeOf(c.id), 1), many = blockFaces(view, shapeOf(c.id), 9);
    assert(!JSON.stringify(many).includes('NaN')); assert.equal((many.length - 1) / (one.length - 1), 3);
  }));
  test(`${view}: rótulo de um bloco não cobre outro nos exemplos`, () => {
    const { svg } = VIEWS[view];
    for (const ex of EXAMPLES) { const d = buildExample(ex), c = d.nodes.map(n => ({ n, p: center(view, n) }));
      for (const a of c) for (const b of c) if (a !== b) {
        const [dx, dy] = [Math.abs(a.p[0] - b.p[0]), b.p[1] - a.p[1]]; // b à frente de a
        const top = svg.floor - 6, label = svg.h - svg.floor + 24;
        if (dy >= 0 && dx < 95) assert(dy > top + label - 45, `${ex.id}: ${a.n.name} × ${b.n.name} (${dx.toFixed()}, ${dy.toFixed()})`);
      } }
  });
}
