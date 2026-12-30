import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { analysisToDesign, defaultSelection, parseAnalysis } from '../src/analysis/index.js';
import { COMP_DEFS } from '../src/components/index.js';
import { parseDesign } from '../src/design.js';
import { near, run } from './helpers.js';

const raw = JSON.parse(fs.readFileSync(new URL('../src/analysis/sample.json', import.meta.url)));
const a = parseAnalysis(raw);
const only = label => { const d = analysisToDesign(a, new Map([[a.entries.find(e => e.label === label).id, 1]])); const m = parseDesign(d); m.edges.forEach((e, i) => { e.id = i; }); return m; };
const named = (m, name) => m.nodes.find(n => n.name.startsWith(name));

test('o analisador encontra todos os problemas plantados no exemplo', () => {
  const found = new Set(raw.nodes.flatMap(n => n.findings.map(f => f.rule)));
  for (const rule of ['ef-n1', 'ef-lazy-n1', 'ef-cartesian', 'ef-include-unused', 'ef-tracking', 'ef-non-sargable', 'ef-no-index', 'ef-unbounded', 'ef-client-eval', 'ef-save-loop', 'ef-parallel',
    'ef-page-order', 'ef-offset', 'sync-io', 'async-blocking', 'sql-select-star', 'sql-non-sargable', 'sql-like', 'sql-nolock', 'http-n1', 'http-in-transaction', 'http-sequential',
    'http-no-resilience', 'http-timeout', 'lock-io', 'lock-process', 'cache-no-ttl', 'cache-stampede', 'output-cache']) assert(found.has(rule), rule);
});
test('analisadores consolidados confirmam e completam os achados', () => {
  const tools = new Set(raw.nodes.flatMap(n => n.findings.map(f => f.tool)).filter(Boolean));
  for (const t of ['LinqContraband LC006', 'LinqContraband LC007', 'LinqContraband LC010', 'VS Threading Analyzers VSTHRD002', 'Dapper.Advisor DAP219']) assert(tools.has(t), t);
});
test('segredos da configuração não vão para o relatório', () => assert(!/VAZAR|example\.internal/i.test(JSON.stringify(raw))));
test('toda configuração gerada existe no catálogo', () => raw.nodes.forEach(n => Object.keys(n.config).forEach(k => assert(COMP_DEFS[n.type].params.some(p => p.key === k), `${n.type}.${k}`))));
test('config de produção vira timeout, pool e pods', () => {
  const m = only('POST /orders');
  assert.equal(named(m, 'FraudClient').config.timeout, 5000); assert.equal(m.nodes.find(n => n.type === 'sqlserver').config.pool, 50);
  const pod = m.nodes.find(n => n.type === 'k8s').config; assert.deepEqual([pod.instances, pod.maxInstances, pod.scaleTarget, pod.cpuLimit], [4, 12, 70, 1000]);
});
test('todas as entradas viram um design válido, sozinhas e juntas', () => {
  for (const e of a.entries) assert(run(only(e.label), { rps: 5 }, 5).avg >= 0);
  const all = parseDesign(analysisToDesign(a, new Map(a.entries.map(e => [e.id, 1]))));
  assert.equal(new Set(all.nodes.map(n => `${n.x},${n.y}`)).size, all.nodes.length);
  assert(defaultSelection(a).size === 3);
});
test('cache protege o banco: só o miss chega à query', () => {
  const m = only('GET /orders/{id:int}'); run(m, { rps: 100 }); near(named(m, 'OrderRepository.GetFull').metrics.rps, 20);
});
test('lock global limita a vazão do POST', () => {
  const m = only('POST /orders'), uc = named(m, 'CreateOrderUseCase');
  named(m, 'CreateOrderUseCase: OrderItem').config.access = 'seek'; // tira a varredura do caminho para isolar o lock
  Object.assign(named(m, 'OrderRepository.AllAsync').config, { access: 'seek', returned: 1 }); // e o consumidor que lê a tabela inteira
  assert.equal(uc.config.lockPods, 4);
  const locked = run(m, { rps: 200 }).errorRate; uc.config.lock = 'none'; const free = run(m, { rps: 200 }).errorRate;
  assert(locked > 50 && free < 10, `${locked} → ${free}`);
});
test('índice reduz a latência da query com scan', () => {
  const m = only('GET /api/customers/by-email'), q = m.nodes.find(n => n.type === 'dbquery'), before = run(m, { rps: 1 }).avg;
  q.config.access = 'seek'; assert(run(m, { rps: 1 }).avg < before / 5);
});
test('arquivos inválidos são recusados', () => { assert.throws(() => parseAnalysis({ kind: 'dotnet-analysis' })); assert.throws(() => parseAnalysis({ ...raw, entries: [] })); });
