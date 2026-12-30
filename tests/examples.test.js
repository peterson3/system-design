import test from 'node:test';
import assert from 'node:assert/strict';
import { COMP_DEFS, makeConfig } from '../src/components/index.js';
import { EXAMPLES, EXAMPLE_CATS, buildExample, openingDesign } from '../src/examples/index.js';
import { hiddenBy } from '../src/lab/groups.js';
import { run } from './helpers.js';

for (const ex of EXAMPLES) test(`exemplo ${ex.id}`, () => {
  assert(EXAMPLE_CATS.includes(ex.cat)); assert(ex.notes.length && ex.tries.length);
  const keys = new Set(['in', ...ex.nodes.map(n => n[0])]); assert.equal(keys.size, ex.nodes.length + 1, 'chave repetida');
  assert.equal(new Set(ex.nodes.map(n => n[2] + ',' + n[3])).size, ex.nodes.length, 'nós sobrepostos');
  ex.nodes.forEach(([k, type, , , , cfg]) => {
    assert(COMP_DEFS[type], `tipo ${type}`);
    Object.keys(cfg || {}).forEach(key => assert(COMP_DEFS[type].params.some(p => p.key === key), `${k}: parâmetro ${key} não existe`));
    const made = makeConfig(type, cfg); Object.entries(cfg || {}).forEach(([key, v]) => assert.equal(made[key], v, `${k}.${key}`));
  });
  ex.edges.forEach(([a, b]) => assert(keys.has(a) && keys.has(b), `aresta ${a}→${b}`));
  const col = k => k === 'in' ? 0 : ex.nodes.find(n => n[0] === k)[2];
  ex.edges.forEach(([a, b]) => assert(col(a) < col(b), `aresta para trás ${a}→${b}`));
  const m = buildExample(ex);
  const r = run(m, ex.load, 120);
  const hot = m.nodes.filter(n => n.metrics.load > 85).map(n => `${n.name} ${n.metrics.load.toFixed(0)}%`);
  m.nodes.forEach(n => assert(n.metrics.rps > 0, `${n.name} sem tráfego`));
  assert(!hot.length, `saturado: ${hot}`); assert(r.errorRate < 1.5, `erro ${r.errorRate}`); assert(r.p99 <= ex.load.p99, `p99 ${r.p99}`); assert(r.backlog < 1, `fila ${r.backlog}`);
});

// Mesma curva desenhada em ui/canvas.js, com cartões de 150×101.
test('conexões não passam por trás de outros cartões', () => {
  const problems = [];
  for (const ex of EXAMPLES) {
    const d = buildExample(ex), pos = new Map([[0, { ...d.entry, name: 'Internet', w: 118, h: 66 }], ...d.nodes.map(n => [n.id, { ...n, w: 150, h: 101 }])]);
    for (const e of d.edges) {
      const a = pos.get(e.from), b = pos.get(e.to), x1 = a.x + a.w, y1 = a.y + a.h / 2, x2 = b.x, y2 = b.y + b.h / 2, c = Math.max(40, Math.abs(x2 - x1) / 2);
      const hit = new Set();
      for (let t = 0; t <= 1; t += 0.02) {
        const u = 1 - t, x = u ** 3 * x1 + 3 * u * u * t * (x1 + c) + 3 * u * t * t * (x2 - c) + t ** 3 * x2, y = (u ** 3 + 3 * u * u * t) * y1 + (3 * u * t * t + t ** 3) * y2;
        for (const [id, n] of pos) if (id !== e.from && id !== e.to && x > n.x && x < n.x + n.w && y > n.y && y < n.y + n.h) hit.add(n.name);
      }
      if (hit.size) problems.push(`${ex.id}: ${a.name} → ${b.name} cruza ${[...hit].join(', ')}`);
    }
  }
  assert.equal(problems.join('\n'), '');
});

const byId = id => EXAMPLES.find(e => e.id === id), visible = d => { const h = hiddenBy(d.nodes, d.edges, d.collapsed); return d.nodes.filter(n => !h.has(n.id)).map(n => n.name); };
test('serviços abrem recolhidos, cada um no próprio cartão', () => {
  assert.deepEqual(visible(openingDesign(byId('services-http'))), ['API Gateway', 'Pedidos API', 'Estoque API']);
  assert.deepEqual(visible(openingDesign(byId('services-rabbitmq'))), ['API Gateway', 'Pedidos API', 'RabbitMQ', 'Consumer do Estoque', 'Consumer de Avisos']);
});
test('queda do Estoque: derruba a chamada direta, mas só acumula fila no RabbitMQ', () => {
  const down = (id, name) => { const d = buildExample(byId(id)); d.nodes.find(n => n.name === name).config.health = 'down'; return run(d, byId(id).load, 60); };
  assert(down('services-http', 'Estoque API').errorRate > 90);
  const mq = down('services-rabbitmq', 'Consumer do Estoque'); assert(mq.errorRate < 1.5, `erro ${mq.errorRate}`); assert(mq.backlog > 1000, `fila ${mq.backlog}`);
});
