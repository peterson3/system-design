// Origem dos números, foco, busca, cenários, documento e propostas.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { analysisToDesign, defaultSelection, parseAnalysis } from '../src/analysis/index.js';
import { parseDesign } from '../src/design.js';
import { EXAMPLES, openingDesign } from '../src/examples/index.js';
import { applyFixes, fixesFor } from '../src/lab/advise.js';
import { capacityReport } from '../src/lab/capacity.js';
import { assumptions, confidence, confidenceMarkdown, informValue, levelOf } from '../src/lab/confidence.js';
import { COMP_DEFS } from '../src/components/index.js';
import { PRINCIPLES, tipsOf } from '../src/components/tips.js';
import { allHints, edgeHint, hintsFor, hintsMarkdown } from '../src/lab/hints.js';
import { drawio, plantuml } from '../src/lab/diagram.js';
import { architectureDoc, c4, flowchart } from '../src/lab/document.js';
import { latencyOrigin, markOrigin, originOf } from '../src/lab/origin.js';
import { pathOf, searchNodes } from '../src/lab/path.js';
import { indexTarget, proposalFor, proposalMarkdown } from '../src/lab/proposal.js';
import { MAX_SCENARIOS, addScenario, compareScenarios, differences, scenariosFrom, versusMarkdown } from '../src/lab/versus.js';
import { DEFAULT_LOAD } from '../src/state.js';

const full = d => { const p = parseDesign(d); return { version: 1, ...p, load: { ...DEFAULT_LOAD, ...p.load } }; };
const raw = () => JSON.parse(fs.readFileSync(new URL('../src/analysis/sample.json', import.meta.url), 'utf8'));
const sample = (change = r => r) => { const a = parseAnalysis(change(raw())); return full(analysisToDesign(a, defaultSelection(a))); };
const simple = (cfg = {}) => full({ title: 'T', nodes: [{ id: 1, type: 'apiserver', name: 'API', config: cfg }, { id: 2, type: 'sqlserver', name: 'Banco' }], edges: [{ from: 0, to: 1 }, { from: 1, to: 2 }], load: { rps: 100 } });
const query = d => d.nodes.find(n => n.name.startsWith('CreateOrderUseCase: OrderItem'));

test('origem: volume real é medido, volume desconhecido é suposto', () => {
  assert.equal(originOf(query(sample()), 'rows'), 'medido');
  const blind = sample(r => { r.tables.forEach(t => { t.rows = null; }); return r; }), q = query(blind);
  assert.equal(originOf(q, 'rows'), 'suposto'); assert.equal(latencyOrigin(q), 'suposto');
  assert.equal(latencyOrigin(query(sample())), 'codigo'); // volume real não é tempo medido
});
test('origem: padrão é suposto, valor trocado é informado e sobrevive ao salvar', () => {
  const d = simple({ latency: 77 }), [api, db] = d.nodes;
  assert.equal(originOf(api, 'latency'), 'informado'); assert.equal(originOf(db, 'latency'), 'suposto');
  const after = structuredClone(d); after.nodes[1].config.latency = 9; after.edges[1].ratio = 50; markOrigin(d, after, 'medido');
  const back = full(JSON.parse(JSON.stringify(after))); assert.equal(originOf(back.nodes[1], 'latency'), 'medido'); assert.equal(back.edges[1].origin, 'medido');
  assert.deepEqual(full({ ...d, nodes: d.nodes.map(n => ({ ...n, origin: { latency: 'xx', nada: 'medido' } })) }).nodes[0].origin, {});
});
test('confiança: aponta a tabela suposta e melhora quando ela é informada', () => {
  const blind = sample(r => { r.tables.forEach(t => { t.rows = null; }); return r; }), r = confidence(blind);
  const total = Object.values(r.total).reduce((a, b) => a + b, 0); assert(Math.abs(total - 100) < 0.01); assert(r.total.suposto > 50); assert.equal(r.level, 'baixa');
  const rows = r.assumptions.filter(a => a.kind === 'rows'); assert(rows.length); assert.match(rows[0].sql, /^SELECT SUM\(row_count\).*dm_db_partition_stats/);
  assert(r.assumptions.reduce((s, a) => s + a.share, 0) <= 100.01); assert(r.range[0] <= r.p99 && r.p99 <= r.range[1]);
  const next = informValue(blind, rows[0].id, 5000, 'medido'); assert(!confidence(next).assumptions.some(a => a.id === rows[0].id));
  assert.throws(() => informValue(blind, rows[0].id, 'abc'), /válido/); assert.throws(() => informValue(next, rows[0].id, 1), /não existe/);
  assert.match(confidenceMarkdown('x', r), /O que medir primeiro/);
});
test('confiança: funciona em todos os exemplos, sem número inválido', () => {
  for (const e of EXAMPLES) { const md = confidenceMarkdown(e.title, confidence(full(openingDesign(e)), { limit: 12 })); assert(!/NaN|undefined|Infinity/.test(md), e.id); }
  assert.deepEqual([levelOf({ medido: 80, suposto: 10 }), levelOf({ medido: 0, suposto: 60 }), levelOf({ medido: 30, suposto: 30 })], ['alta', 'baixa', 'média']);
});
test('confiança: peso de caminho informado deixa de ser suposição', () => {
  const d = sample(), a = assumptions(d).find(x => x.kind === 'ratio'), next = informValue(d, a.id, 12);
  assert(next.edges.some(e => e.ratio === 12 && e.origin === 'informado')); assert(!assumptions(next).some(x => x.id === a.id));
});

test('foco: pega quem chama e quem é chamado, sem os irmãos', () => {
  const edges = [[0, 1], [1, 2], [1, 3], [2, 4], [3, 4], [4, 5]].map(([from, to], i) => ({ id: i + 1, from, to })), s = x => [...x].sort();
  const p = pathOf(edges, { kind: 'comp', id: 2 }); assert.deepEqual(s(p.nodes), [0, 1, 2, 4, 5]); assert.deepEqual(s(p.links), [1, 2, 4, 6]);
  assert.deepEqual(s(pathOf(edges, { kind: 'edge', id: 5 }).nodes), [0, 1, 3, 4, 5]); assert.equal(pathOf(edges, { kind: 'edge', id: 99 }), null);
});
test('busca: acha por nome sem acento, tabela, arquivo e problema', () => {
  const nodes = [{ name: 'Aprovação', type: 'a' }, { name: 'X', type: 'b', tables: ['TB_ORDER'] }, { name: 'Y', type: 'c', source: 'src/Pedidos.cs:3', findings: [{ rule: 'ef-n1', message: 'N+1' }] }], names = q => searchNodes(nodes, q).map(h => h.node.name);
  assert.deepEqual([names('aprovacao'), names('tb_order'), names('pedidos'), names('n+1'), names('zzz'), names(' ')], [['Aprovação'], ['X'], ['Y'], ['Y'], [], []]);
});

test('cenários: salva, substitui, limita e volta do arquivo sem aninhar', () => {
  const d = simple(); let list = addScenario([], 'Hoje', { ...d, scenarios: [{ name: 'x', design: d }] }); assert.equal(list[0].design.scenarios, undefined);
  list = addScenario(list, 'hoje', simple({ instances: 9 })); assert.equal(list.length, 1); assert.equal(list[0].design.nodes[0].config.instances, 9);
  for (let i = 1; i < MAX_SCENARIOS; i++) list = addScenario(list, `c${i}`, d); assert.throws(() => addScenario(list, 'demais', d), /limite/); assert.throws(() => addScenario([], ' ', d), /nome/);
  const back = full(JSON.parse(JSON.stringify({ ...d, scenarios: [...list.slice(0, 2), { name: 'ruim', design: { nodes: 3 } }], decisions: [{ title: ' A ', why: 'b' }, {}] })));
  assert.equal(back.scenarios.length, 2); assert.equal(back.scenarios[0].design.nodes.length, 2); assert.deepEqual(back.decisions, [{ title: 'A', why: 'b', date: '' }]);
});
test('cenários: compara na mesma carga e diz o que muda', () => {
  const a = simple({ instances: 1, capacity: 50, cpuMs: 0 }), b = structuredClone(a); b.nodes[0].config.instances = 8; b.load.rps = 1;
  assert.match(differences(a, b).join(), /API: .*1 → 8|API: .*8/);
  const r = compareScenarios([{ name: 'Hoje', design: a }, { name: 'Mais', design: b }]);
  assert(r.rows[1].max > r.rows[0].max); assert(r.rows[1].cost > r.rows[0].cost); assert.equal(r.asked, 100); assert.match(versusMarkdown('x', r), /\| Hoje \|/); assert.throws(() => compareScenarios([{ name: 'a', design: a }]), /dois/);
  const removed = structuredClone(a); removed.nodes.pop(); removed.edges.pop(); assert.deepEqual(differences(a, removed), ['− Banco']); assert.deepEqual(differences(a, a), []);
});
test('cenários: sugestões viram cenários e sobrevivem às correções e à capacidade', () => {
  const d = sample(), fix = fixesFor(d, query(d).id)[0], list = scenariosFrom(d, [fix]); assert.deepEqual(list.map(s => s.name), ['Hoje', fix.label]);
  const kept = { ...d, scenarios: list }, after = applyFixes(kept, [fix.id]); assert.equal(after.scenarios, list); assert.equal(originOf(after.nodes.find(n => n.id === query(d).id), 'access'), 'informado');
  assert.equal(capacityReport(kept, { fixes: fixesFor, levels: 1 }).design.scenarios, list);
});

test('documento: tem as seções, não leva SQL e escapa nomes', () => {
  const d = sample(), q = query(d); q.name = 'Nome "ruim" <b>|x'; q.detail = 'SELECT segredo FROM T';
  const md = architectureDoc({ ...d, decisions: [{ title: 'Outbox', why: 'não perder evento', date: '' }] }, { fixes: fixesFor });
  for (const h of ['Visão geral', 'Diagrama', 'Metas e capacidade', 'Entradas', 'Componentes', 'Premissas', 'Riscos', 'Decisões']) assert(md.includes(`## ${h}`), h);
  assert(!/segredo|undefined|NaN|<b>/.test(md)); assert.match(md, /### Outbox/); assert(!flowchart(d).includes('"ruim"')); assert.match(flowchart(d), /#34;ruim#34;/); assert(!/#\d+;/.test(c4(d))); assert.match(c4(d), /Nome 'ruim' ‹b›/);
});
test('documento: diagramas de todos os exemplos têm nós para todas as ligações', () => {
  for (const e of EXAMPLES) { const d = full(openingDesign(e)); for (const text of [flowchart(d), c4(d)]) { const ids = new Set([...text.matchAll(/\bn(\d+)(?=[[({]|, ")/g)].map(m => m[1])); for (const m of text.matchAll(/^ {2}(?:n(\d+) -.*?n(\d+)|Rel\(n(\d+), n(\d+))/gm)) for (const id of m.slice(1).filter(Boolean)) assert(ids.has(id), `${e.id}: n${id}`); } }
});

test('proposta: índice usa a tabela e a coluna do achado e traz volta', () => {
  const d = sample(), p = proposalFor(d, `index:${query(d).id}`), md = proposalMarkdown(p);
  assert.match(md, /CREATE INDEX \[IX_Items_ProductId\] ON \[dbo\]\.\[Items\] \(\[ProductId\]\);/); assert.match(md, /DropIndex\(name: "IX_Items_ProductId"/); assert.match(p.undo, /^DROP INDEX/); assert.match(md, /CreateOrder\.cs:27/); assert(p.effect.p99[1] <= p.effect.p99[0]);
});
test('proposta: sem coluna conhecida marca TODO, e filtro não sargável vem antes', () => {
  assert.equal(indexTarget({ findings: [] }), null);
  assert.equal(indexTarget({ findings: [{ rule: 'ef-no-index', fix: 'Crie um índice em T(A; DROP TABLE x).' }] }), null);
  const d = sample(), q = query(d); q.findings = [{ rule: 'ef-non-sargable', severity: 'alta', message: 'ToLower na coluna.', fix: 'Compare sem função.', file: 'a.cs', line: 1 }]; q.tables = [];
  const p = proposalFor(d, `index:${q.id}`); assert.match(p.code[0].text, /TODO_TABELA/); assert.match(p.first[0], /não será usado/); assert.throws(() => proposalFor(d, 'index:9999'), /não encontrada/);
});
test('proposta: PostgreSQL usa o dialeto certo', () => {
  const d = sample(); d.nodes.forEach(n => { if (n.type === 'sqlserver') { n.type = 'postgres'; } });
  const p = proposalFor(full(d), `index:${query(d).id}`); assert.match(p.code[0].text, /CREATE INDEX CONCURRENTLY "IX_Items_ProductId" ON "Items"/); assert.match(p.undo, /CONCURRENTLY/);
});
test('proposta: toda correção possível nos exemplos e no repositório tem proposta', () => {
  const kinds = new Set();
  for (const d of [sample(), ...EXAMPLES.map(e => full(openingDesign(e)))]) for (const n of d.nodes) for (const f of fixesFor(d, n.id)) { const k = f.id.split(':')[0]; if (kinds.has(k)) continue; kinds.add(k); const md = proposalMarkdown(proposalFor(d, f.id)); assert(!/undefined|NaN/.test(md), f.id); assert.match(md, /Como voltar atrás/); }
  assert(kinds.size >= 8, [...kinds].join());
});

test('dicas: todo componente tem as três, curtas', () => {
  for (const type of Object.keys(COMP_DEFS)) { const t = tipsOf(type); assert(t, type); for (const k of ['use', 'care', 'ask']) assert(t[k]?.length > 15 && t[k].length < 190, `${type}.${k}`); assert(t.ask.includes('?'), type); }
  assert(PRINCIPLES.length >= 5);
});
test('dicas: reagem ao desenho e somem quando o problema é resolvido', () => {
  const build = (q = {}, async = false) => full({ nodes: [{ id: 1, type: 'apiserver', name: 'API', config: { retries: 2 } }, { id: 2, type: 'rabbitmq', name: 'Fila', config: q }, { id: 3, type: 'worker', name: 'W' }, { id: 4, type: 'sqlserver', name: 'DB' }, { id: 5, type: 'payment', name: 'Pix' }], edges: [{ from: 0, to: 1 }, { from: 1, to: 2 }, { from: 2, to: 3 }, { from: 1, to: 4 }, { from: 1, to: 5, async }] });
  const rules = (d, id) => hintsFor(d, id).map(h => h.rule), bad = build(), good = build({ dlq: true, idempotent: true, outbox: true }, true);
  assert.deepEqual(['no-dlq', 'at-least-once'].map(r => rules(bad, 2).includes(r)), [true, true]); assert.deepEqual(['outbox', 'retry-storm', 'sync-external'].map(r => rules(bad, 1).includes(r)), [true, true, true]);
  assert.deepEqual(rules(good, 2), []); assert(!rules(good, 1).includes('outbox') && !rules(good, 1).includes('sync-external')); assert(rules(bad, 4).includes('single-db')); assert.deepEqual(hintsFor(bad, 99), []);
  assert.match(edgeHint(bad, bad.edges[2]), /ritmo/); assert.match(edgeHint(bad, bad.edges[4]), /parceiro/);
});
test('dicas: funcionam em todos os exemplos e no repositório', () => {
  const fired = new Set(); let max = 0;
  for (const d of [sample(), ...EXAMPLES.map(e => full(openingDesign(e)))]) { const list = allHints(d); list.forEach(h => fired.add(h.rule)); max = Math.max(max, list.length); assert(!/undefined|NaN|null/.test(hintsMarkdown(d.title, list)), d.title); }
  assert(fired.size >= 12, [...fired].join()); assert(max <= 24, `${max}`); for (const h of allHints(sample())) for (const n of h.nodes) if (h.rule !== 'long-chain') assert(hintsFor(sample(), n.id).some(x => x.text === h.text), `${n.name}: ${h.text}`); assert.deepEqual(allHints(full({ nodes: [], edges: [] })), []);
});

test('PlantUML e draw.io: tudo o que está à vista, com ligações válidas', () => {
  const total = d => [d.nodes.length + 1, d.edges.length];
  for (const e of EXAMPLES) for (const expand of [false, true]) {
    const d = full(openingDesign(e)), p = plantuml(d, { expand }), x = drawio(d, { expand }), before = JSON.stringify(d), ids = new Set([...x.matchAll(/<object id="(n\d+)"/g)].map(m => m[1])), links = [...x.matchAll(/source="(n\d+)" target="(n\d+)"/g)];
    const names = new Set([...p.matchAll(/ as (n\d+)/g)].map(m => m[1])), arrows = [...p.matchAll(/^(n\d+) (?:\.\.|--)> (n\d+)/gm)];
    assert.deepEqual(names, ids); for (const [, a, b] of [...links, ...arrows]) assert(ids.has(a) && ids.has(b), e.id); assert.equal(links.length, arrows.length); assert(!/undefined|NaN/.test(p + x), e.id);
    if (expand) assert.deepEqual([ids.size, links.length], total(d)); assert.equal(JSON.stringify(d), before);
  }
});
test('PlantUML e draw.io: nome estranho não quebra o arquivo nem muda o desenho', () => {
  const d = simple(); d.nodes[0].name = 'a"b\\n<b>**x** //y// & \u0001'; d.title = '@enduml "t"'; d.edges[1].async = true; const p = plantuml(d), x = drawio(d);
  assert.equal(p.match(/@enduml/g).length, 1); assert(!/\*\*|\/\/|<b>/.test(p)); assert.match(p, /a<U\+0022>b<U\+005C>n/); assert.match(p, /n1 \.\.> n2/);
  assert(!/\u0001/.test(x)); assert.match(x, /a&amp;quot;b\\n&amp;lt;b&amp;gt;/); assert.match(x, /dashed=1/);
});
