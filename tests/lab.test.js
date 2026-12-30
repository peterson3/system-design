import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { analysisToDesign, defaultSelection, parseAnalysis, systemToDesign } from '../src/analysis/index.js';
import { parseDesign } from '../src/design.js';
import { calibrate, check } from '../src/lab/calibrate.js';
import { compareAnalyses, diffMarkdown, failsOn, markChanges } from '../src/lab/diff.js';
import { groupRoots, hiddenBy, visibleEdges } from '../src/lab/groups.js';
import { matchNode, matchRoute, parseMeasurements } from '../src/lab/measurements.js';
import { applyStatement, candidates, isPlan, isQueryStore, matchQuery, parsePlan, parseQueryStore } from '../src/lab/plans.js';
import { run } from '../src/lab/run.js';
import { applyScenario, failureMarkdown, failureReport, scenarios } from '../src/lab/scenarios.js';
import { number, parseCSV, parseXML } from '../src/lab/text.js';

const sample = () => JSON.parse(fs.readFileSync(new URL('../src/analysis/sample.json', import.meta.url), 'utf8'));
const design = (nodes, edges, load = {}) => parseDesign({ nodes: nodes.map(([id, type, name, config]) => ({ id, type, name, config })), edges: edges.map(([from, to, ratio = 100, async = false, why = '']) => ({ from, to, ratio, async, why })), load: { rps: 100, p99: 500, maxErr: 1, burst: 3, ...load } });
const api = () => design([[1, 'endpoint', 'GET /orders/{id}'], [2, 'endpoint', 'POST /orders'], [3, 'dbquery', 'Q1'], [4, 'sqlserver', 'Banco']], [[0, 1, 80], [0, 2, 20], [1, 3], [2, 3], [3, 4]]);

test('CSV: separador, aspas, BOM e números nos dois formatos', () => {
  const c = parseCSV('\uFEFFname;avg\r\n"a;""b""";1,5\r\n\r\n'); assert.deepEqual(c, { names: ['name', 'avg'], rows: [['a;"b"', '1,5']] });
  assert.deepEqual(['1.234,5', '1,234.5', '12%', '300 ms', '', 'x'].map(number), [1234.5, 1234.5, 12, 300, null, null]);
});
test('XML: atributos com > e entidades; incompleto é erro', () => {
  const x = parseXML('<?xml version="1.0"?><a:r t="x &gt; y > z"><b/><!-- <c> --></a:r>').children[0]; assert.equal(x.name, 'r'); assert.equal(x.attrs.t, 'x > y > z'); assert.equal(x.children.length, 1);
  assert.throws(() => parseXML('<a><b></b>'), /incompleto/);
});
test('medições: k6 resumo, k6 pontos, JMeter e CSV', () => {
  const s = parseMeasurements(JSON.stringify({ metrics: { http_req_duration: { values: { avg: 20, 'p(99)': 90 } }, http_reqs: { values: { rate: 50 } }, 'http_req_duration{name:GET /a}': { values: { avg: 5 } }, 'http_req_duration{status:200}': { values: { avg: 1 } } } }));
  assert.deepEqual([s.global.avg, s.global.p99, s.global.rps, s.items.length, s.items[0].name, s.items[0].p99], [20, 90, 50, 1, 'GET /a', null]);
  const point = (metric, value, s) => JSON.stringify({ type: 'Point', metric, data: { time: `2026-01-01T00:00:0${s}Z`, value, tags: { method: 'GET', name: '/a' } } });
  const p = parseMeasurements([JSON.stringify({ type: 'Metric' }), point('http_req_duration', 10, 0), point('http_req_duration', 30, 2), point('http_req_failed', 1, 2), '{"type":"Poi'].join('\n'));
  assert.deepEqual(p.items[0], { name: 'GET /a', avg: 20, p99: 30, rps: 1, errorPct: 50 });
  const j = parseMeasurements('Label,# Samples,Average,99% Line,Error %,Throughput\nGET /a,10,12,40,1.5%,7\nTOTAL,10,12,40,1.5%,7'); assert.equal(j.source, 'JMeter'); assert.equal(j.global.rps, 7); assert.equal(j.items[0].errorPct, 1.5);
  assert.equal(parseMeasurements('name;avg_ms\nx;3').items[0].avg, 3);
  for (const bad of ['a,b\n1,2', '{"x":1}', '{"metrics":{}}']) assert.throws(() => parseMeasurements(bad));
});
test('rotas: parâmetro casa, verbo e tamanho diferentes não; ambíguo fica sem dono', () => {
  assert(matchRoute('GET http://x/orders/7?a=1', 'GET /orders/{id}')); assert(!matchRoute('POST /orders/7', 'GET /orders/{id}')); assert(!matchRoute('GET /orders', 'GET /orders/{id}'));
  const nodes = [{ id: 1, name: 'GET /o/{id}' }, { id: 2, name: 'GET /o/top' }]; assert.equal(matchNode(nodes, 'GET /o/top').id, 2); assert.equal(matchNode(nodes, 'GET /o/9').id, 1);
  assert.equal(matchNode([{ id: 1, name: 'X' }, { id: 2, name: 'x' }], 'X'), null);
});
test('calibração aproxima a simulação das medições', () => {
  const d = api(), m = parseMeasurements('name,avg,p99,rps,error %\nGET /orders/7,40,200,150,0.5\nPOST /orders,120,600,50,2\nQ1,30,150,,\nGET /nada,1,1,1,0');
  const c = calibrate(d, m); assert.deepEqual(c.unmatched, ['GET /nada']); assert.equal(c.load.rps, 201 - 1); assert(c.gapBefore > 30, `antes ${c.gapBefore}`); assert(c.gapAfter < 5, `depois ${c.gapAfter}`);
  for (const r of c.rows) { assert(Math.abs(r.simulated.avg / r.measured.avg - 1) < 0.1, r.name); assert(Math.abs(r.simulated.p99 / r.measured.p99 - 1) < 0.25, `${r.name} p99 ${r.simulated.p99}`); }
  assert.equal(d.nodes[0].config.calib, 1, 'não altera o original'); assert.equal(c.edges.find(e => e.to === 1).ratio, 75);
  assert(check({ ...d, nodes: c.nodes, edges: c.edges, load: c.load }, m).gapPct < 5);
});
test('calibração só com o total e com ligação manual', () => {
  const total = parseMeasurements(JSON.stringify({ metrics: { http_req_duration: { avg: 80, 'p(99)': 300 }, http_reqs: { rate: 40 } } })), c = calibrate(api(), total); assert.equal(c.load.rps, 40); assert(c.gapAfter < 5);
  const m = parseMeasurements('name,avg\nservico-x,25'); assert.throws(() => calibrate(api(), m), /servico-x/); assert(calibrate(api(), m, { links: { 'servico-x': 3 } }).gapAfter < 5);
});

const PLAN = `<ShowPlanXML xmlns="http://schemas.microsoft.com/sqlserver/2004/07/showplan"><BatchSequence><Batch><Statements><StmtSimple StatementText="SELECT * FROM dbo.Orders o JOIN Customers c ON c.Id=o.CustomerId WHERE o.Total &gt; @p" StatementEstRows="50"><QueryPlan>
<MissingIndexes><MissingIndexGroup Impact="87.4"><MissingIndex Schema="[dbo]" Table="[Orders]"><ColumnGroup Usage="EQUALITY"><Column Name="[Total]"/></ColumnGroup><ColumnGroup Usage="INCLUDE"><Column Name="[Date]"/></ColumnGroup></MissingIndex></MissingIndexGroup></MissingIndexes><Warnings><PlanAffectingConvert ConvertIssue="Seek Plan"/></Warnings><QueryTimeStats CpuTime="300" ElapsedTime="420"/>
<RelOp PhysicalOp="Nested Loops" LogicalOp="Inner Join" EstimateRows="50"><RunTimeInformation><RunTimeCountersPerThread Thread="0" ActualRows="40000" ActualExecutions="1"/></RunTimeInformation><NestedLoops>
<RelOp PhysicalOp="Clustered Index Scan" LogicalOp="Clustered Index Scan" EstimateRows="50" TableCardinality="2000000"><RunTimeInformation><RunTimeCountersPerThread Thread="0" ActualRows="40000" ActualRowsRead="2000000" ActualLogicalReads="9000" ActualExecutions="1"/></RunTimeInformation><IndexScan><Object Table="[Orders]"/></IndexScan></RelOp>
<RelOp PhysicalOp="Clustered Index Seek" LogicalOp="Clustered Index Seek" EstimateRows="1" TableCardinality="5000"><IndexScan><Object Table="[Customers]"/></IndexScan></RelOp></NestedLoops></RelOp></QueryPlan></StmtSimple></Statements></Batch></BatchSequence></ShowPlanXML>`;
test('plano de execução: tempo, acesso, índice sugerido e conversão', () => {
  assert(isPlan(PLAN)); const [s] = parsePlan(PLAN);
  assert.deepEqual([s.op, s.tables, s.dbMs, s.reads, s.config], ['read', ['Orders', 'Customers'], 420, 9000, { access: 'scan', rows: 2000000, returned: 40000, joins: 1 }]);
  assert.deepEqual(s.issues.map(i => i.rule).sort(), ['plan-convert', 'plan-estimate', 'plan-missing-index', 'plan-scan']); assert.match(s.issues.find(i => i.rule === 'plan-missing-index').fix, /Orders \(Total\) INCLUDE \(Date\)/);
  const d = design([[1, 'dbquery', 'Q'], [2, 'sqlserver', 'B']], [[0, 1], [1, 2]], { rps: 1 }), node = d.nodes[0], before = run(d, d.load).avg; applyStatement(node, s); applyStatement(node, s);
  assert.equal(node.findings.length, 4); assert(run(d, d.load).avg > 400 && before < 400); assert.throws(() => parsePlan('<ShowPlanXML></ShowPlanXML>'), /nenhuma query/);
});
test('Query Store: CSV em ms ou µs e ligação com a query certa', () => {
  const csv = 'query_sql_text,avg_duration,avg_rows,executions\n"(@p int)SELECT a, b FROM Orders WHERE Id = @p",2500,1,900\n"UPDATE Orders SET x=1",1000,0,5'; assert(isQueryStore(csv)); const [a, b] = parseQueryStore(csv);
  assert.deepEqual([a.dbMs, a.runs, a.tables, a.op, b.op], [2.5, 900, ['Orders'], 'read', 'write']); assert(a.sql.startsWith('SELECT'));
  const nodes = [{ id: 1, type: 'dbquery', name: 'x', detail: 'SELECT a, b FROM Orders WHERE Id = @id', config: { op: 'read' } }, { id: 2, type: 'dbquery', name: 'y', tables: ['Orders'], config: { op: 'write' } }, { id: 3, type: 'dbquery', name: 'z', tables: ['Orders'], config: { op: 'write' } }];
  assert.equal(matchQuery(nodes, a), 1); assert.equal(matchQuery(nodes, b), null, 'empate não é decidido sozinho'); assert.equal(candidates(nodes, b).length, 2);
});
test('falhas: banco fora derruba, réplica sobrando resiste', () => {
  const d = design([[1, 'apiserver', 'API', { instances: 6 }], [2, 'redis', 'Cache'], [3, 'postgres', 'Banco'], [4, 'queue', 'Fila'], [5, 'worker', 'Worker']], [[0, 1], [1, 2], [2, 3], [1, 4, 10], [4, 5, 100, true]]);
  const r = failureReport(d), of = id => r.rows.find(x => x.id === id); assert.equal(of('pod:1').verdict, 'resiste'); assert.notEqual(of('down:3').verdict, 'resiste'); assert.equal(of('consumer:5').verdict, 'degrada'); assert(of('consumer:5').backlog > 0); assert(of('slow:3').p99 > r.base.p99);
  assert.equal(d.nodes[2].config.health, 'ok'); assert.match(failureMarkdown('X', r), /\| Banco fora do ar \|/);
  const a = applyScenario(d, 'burst'); assert.equal(a.load.rps, 300); assert.throws(() => applyScenario(d, 'zzz')); assert.equal(scenarios(d, { limit: 2 }).length, 2);
});
test('falhas: sistema já saturado é testado com uma carga que ele aguenta', () => {
  const r = failureReport(design([[1, 'apiserver', 'API'], [2, 'postgres', 'Banco', { capacity: 10, readCapacity: 10 }]], [[0, 1], [1, 2]], { rps: 5000 }));
  assert.match(r.warning, /já está sobrecarregado/); assert(r.rps < 5000); assert.equal(r.rows.find(x => x.id === 'down:2').verdict, 'cai');
});
test('grupos: esconde só o que é exclusivo e junta conexões repetidas', () => {
  const nodes = [1, 2, 3, 4, 5].map(id => ({ id, type: id < 3 ? 'usecase' : 'x' })), edges = [[0, 1], [0, 2], [1, 3], [3, 4], [1, 5], [2, 5], [3, 5]].map(([from, to], id) => ({ id, from, to }));
  const h = hiddenBy(nodes, edges, [1]); assert.deepEqual([...h], [[3, 1], [4, 1]]); const v = visibleEdges(edges, h); assert.equal(v.find(e => e.from === 1 && e.to === 5).merged.length, 2); assert.equal(v.length, 4);
  assert.deepEqual(groupRoots(nodes, edges), [1]); assert.deepEqual([...hiddenBy(nodes, edges, [3, 1])], [[4, 1], [3, 1]]);
});
test('comparação: aponta query nova e achado novo, ignora mudança de linha', () => {
  const a = sample(), same = sample(); same.nodes.forEach(n => { if (n.source) n.source = n.source.replace(/\d+$/, l => +l + 9); n.findings?.forEach(f => { f.line += 9; }); });
  const d0 = compareAnalyses(a, same); assert.deepEqual([d0.nodes.added.length, d0.nodes.removed.length, d0.nodes.changed.length, d0.findings.added.length, d0.findings.fixed.length, d0.impact.length], [0, 0, 0, 0, 0, 0]); assert.match(diffMarkdown(d0), /Nenhuma mudança/);
  const b = sample(), q = b.nodes.find(n => n.name === 'CustomersController.Get: Customer'); Object.assign(q.config, { access: 'scan', rows: 5e7 }); q.findings = [...(q.findings || []), { rule: 'novo', severity: 'alta', message: 'm', fix: 'f', file: 'a.cs', line: 3 }];
  const d = compareAnalyses(a, b); assert.equal(d.findings.added.length, 1); assert.equal(failsOn(d, 'alta').length, 1); assert.equal(d.nodes.changed[0].name, q.name); assert(d.impact.length >= 1 && d.impact[0].afterMs > d.impact[0].beforeMs); assert.match(diffMarkdown(d), /Problemas novos \(1\)/);
  const pb = parseAnalysis(b), marked = markChanges(analysisToDesign(pb, new Map(pb.entries.map(e => [e.id, 1]))), d); assert.equal(marked.nodes.filter(n => n.change === 'mudou').length, 1); assert.equal(parseDesign(marked).nodes.filter(n => n.change === 'mudou').length, 1);
});
test('vários repositórios: liga a chamada HTTP ao endpoint do outro e mantém os dois separados', () => {
  const orders = sample(), pricing = { ...sample(), repo: 'Pricing', entries: [{ id: 'e', kind: 'http', label: 'GET /quotes/{code}', node: 'ep' }], nodes: [{ id: 'ep', type: 'endpoint', name: 'GET /quotes/{code}' }, { id: 'q', type: 'dbquery', name: 'Quotes' }], edges: [{ from: 'ep', to: 'q', ratio: 100 }] };
  const parts = [orders, pricing].map(parseAnalysis).map(analysis => ({ analysis, selection: defaultSelection(analysis) })), d = parseDesign(systemToDesign(parts)); assert.equal(d.repos.length, 2); assert.match(d.notes[0], /Pricing: GET \/quotes/);
  const ep = d.nodes.find(n => n.repo === 'Pricing' && n.type === 'endpoint'), callers = d.edges.filter(e => e.to === ep.id).map(e => d.nodes.find(n => n.id === e.from)); assert(callers.some(n => n?.type === 'httpcall' && n.repo === 'Orders')); assert.equal(d.nodes.filter(n => n.type === 'k8s').length, 2);
  const base = run(d, d.load); d.nodes.find(n => n.repo === 'Pricing' && n.type === 'dbquery').config.dbMs = 800; const slow = run(d, d.load), caller = callers.find(n => n?.repo === 'Orders'); assert(slow.byId.get(caller.id).total > base.byId.get(caller.id).total + 300, 'lentidão se propaga');
  assert.throws(() => systemToDesign([parts[0], parts[0]]), /mesmo nome/);
});
