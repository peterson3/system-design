// Servidor MCP real + analisador real + navegador. Precisa do SDK do .NET (SYSDESIGN_DOTNET aponta para outro).
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { PAGE, PROJECT, launch, ok } from './browser.mjs';
const H = path.resolve('home'), R = path.resolve('repos'), DOTNET = process.env.SYSDESIGN_DOTNET || 'dotnet';
if (spawnSync(DOTNET, ['--version']).error) { console.log('… pulado: dotnet não encontrado'); process.exit(0); }
for (const d of [H, R]) fs.rmSync(d, { recursive: true, force: true }); fs.mkdirSync(H); fs.cpSync(path.join(PROJECT, 'tools/dotnet-analyzer/sample'), R, { recursive: true }); fs.rmSync(path.join(R, 'stats.csv'), { force: true });
const env = { ...process.env, SYSDESIGN_HOME: H, SYSDESIGN_NO_BROWSER: '1', SYSDESIGN_DOTNET: DOTNET };
const boot = async () => { const c = new Client({ name: 't', version: '1' }); await c.connect(new StdioClientTransport({ command: 'node', args: [path.join(PROJECT, 'dist/mcp.mjs')], cwd: H, env, stderr: 'inherit' })); return c; };
let c = await boot(); const T0 = Date.now();
const call = async (name, a = {}) => { const r = await c.callTool({ name, arguments: a }, undefined, { timeout: 100000 }); const t = r.content[0].text; if (r.isError) return { error: t }; return JSON.parse(t); };
ok('ferramentas', (await c.listTools()).tools.length === 42, (await c.listTools()).tools.length);
const repos = await call('list_repos', { root: R }); ok('trio encontrado', repos[0]?.config === 'Orders.Config' && repos[0]?.loadTests === 'Orders.LoadTests', JSON.stringify(repos));
const a = await call('analyze_repo', { path: repos[0].path }); ok('análise', a.entries?.total === 11 && a.tables.assumed.length === 3, JSON.stringify(a).length + ' bytes ' + (a.error || ''));
ok('desenha', (await call('draw_repo')).components > 10); const s1 = await call('simulate');
const st = await call('set_table_stats', { tables: [{ table: 'dbo.TB_ORDER', rows: 800000, indexes: ['Id', 'CustomerId'] }, { table: 'Customers', rows: 120000 }, { table: 'Fantasma', rows: 1 }], scale: 10 });
ok('volumes aplicados', st.tables?.withRealRows === 3 && st.notMapped?.[0] === 'Fantasma' && st.redraw.ok, JSON.stringify(st.tables) + (st.error || ''));
const tb = (await call('list_tables', { query: 'order' })); ok('linhas com escala', tb.find(t => t.name === 'TB_ORDER')?.rows === 8000000, JSON.stringify(tb));
const s2 = await call('simulate'); ok('resultado mudou', s1.avgMs !== s2.avgMs, `${s1.avgMs} → ${s2.avgMs} ms; gargalo ${s2.bottleneck}`);
ok('erro claro', /não encontrado/.test((await call('update_design', { remove: ['xyz'] })).error)); ok('caminho errado', !!(await call('analyze_repo', { path: '/nao/existe' })).error);
const { url } = await call('open_canvas'); const { b, p, errs } = await launch(1440, 880);
await p.goto(url); await p.waitForSelector('[data-comp]'); await p.waitForTimeout(500);
ok('barra do repositório', /Orders/.test(await p.textContent('#repo-bar')) && /Orders\.Config · prod/.test(await p.textContent('#repo-bar')), await p.textContent('#repo-bar')); await p.screenshot({ path: 'm-repo.png' });
const pod = (await call('get_design')).nodes.find(n => n.type === 'k8s'); await call('update_design', { update: [{ node: pod.id, name: 'Pods do agente' }] });
await p.waitForFunction(() => document.getElementById('world').textContent.includes('Pods do agente'), null, { timeout: 4000 }).then(() => ok('agente → navegador', true), () => ok('agente → navegador', false));
await p.locator(`[data-comp="${pod.id}"] .pc-name`).click(); await p.fill('#p-name', 'Pods do usuário'); await p.keyboard.press('Tab'); await p.waitForTimeout(1500);
ok('navegador → agente', (await call('get_design')).nodes.some(n => n.name === 'Pods do usuário'));
await p.click('#btn-run'); await p.waitForTimeout(600); await call('update_design', { load: { rps: 700 } }); await p.waitForTimeout(600); ok('simulação continua', /Parar/.test(await p.textContent('#btn-run')) && await p.inputValue('[data-load=rps]') === '700');

// revisão do código e comparação de versões com o analisador de verdade
const q = await call('review_queue', { limit: 3 }); ok('fila de revisão com código', q.pending > 5 && q.findings.every(f => /\d+> /.test(f.code)), `${q.pending} pendentes`);
const f0 = q.findings[0], total = (await call('get_findings')).total; await call('review_finding', { reviews: [{ rule: f0.rule, file: f0.file, line: f0.line, verdict: 'falso', reason: 'Teste de ponta a ponta.' }] }); ok('falso positivo sai da contagem', (await call('get_findings')).total === total - 1);
const git = (...x) => execFileSync('git', ['-C', path.join(R, 'Orders'), '-c', 'user.name=t', '-c', 'user.email=t@t', ...x], { encoding: 'utf8' });
git('init', '-q', '-b', 'main'); git('add', '.'); git('commit', '-qm', 'base'); ok('sem mudança, sem diferença', (await call('compare_repo', { path: path.join(R, 'Orders') })).report?.includes('Nenhuma mudança'));
const cs = path.join(R, 'Orders/src/Orders.Api/Features/CustomersController.cs'), src = fs.readFileSync(cs, 'utf8'), seek = 'db.Customers.AsNoTracking().FirstOrDefaultAsync'; ok('exemplo tem a query esperada', src.includes(seek)); fs.writeFileSync(cs, src.replace(seek, 'db.Customers.Include(x => x.Orders).FirstOrDefaultAsync'));
const d = await call('compare_repo', { path: path.join(R, 'Orders'), show: true }); ok('mudança detectada', /CustomersController\.Get/.test(d.report || ''), (d.error || d.report).slice(0, 700)); await p.waitForTimeout(700); ok('selo no canvas', await p.locator('.pc-change').count() > 0); await p.screenshot({ path: 'm-diff.png' }); await call('draw_repo');
await p.waitForTimeout(700); await c.close(); c = await boot(); const again = await call('open_canvas'); ok('mesmo endereço ao reiniciar', again.url === url);
await p.waitForTimeout(4500); ok('design volta do navegador', (await call('get_design')).nodes.length > 10, await p.textContent('#live-text'));
await call('create_design', { title: 'Novo', nodes: [{ key: 'a', type: 'apiserver' }, { key: 'd', type: 'sqlserver' }], edges: [{ from: 'internet', to: 'a' }, { from: 'a', to: 'd' }] }); await p.waitForTimeout(700);
ok('sem repositório, sem barra', await p.locator('#repo-bar').isHidden() && await p.locator('[data-comp]').count() === 2);
ok('salva', !!(await call('save_design', { path: 'x.sysdesign.json' })).saved); ok('não sobrescreve', !!(await call('save_design', { path: 'x.sysdesign.json' })).error); ok('só .sysdesign.json', !!(await call('save_design', { path: 'a.cs' })).error); ok('abre', !!(await call('load_design', { path: 'x.sysdesign.json' })).ok);
await p.goto(PAGE); await p.click('[data-action=openLibrary]'); await p.click('[data-chip*="Repos"]'); await p.click('[data-repo=eshop]'); await p.click('[data-action=pickerApply]'); await p.waitForTimeout(400); await p.screenshot({ path: 'm-eshop.png' }); const th = () => p.evaluate(() => document.documentElement.dataset.theme); const t0 = await th(); await p.click('#btn-theme'); await p.screenshot({ path: 'm-tema.png' }); ok('botão de tema', t0 === 'dark' && await th() === 'light'); await p.click('#btn-theme'); ok('botão volta', await th() === 'dark'); const w = async () => (await p.locator('#canvas').boundingBox()).width, nx = async () => (await p.locator('[data-comp]').first().boundingBox()).x; const w0 = await w(), x0 = await nx();
await p.click('.side-toggle.left'); ok('recolhe esquerda', Math.round(await w() - w0) === 220 && Math.abs(await nx() - x0) < 1); await p.click('.side-toggle.right'); ok('recolhe direita', Math.round(await w() - w0) === 500); await p.screenshot({ path: 'm-recolhido.png' });
await p.reload(); ok('lembra recolhido', Math.round(await w() - w0) === 500); await p.click('.side-toggle.left'); await p.click('.side-toggle.right'); ok('expande', await w() === w0); await p.click('[data-action=openLibrary]'); await p.click('[data-chip*="Repos"]'); await p.click('[data-repo=eshop]'); await p.click('[data-action=pickerApply]');
ok('sem config/testes', (await p.textContent('#repo-bar')).match(/não tem/g)?.length === 2);
const real = errs.filter(e => !/ERR_CONNECTION_REFUSED|Failed to fetch/.test(e)); ok('sem erros no console', !real.length, real.join('|')); await b.close(); await c.close(); console.log(((Date.now() - T0) / 1000).toFixed(0) + 's');
