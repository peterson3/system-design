import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { analysisToDesign, defaultSelection, parseAnalysis } from '../src/analysis/index.js';
import { loadDesign, parseDesign, serialize } from '../src/design.js';
import { state } from '../src/state.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sysdesign-'));
process.env.SYSDESIGN_HOME = tmp;
// dotnet de mentira: registra os argumentos e devolve o que o teste pedir
const fake = path.join(tmp, 'dotnet.sh'), log = path.join(tmp, 'log');
fs.writeFileSync(fake, `#!/bin/sh\necho "$@" >> '${log}'\ncase "$*" in *falha*) echo 'deu ruim' >&2; exit 1;; *--list*) printf 'A%40sconfig: A.Config   carga: —\\nB   config: —   carga: B.LoadTests\\n' ' ';; *--out*) while [ "$1" != --out ]; do shift; done; echo '{"ok":1}' > "$2";; esac\n`, { mode: 0o755 });
process.env.SYSDESIGN_DOTNET = fake;
test.after(() => fs.rmSync(tmp, { recursive: true }));
const { change, create, describe, findings, overview, simulate } = await import('../src/mcp/ops.js');
const { clean, createAnalyzer } = await import('../src/mcp/analyzer.js');
const { createLive } = await import('../src/mcp/live.js');

const sample = JSON.parse(fs.readFileSync(new URL('../src/analysis/sample.json', import.meta.url)));
const base = () => create({
  title: 'T', nodes: [{ key: 'lb', type: 'lb' }, { key: 'api', type: 'apiserver', name: 'API' }, { key: 'db', type: 'sqlserver' }],
  edges: [{ from: 'internet', to: 'lb' }, { from: 'lb', to: 'api' }, { from: 'api', to: 'db', ratio: 200 }], load: { rps: 500 },
});

test('cria e altera por key, nome e id', () => {
  base();
  change({ add: [{ key: 'c', type: 'redis' }], connect: [{ from: 'API', to: 'c' }, { from: 2, to: 3, ratio: 50 }], update: [{ node: 'api', config: { instances: 4 } }] });
  const d = overview();
  assert.equal(d.nodes.length, 4); assert.equal(d.edges.length, 4);
  assert.equal(d.nodes.find(n => n.name === 'API').config.instances, 4);
  assert.equal(d.edges.find(e => e.to.startsWith('3:')).ratio, 50);
});
test('erro não deixa o design pela metade', () => {
  base(); const before = JSON.stringify(serialize());
  for (const c of [{ remove: ['lb', 'nada'] }, { update: [{ node: 'API', config: { xyz: 1 } }] }, { add: [{ type: 'xyz' }] }, { connect: [{ from: 3, to: 1 }] }, { load: { xyz: 1 } }, { disconnect: [{ from: 1, to: 3 }] }]) {
    assert.throws(() => change(c)); assert.equal(JSON.stringify(serialize()), before);
  }
});
test('nó novo não cai em cima de outro', () => {
  base(); change({ add: [{ key: 'a', type: 'redis' }, { key: 'b', type: 'redis' }], connect: [{ from: 'API', to: 'a' }, { from: 'API', to: 'b' }] });
  const n = serialize().nodes; for (const a of n) for (const b of n) if (a !== b) assert(Math.abs(a.x - b.x) >= 200 || Math.abs(a.y - b.y) >= 120);
});
test('simulação é repetível e a hipótese não muda o design', () => {
  base(); const before = JSON.stringify(serialize());
  assert.deepEqual(simulate({}), simulate({}));
  const r = simulate({ rps: 20000, changes: { update: [{ node: 'API', config: { instances: 50 } }] } });
  assert(r.after.throughput > r.before.throughput); assert.equal(JSON.stringify(serialize()), before);
});
test('describe traz limites e opções', () => { assert(describe('sqlserver').params.length > 5); assert.throws(() => describe('xyz')); });

test('o design guarda de quais repositórios veio', () => {
  const a = parseAnalysis(sample); loadDesign(analysisToDesign(a, defaultSelection(a)));
  assert.equal(state.repos[0].name, 'Orders'); assert.equal(state.repos[0].config.name, 'Orders.Config'); assert.equal(state.repos[0].loadTests.name, 'Orders.LoadTests');
  assert.deepEqual(parseDesign(serialize()).repos, state.repos);
  assert(findings({ severity: 'alta' }).total > 0);
  const { repos, ...old } = sample, b = parseAnalysis(old); // análise antiga: não informado é diferente de não tem
  assert.equal(parseDesign(analysisToDesign(b, defaultSelection(b))).repos[0].config, undefined);
  assert.equal(parseDesign({ nodes: [], repo: { name: 'X' } }).repos[0].name, 'X');
});
test('volumes: junta medições, aplica escala e limpa nomes', () => {
  const an = createAnalyzer('.');
  an.saveStats('/r/X', [{ table: '[dbo].[Pedidos]', rows: 10, indexes: ['Id'] }, { table: 'Itens', rows: 5 }], 10);
  assert.equal(fs.readFileSync(an.saveStats('/r/X', [{ table: 'pedidos', rows: 7 }]), 'utf8'), 'table,rows,indexes\npedidos,7\nItens,50\n');
  assert.throws(() => clean('a,b')); assert.throws(() => clean(''));
});
test('página local exige Host e token, e recusa versão velha', async () => {
  const html = path.join(tmp, 'i.html'); fs.writeFileSync(html, 'ok');
  let design = null; const store = { version: 5, read: () => design, write: d => { if (!d.nodes) throw new Error('x'); design = d; store.version++; } };
  const live = createLive({ html, tokenFile: path.join(tmp, 'token'), store }), url = new URL(await live.start()), token = url.hash.split('=')[1];
  const call = (method, p, headers = {}, body) => new Promise((ok, no) => { const r = http.request({ host: '127.0.0.1', port: url.port, method, path: p, headers, agent: false }, res => { let t = ''; res.on('data', c => { t += c; }); res.on('end', () => ok([res.statusCode, t])); }); r.on('error', no); r.end(body); });
  const h = { 'x-sysdesign': token };
  assert.equal((await call('GET', '/'))[0], 200);
  assert.equal((await call('GET', '/', { host: 'evil.com' }))[0], 403);
  assert.equal((await call('GET', '/api/design?since=0'))[0], 401);
  assert.equal((await call('GET', '/api/design?since=0', { 'x-sysdesign': 'x' }))[0], 401);
  assert.equal((await call('GET', '/../package.json', h))[0], 404);
  assert.equal(JSON.parse((await call('GET', '/api/design?since=0', h))[1]).version, 5);
  assert.equal((await call('PUT', '/api/design', h, JSON.stringify({ base: 4, design: { nodes: [] } })))[0], 409);
  assert.equal((await call('PUT', '/api/design', h, JSON.stringify({ base: 5, design: {} })))[0], 400);
  assert.equal((await call('PUT', '/api/design', h, JSON.stringify({ base: 5, design: { nodes: [] } })))[0], 200);
  if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(tmp, 'token')).mode & 0o777, 0o600);
});

test('analisador: compila uma vez, lista o trio e repassa volumes salvos', { skip: process.platform === 'win32' }, async () => {
  const dir = path.join(tmp, 'an'); fs.mkdirSync(path.join(dir, 'src'), { recursive: true }); fs.writeFileSync(path.join(dir, 'dotnet-analyzer.csproj'), ''); fs.writeFileSync(path.join(dir, 'src', 'a.cs'), '');
  const an = createAnalyzer(dir);
  assert.deepEqual((await an.list('/repos')).map(r => [r.name, r.config, r.loadTests]), [['A', 'A.Config', null], ['B', null, 'B.LoadTests']]);
  assert.deepEqual(await an.analyze({ path: '/repos/A' }), { raw: { ok: 1 }, stats: false });
  an.saveStats('/repos/A', [{ table: 'T', rows: 1 }]); assert((await an.analyze({ path: '/repos/A', env: 'hml' })).stats);
  await assert.rejects(an.analyze({ path: '/repos/falha' }), /deu ruim/);
  const calls = fs.readFileSync(log, 'utf8'); assert.equal(calls.match(/^build/gm).length, 1); assert.match(calls, /--env hml .*--stats/);
});
