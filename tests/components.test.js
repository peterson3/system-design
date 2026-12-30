import test from 'node:test';
import assert from 'node:assert/strict';
import { COMP_DEFS, makeConfig } from '../src/components/index.js';
import { edge, node, run } from './helpers.js';

// ── Catálogo: todo parâmetro precisa mudar algum resultado ──
const alternatives = p => p.type === 'bool' ? [!p.def] : p.type === 'select' ? p.options.map(o => o.v).filter(v => v !== p.def)
  : [p.def * 4 + 3, p.def / 4, p.def + 1, 1].map(v => Math.min(p.max ?? Infinity, Math.max(p.min ?? 0, v))).filter(v => v !== p.def);
const setups = [{}, { retries: 2 }, { autoscale: true, maxInstances: 4, scaleDelay: 5 }, { replicas: 2 }, { shards: 4, hotKey: 60 }, { hotGB: 999, ramGB: 20 }, { stream: false }, { edition: 'enterprise', cores: 32 }, { partitions: 1000 }, { returned: 500, joins: 2 }, { op: 'write' }, { executions: 5 }, { lock: 'process' }, { slowPct: 5 }, { resource: 3 }, { onFail: 'retry' }, { duplicates: 5 }, { publishFail: 5 }];
const snapshot = (type, cfg) => { let seed = 7; const random = () => (seed = seed * 16807 % 2147483647) / 2147483647; return [50, makeConfig(type).capacity * 1.5, 30000, 3e6].map(rps => {
  const m = { nodes: [node(1, type, cfg), node(2, 'worker', { errorRate: 60, capacity: 3e6, threads: 1e5 }), node(3, 'worker', { capacity: 40 })], edges: [edge(0, 1), edge(1, 2), edge(1, 3, { ratio: 5 })] };
  return [2, 7, 25].map(t => { const r = run(m, { rps, random }, t); return [r.throughput, r.avg, r.p99, r.cost, r.availability, r.backlog, r.lost, r.dead, r.discarded, r.duplicated, m.nodes[0].metrics.load, m.nodes[0].metrics.rejected].map(x => +x.toPrecision(8)).concat(m.nodes[1].metrics.emit ?? '', m.nodes[0].metrics.emit ?? ''); });
}); };
for (const [type, def] of Object.entries(COMP_DEFS)) {
  test(`${type}: chaves de parâmetro únicas`, () => assert.equal(new Set(def.params.map(p => p.key)).size, def.params.length));
  const bases = new Map(setups.map(s => [s, JSON.stringify(snapshot(type, s))]));
  for (const p of def.params) test(`${type}.${p.key} altera a simulação`, () => {
    for (const [s, base] of bases) for (const v of alternatives(p)) {
      const res = snapshot(type, { ...s, [p.key]: v });
      assert(res.flat(3).filter(x => typeof x === 'number').every(x => Number.isFinite(x) && x >= 0), `valor inválido com ${p.key}=${v}`);
      if (JSON.stringify(res) !== base) return;
    }
    assert.fail('nenhum valor alternativo mudou o resultado');
  });
}
