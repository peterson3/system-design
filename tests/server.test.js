// Servidor MCP de ponta a ponta por stdio, com um dotnet de mentira no lugar do analisador.
import { BOOK, makePdf } from './pdf.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const skip = process.platform === 'win32';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sysdesign-server-')), at = (...p) => path.join(tmp, ...p), project = new URL('..', import.meta.url).pathname;
const put = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const sample = JSON.parse(fs.readFileSync(new URL('../src/analysis/sample.json', import.meta.url))), FILE = 'src/A.cs';
// achado com arquivo real, para conferir trecho, senha e validade da decisão
const code = extra => ['class A {', '  string cs = "Server=x;Password=abc123;";', ...extra, '  void M() { Task.Run(x).Wait(); }', '}'].join('\n');
const withFinding = (repo, line, more = []) => { const s = structuredClone(sample); s.repo = repo; for (const n of s.nodes) n.findings = []; s.nodes.find(n => n.type === 'usecase').findings = [{ rule: 'sync', severity: 'alta', message: 'Bloqueia', fix: 'await', file: FILE, line }, ...more]; return JSON.stringify(s); };
put(at('an/dotnet-analyzer.csproj'), ''); put(at('an/src/a.cs'), '');
// o "analisador" devolve o .fake.json que estiver no repositório
put(at('dotnet'), '#!/bin/sh\n[ "$1" = build ] && exit 0\nrepo="$2"; case "$*" in *--list*) exit 0;; esac\nwhile [ "$1" != --out ]; do shift; done; cp "$repo/.fake.json" "$2"\n'); fs.chmodSync(at('dotnet'), 0o755);
const env = { ...process.env, SYSDESIGN_HOME: at('home'), SYSDESIGN_DOTNET: at('dotnet'), SYSDESIGN_ANALYZER: at('an'), SYSDESIGN_NO_BROWSER: '1', SYSDESIGN_PAGE: path.join(project, 'index.html'), GIT_CONFIG_GLOBAL: '/dev/null', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
const repo = at('repos/Orders'), git = (...a) => execFileSync('git', ['-C', repo, ...a], { env, stdio: 'pipe' }).toString();
put(path.join(repo, FILE), code([])); put(path.join(repo, '.fake.json'), withFinding('Orders', 3));

let client;
const call = async (name, args = {}) => { const r = await client.callTool({ name, arguments: args }), text = r.content[0].text; if (r.isError) throw new Error(text); return JSON.parse(text); };
test.before(async () => {
  if (skip) return;
  git('init', '-q', '-b', 'main'); git('add', '.'); git('commit', '-qm', 'a');
  client = new Client({ name: 't', version: '1' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(project, 'src/mcp/server.js')], env }));
});
test.after(async () => { await client?.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test('revisão: mostra o trecho sem a senha, guarda a decisão e expira quando o código muda', { skip }, async () => {
  await call('analyze_repo', { path: repo }); await call('draw_repo', { entries: sample.entries.map(e => ({ entry: e.id })) });
  const q = await call('review_queue'); assert.equal(q.pending, 1); assert.match(q.findings[0].code, /3> .*Wait/); assert.doesNotMatch(q.findings[0].code, /abc123/);
  const decision = { rule: 'sync', file: FILE, line: 3, verdict: 'falso', reason: 'Só roda na inicialização.' };
  assert.equal((await call('review_finding', { reviews: [decision] })).saved, 1); assert.equal((await call('get_findings')).total, 0); assert.equal((await call('get_findings', { all: true })).findings[0].review.by, 'ia');
  await assert.rejects(call('review_finding', { reviews: [{ ...decision, line: 99 }] }), /não encontrado/);
  // mudou só de linha: a decisão continua
  put(path.join(repo, FILE), '\n'.repeat(6) + code([])); put(path.join(repo, '.fake.json'), withFinding('Orders', 9));
  const moved = (await call('analyze_repo', { path: repo })) && await call('review_queue', { all: true }); assert.equal(moved.pending, 0);
  put(path.join(repo, FILE), code([])); put(path.join(repo, '.fake.json'), withFinding('Orders', 3)); await call('analyze_repo', { path: repo }); assert.equal((await call('review_queue', { all: true })).pending, 0);
  put(path.join(repo, FILE), code(['  // mudou'])); put(path.join(repo, '.fake.json'), withFinding('Orders', 4)); await call('analyze_repo', { path: repo }); assert.equal((await call('review_queue', { all: true })).pending, 1);
  git('checkout', '-q', '.');
});
test('decisão da pessoa na página é guardada e o agente não a troca', { skip }, async () => {
  fs.rmSync(at('home/reviews'), { recursive: true, force: true }); await call('analyze_repo', { path: repo }); await call('draw_repo', { entries: sample.entries.map(e => ({ entry: e.id })) });
  const { url } = await call('open_canvas', { browser: false }), [origin, token] = url.split('/#live='), headers = { 'x-sysdesign': token };
  const now = await (await fetch(`${origin}/api/design?since=0`, { headers })).json(); for (const n of now.design.nodes) for (const f of n.findings || []) f.review = { verdict: 'aceito', reason: 'ok', by: 'pessoa' };
  assert.equal((await fetch(`${origin}/api/design`, { method: 'PUT', headers, body: JSON.stringify({ base: now.version, by: 'x', design: now.design }) })).status, 200);
  const r = await call('review_finding', { reviews: [{ rule: 'sync', file: FILE, line: 3, verdict: 'confirmado', reason: 'Bloqueia a thread do request.' }] }); assert.equal(r.saved, 0); assert.match(r.refused[0], /aceito/);
  await call('analyze_repo', { path: repo }); assert.equal((await call('review_queue', { all: true })).pending, 0);
});
test('compara com a base sem mexer no repositório, e o PR falha com problema grave novo', { skip }, async () => {
  git('checkout', '-qb', 'feature'); put(path.join(repo, '.fake.json'), withFinding('Orders', 3, [{ rule: 'n1', severity: 'alta', message: 'N+1', fix: 'Include', file: FILE, line: 1 }])); put(path.join(repo, 'novo.txt'), 'x');
  const before = git('status', '--porcelain') + git('branch'), r = await call('compare_repo', { path: repo, show: true });
  assert.equal(r.newProblems, 1); assert.match(r.report, /N\+1/); assert.match(r.canvas.ok, /Orders/); assert.equal(git('status', '--porcelain') + git('branch'), before);
  await assert.rejects(call('compare_repo', { path: repo, base: 'nada' }), /não conhece/); await assert.rejects(call('compare_repo', { path: repo, base: '--output=x' }), /inválida/);
  const cli = (...a) => spawnSync(process.execPath, [path.join(project, 'tools/check-pr.mjs'), repo, ...a], { env, encoding: 'utf8' });
  const bad = cli(); assert.equal(bad.status, 1, bad.stderr); assert.match(bad.stdout, /Problemas novos \(1\)/); assert.equal(cli('--fail-on', 'nunca').status, 0); assert.equal(cli('--base', 'nada').status, 2); assert.equal(cli('--xyz', '1').status, 2);
  assert.equal(fs.readdirSync(os.tmpdir()).filter(f => f.startsWith('sysdesign-diff-')).length, 0, 'apaga as cópias');
});
test('dois repositórios no canvas e reanálise mantém os dois', { skip }, async () => {
  const other = at('repos/Pricing'); put(path.join(other, '.fake.json'), JSON.stringify({ ...sample, repo: 'Pricing', entries: [{ id: 'e', kind: 'http', label: 'GET /quotes/{id}', node: 'ep' }], nodes: [{ id: 'ep', type: 'endpoint', name: 'GET /quotes/{id}' }], edges: [] }));
  await call('analyze_repo', { path: repo }); await call('analyze_repo', { path: other });
  const all = sample.entries.map(e => ({ entry: e.id })), r = await call('draw_system', { repos: [{ repo: 'Orders', entries: all }, { repo: 'Pricing' }] }); assert(r.links >= 1); assert.match(r.notes[0], /Pricing/);
  const s = await call('set_table_stats', { repo: 'Pricing', tables: [{ table: 'Q', rows: 5 }] }); assert.match(s.redraw.ok, /Orders \+ Pricing/); assert.equal((await call('get_design')).repos.length, 2);
  await assert.rejects(call('draw_system', { repos: [{ repo: 'Orders' }, { repo: 'Nada' }] }), /não foi analisado/);
});
test('calibra, importa plano e testa falhas', { skip }, async () => {
  await call('create_design', { title: 'T', nodes: [{ key: 'a', type: 'endpoint', name: 'GET /a' }, { key: 'q', type: 'dbquery', name: 'Q' }, { key: 'd', type: 'sqlserver', name: 'DB' }], edges: [{ from: 'internet', to: 'a' }, { from: 'a', to: 'q' }, { from: 'q', to: 'd' }], load: { rps: 20 } });
  const c = await call('calibrate', { text: 'name,avg,p99\nGET /a,70,300\noutro,5,9', links: [{ name: 'outro', node: 'DB' }] }); assert(c.gapAfterPct < 10 && c.gapAfterPct < c.gapBeforePct); assert.equal((await call('calibrate', { text: 'name,avg\nGET /a,70', apply: false })).rows.length, 1); assert.equal((await call('get_design')).calibration.source, 'CSV');
  const csv = "query_sql_text,avg_ms\n\"SELECT * FROM T WHERE Cpf = '12345678900'\",33"; const p = await call('import_plans', { text: csv }); assert.equal(p.applied.length, 0); assert.doesNotMatch(JSON.stringify(p), /12345678900/);
  assert.equal((await call('import_plans', { text: csv, assign: [{ statement: 0, node: 'Q' }] })).applied.length, 1); assert.equal((await call('get_design')).nodes.find(n => n.name === 'Q').config.dbMs, 33);
  const f = await call('failure_report'); assert.equal(f.scenarios[0].verdict, 'cai'); await assert.rejects(call('calibrate', {}), /path ou text/);
});
const batch = { title: 'Lote', nodes: [{ key: 'a', type: 'endpoint', name: 'GET /a' }, { key: 'q', type: 'dbquery', name: 'Q' }, { key: 'd', type: 'sqlserver', name: 'DB' }, { key: 'j', type: 'controlm', name: 'Fecha' }], edges: [{ from: 'internet', to: 'a' }, { from: 'a', to: 'q' }, { from: 'q', to: 'd' }, { from: 'j', to: 'd' }], load: { rps: 20 } };
test('capacidade e correções: testa sem mexer no canvas e aplica quando pedido', { skip }, async () => {
  const nodes = batch.nodes.map(n => (n.key === 'q' ? { ...n, config: { access: 'scan', rows: 2000000 } } : n)); await call('create_design', { ...batch, nodes });
  const before = JSON.stringify((await call('get_design')).nodes), m = await call('max_capacity', { levels: 2 }); assert.match(m.answer, /Aguenta/); assert(m.steps.length <= 2);
  const r = await call('suggest_fixes', { limit: 3 }); assert(r.fixes.length && r.fixes.length <= 3 && r.fixes[0].id); assert.equal(JSON.stringify((await call('get_design')).nodes), before);
  await call('suggest_fixes', { apply: [r.fixes[0].id] }); assert.notEqual(JSON.stringify((await call('get_design')).nodes), before);
});
test('k6: devolve ou grava, sem sobrescrever', { skip }, async () => {
  await call('create_design', batch); assert.match((await call('generate_k6')).script, /sysdesign-k6 rps=20/); const file = at('carga.js'); await call('generate_k6', { path: file }); assert(fs.statSync(file).size > 500);
  await assert.rejects(call('generate_k6', { path: file }), /já existe/); await assert.rejects(call('generate_k6', { path: at('x.sh') }), /\.js/);
});
test('janela do Control-M: valores supostos avisam, agenda informada fica no design', { skip }, async () => {
  await call('create_design', batch); assert.match((await call('batch_window')).jobs[0].assumed, /supostos/);
  const r = await call('batch_window', { jobs: [{ node: 'Fecha', start: '02:30', minutes: 45, records: 1000 }], curve: 'noite' }); assert.equal(r.jobs[0].start, '02:30'); assert.equal(r.jobs[0].assumed, undefined);
  const again = await call('batch_window', { curve: 'comercial' }); assert.equal(again.jobs[0].minutes, 45); await assert.rejects(call('batch_window', { jobs: [{ node: 'Fecha', start: '25:00', minutes: 1, records: 1 }] }));
  await call('create_design', { ...batch, nodes: batch.nodes.slice(0, 3), edges: batch.edges.slice(0, 3) }); await assert.rejects(call('batch_window'), /não há jobs/);
});
test('locks: ordem contrária no repositório, filtrada por tabela', { skip }, async () => {
  await call('analyze_repo', { path: repo }); const all = await call('lock_map', { repo: 'Orders' }); assert(all.risks.list.some(r => r.severity === 'alta' && /approve.*cancel/s.test(r.message)));
  const one = await call('lock_map', { repo: 'Orders', table: 'items' }); assert.deepEqual(one.tables.map(t => t.table), ['Items']); assert.equal((await call('lock_map', { repo: 'Orders', table: 'nada' })).risks.total, 0);
});

test('confiança, cenários, proposta e documento pelo MCP', { skip }, async () => {
  await call('open_example', { id: 'three-tier' }); const before = await call('get_design');
  const r = await call('confidence_report'); assert.equal(r.level, 'baixa'); assert(r.measureFirst.length); const done = await call('confidence_report', { inform: [{ id: r.measureFirst[0].id, value: 5 }] }); assert(!done.measureFirst.some(a => a.id === r.measureFirst[0].id));
  await call('save_scenario', { name: 'Hoje' }); const api = before.nodes.find(n => n.type === 'apiserver');
  const two = await call('save_scenario', { name: 'Dobro', changes: { update: [{ node: api.id, config: { instances: 9 } }] } }); assert.deepEqual(two.scenarios, ['Hoje', 'Dobro']);
  assert.notEqual((await call('get_design')).nodes.find(n => n.id === api.id).config.instances, 9); // a hipótese não muda o canvas
  await assert.rejects(call('save_scenario', { name: 'Ruim', changes: { update: [{ node: 'nada', config: {} }] } })); assert.equal((await call('get_design')).nodes.length, before.nodes.length);
  const c = await call('compare_scenarios'); assert.equal(c.scenarios.length, 2); assert(c.scenarios[1].changes.length);
  await call('manage_scenario', { action: 'open', name: 'dobro' }); assert.equal((await call('get_design')).nodes.find(n => n.id === api.id).config.instances, 9); assert.equal((await call('compare_scenarios')).scenarios.length, 2);
  await assert.rejects(call('manage_scenario', { action: 'open', name: 'x' }), /Existem: Hoje, Dobro/);
  const doc = await call('export_document', { path: at('doc.md'), addDecisions: [{ title: 'Ficar no monólito', why: 'time pequeno' }] }); assert(doc.saved); const md = fs.readFileSync(at('doc.md'), 'utf8'); assert.match(md, /Ficar no monólito/); assert.match(md, /Alternativas avaliadas/);
  await assert.rejects(call('export_document', { path: at('doc.md') }), /já existe/); await assert.rejects(call('export_document', { path: at('doc.txt') }), /\.md/);
  assert((await call('export_diagram', { format: 'drawio', path: at('d.drawio') })).saved); assert.match(fs.readFileSync(at('d.drawio'), 'utf8'), /^<mxfile/); assert.match((await call('export_diagram', { format: 'plantuml' })).diagram, /^@startuml/);
  await assert.rejects(call('export_diagram', { format: 'drawio', path: at('d.drawio') }), /já existe/); await assert.rejects(call('export_diagram', { format: 'plantuml', path: at('d.txt') }), /\.puml/);
  const fixes = (await call('suggest_fixes')).fixes; if (fixes.length) { const p = await call('propose_fix', { id: fixes[0].id }); assert.match(p.proposal, /Nada foi alterado/); }
  await assert.rejects(call('propose_fix', { id: 'index:999' }), /não encontrada/);
});

test('livros pelo MCP: adiciona, procura, avalia e remove', { skip }, async () => {
  fs.writeFileSync(at('livro.pdf'), makePdf(BOOK)); assert.deepEqual((await call('list_books')).books, []); await assert.rejects(call('add_book', { path: at('nada.pdf') }), /não encontrado/); await assert.rejects(call('add_book', { path: at('home') }), /nenhum PDF/);
  const { added: [b] } = await call('add_book', { path: at('livro.pdf'), title: 'Padrões' }); assert.equal(b.title, 'Padrões'); assert.equal((await call('search_books', { query: 'outbox' })).passages[0].page, 1);
  await call('open_example', { id: 'services-rabbitmq' }); const e = await call('evaluate_design'); assert(e.scopes.length); const one = await call('evaluate_design', { scope: e.scopes[0] }); assert.equal(one.scope, e.scopes[0]); await assert.rejects(call('evaluate_design', { scope: 'internet' }), /escolha/);
  await assert.rejects(call('remove_book', { id: '../../token' }), /inválido/); await call('remove_book', { id: b.id }); assert.deepEqual((await call('list_books')).books, []); assert(fs.existsSync(at('livro.pdf')));
});
