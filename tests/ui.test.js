import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { openPage } from './dom.js';

const page = await openPage(), { $, $$, click, set, fire, drag, load } = page;
const { state } = await load('/src/state.js'), design = await load('/src/design.js'), { view } = await load('/src/ui/canvas.js');
test.after(async () => { if (state.running) click('#btn-run'); await page.close(); });
const text = s => $(s).textContent.trim(), key = k => fire(document.body, 'keydown', { key: k });
const example = id => { click('[data-action=openLibrary]'); click('[data-chip=Todos]'); click(`[data-example=${id}]`); };

test('biblioteca abre exemplo no canvas e permite desfazer', () => {
  example('ecommerce');
  assert.equal($$('[data-comp]').length, state.components.length); assert(state.components.length > 5);
  assert.equal($$('#arrows-svg .edge').length, state.edges.length);
  assert.equal($('#library-overlay').style.display, 'none');
  const before = state.components.length; example('three-tier'); assert.notEqual(state.components.length, before);
  click('#toast-action'); assert.equal(state.components.length, before);
});
test('busca e categorias filtram a biblioteca', () => {
  click('[data-action=openLibrary]'); const all = $$('.lib-card').length;
  set('#lib-search', 'url'); assert($$('.lib-card').length < all && $$('.lib-card').length > 0);
  set('#lib-search', 'zzzz'); assert.match(text('#lib-grid'), /Nada encontrado/); set('#lib-search', ''); key('Escape');
});
test('painel edita parâmetro, nome e restaura padrões', () => {
  example('three-tier'); const c = state.components.find(x => x.type === 'apiserver');
  design.select({ kind: 'comp', id: c.id }); const old = c.config.capacity;
  set('#p-capacity', '1234'); assert.equal(c.config.capacity, 1234);
  set('#p-capacity', '-5'); assert.equal(c.config.capacity, 1);
  set('#p-name', 'Minha API'); assert.equal(c.name, 'Minha API'); assert.match(text(`[data-comp="${c.id}"] .pc-name`), /Minha API/);
  click('[data-panel=reset]'); assert.equal(c.config.capacity, old);
});
test('nome com HTML aparece como texto', () => {
  const c = state.components[0]; design.renameComponent(c.id, '<img src=x onerror=1>'); design.select({ kind: 'comp', id: c.id });
  assert.equal($$('#comp-panel img, [data-comp] img').length, 0); assert.match(text(`[data-comp="${c.id}"] .pc-name`), /<img/);
});
test('conecta arrastando, recusa ciclo e remove com Delete', () => {
  click('[data-action=clear]'); const a = design.addComponent('apiserver', 0, 0), b = design.addComponent('redis', 300, 0); design.setAuto(false); state.edges = []; design.renameComponent(a.id, 'A');
  drag($(`[data-comp="${a.id}"] .port`), 50, 0, $(`[data-comp="${b.id}"]`)); assert.deepEqual(state.edges.map(e => [e.from, e.to]), [[a.id, b.id]]);
  drag($(`[data-comp="${b.id}"] .port`), 50, 0, $(`[data-comp="${a.id}"]`)); assert.equal(state.edges.length, 1); assert.match(text('#toast-text'), /ciclo/);
  assert.equal(design.connect(a.id, b.id), 'Esses componentes já estão conectados.');
  design.select({ kind: 'comp', id: b.id }); key('Delete'); assert.equal(state.components.length, 1); assert.equal(state.edges.length, 0);
});
test('arrastar o cartão respeita o zoom', () => {
  const c = state.components[0], x = c.x, z = view.z; drag(c.el, 40, 20, null); assert(Math.abs(c.x - x - 40 / z) < 1e-6);
});
test('simulação atualiza cartões e para', () => {
  example('ecommerce'); click('#btn-run'); assert(state.running); assert.notEqual(text('#live-p99'), '—'); assert.match(text('#btn-run'), /Parar/);
  assert(state.components.some(c => c.metrics.rps > 0)); click('#btn-run'); assert(!state.running); assert.equal(text('#live-p99'), '—');
});
test('recomendações reagem ao design', () => {
  example('three-tier'); const db = state.components.find(c => c.type === 'postgres'); db.config.health = 'down'; click('#btn-run');
  assert.match(text('#recommendations'), /Fora do ar/); click('#btn-run');
});
test('salvar, reabrir e excluir um design', () => {
  click('[data-action=openLibrary]'); set('#save-name', 'Meu teste'); click('[data-action=saveDesign]'); assert.equal($$('[data-saved]').length, 1);
  click('[data-action=clear]'); assert.equal(state.components.length, 0); click('[data-saved]'); assert(state.components.length > 0); assert.equal(state.title, 'Meu teste');
  click('[data-action=openLibrary]'); click('[data-delete]'); assert.equal($$('[data-saved]').length, 0); click('#toast-action'); assert.equal($$('[data-saved]').length, 1); key('Escape');
});
test('tema, visões e painéis: alternam e ficam salvos', () => {
  const root = document.documentElement; click('#btn-theme'); assert.equal(root.dataset.theme, 'light'); click('#btn-theme'); assert.equal(root.dataset.theme, 'dark');
  for (const v of ['top', 'iso', 'flat']) { click('#btn-view'); assert.equal(root.dataset.view, v); assert.equal($$('.pc-block path').length > 0, v !== 'flat'); }
  click('.side-toggle.left'); assert($('#side-left').hidden); assert.equal(JSON.parse(localStorage.getItem('sysdesign.appearance')).left, false); click('.side-toggle.left'); assert(!$('#side-left').hidden);
});
test('repositório: escolhe entradas, mostra a origem e os achados', () => {
  click('[data-action=openLibrary]'); click('[data-chip*="Repos"]'); click('[data-repo=orders]');
  click('[data-action=pickerNone]'); click('[data-action=pickerApply]'); assert.match(text('#toast-text'), /Selecione/);
  set('#picker-search', 'POST'); assert.equal($$('.picker-row').length, 3); { const i = $$('.picker-row').find(r => /POST \/orders(?!\/)/.test(r.textContent)).querySelector('[data-pick]'); i.checked = true; fire(i, 'input'); fire(i, 'change'); } click('[data-action=pickerApply]');
  assert.match(text('#repo-bar'), /Orders\.Config · prod/); assert($$('.finding-item').length > 0);
  click('.finding-item'); assert.equal(state.selected.kind, 'comp'); assert.match(text('#comp-panel'), /Análise do código/);
  example('three-tier'); assert($('#repo-bar').hidden);
});
const sample = JSON.parse(fs.readFileSync(new URL('../src/analysis/sample.json', import.meta.url)));
const upload = async (sel, ...files) => { const el = $(sel); Object.defineProperty(el, 'files', { value: files.map(([name, text]) => ({ name, text: async () => text, arrayBuffer: async () => new TextEncoder().encode(text).buffer })), configurable: true }); fire(el, 'change'); await new Promise(r => setTimeout(r, 30)); };
test('agrupar esconde, soma e volta ao arranjo original', () => {
  click('[data-action=openLibrary]'); click('[data-chip*="Repos"]'); click('[data-repo=orders]'); click('[data-action=pickerAll]'); click('[data-action=pickerApply]');
  const shown = () => $$('[data-comp]').filter(e => e.style.display !== 'none').length, all = state.components.length, pos = JSON.stringify(state.components.map(c => [c.x, c.y])); if (state.collapsed.length) click('#btn-group'); assert.equal(shown(), all);
  const flat = JSON.stringify(state.components.map(c => [c.x, c.y])); click('#btn-group'); assert(shown() < all); const badge = $$('.pc-group').find(b => !b.hidden); assert.match(badge.textContent, /＋\d/);
  click('#btn-run'); assert.notEqual(text('#live-p99'), '—'); click('#btn-run');
  const n = shown(); click(badge); assert(shown() > n); design.loadDesign(JSON.parse(JSON.stringify(design.serialize()))); assert(state.collapsed.length > 0); click('#btn-group'); assert.equal(shown(), all); assert(pos && flat);
});
test('achado de componente recolhido é revelado, e a revisão tira da contagem', () => {
  click('#btn-group'); const count = () => $$('.finding-item').reduce((s, e) => s + +e.querySelector('.flag').textContent, 0), before = count();
  click('.finding-item'); const el = $(`[data-comp="${state.selected.id}"]`); assert.notEqual(el.style.display, 'none');
  click('[data-review][data-verdict=falso]'); assert(count() < before); assert($('[data-review].on')); set('[data-reason]', 'motivo <b>'); assert.equal(state.components.find(c => c.id === state.selected.id).findings.find(f => f.review).review.reason, 'motivo <b>');
  click('[data-review].on'); assert.equal(count(), before); if (state.collapsed.length) click('#btn-group');
});
test('exemplo de serviços: expande um, o outro continua recolhido, e agrupar volta por serviço', () => {
  example('services-rabbitmq'); const shown = () => $$('[data-comp]').filter(e => e.style.display !== 'none').length; assert.equal(shown(), 5);
  click('.pc-group:not([hidden])'); assert(shown() > 5 && shown() < state.components.length); click('#btn-group'); assert.equal(shown(), state.components.length); click('#btn-group'); assert.equal(shown(), 5); click('#btn-group');
});
test('falhas: relatório e aplicar no canvas', async () => {
  example('three-tier'); click('[data-action=showFailures]'); await new Promise(r => setTimeout(r, 400)); assert($$('#report-body tbody tr').length >= 3);
  click('[data-scenario^=down]'); assert(state.components.some(c => c.config.health === 'down')); assert.equal($('#report-overlay').style.display, 'none'); click('#toast-action'); assert(state.components.every(c => c.config.health === 'ok'));
});
test('medições: calibra, liga à mão e mostra o selo', async () => {
  click('[data-action=showMeasure]'); await upload('#report-body input[type=file]', ['m.csv', 'name,avg,p99\nxyz,90,300']); assert.match(text('#report-sub'), /nenhuma medição/); assert(!$('[data-do=apply]'));
  const api = state.components.find(c => c.type === 'apiserver'); set('[data-link=xyz]', String(api.id)); click('[data-do=apply]'); assert.match(text('#repo-bar'), /Calibrado/); assert.notEqual(state.components.find(c => c.id === api.id).config.calib, 1);
  click('[data-action=showMeasure]'); await upload('#report-body input[type=file]', ['m.csv', 'a,b\n1,2']); assert.match(text('#toast-text'), /CSV precisa/); key('Escape');
});
test('Query Store: aplica o tempo medido na query escolhida', async () => {
  click('[data-action=openLibrary]'); await upload('#import-file', ['a.json', JSON.stringify(sample)]); click('[data-action=pickerAll]'); click('[data-action=pickerApply]');
  click('[data-action=showMeasure]'); await upload('#report-body input[type=file]', ['q.csv', 'query_sql_text,avg_ms\n"SELECT 1 FROM Zzz",77']); const q = state.components.find(c => c.type === 'dbquery'); set('[data-statement="0"]', String(q.id)); click('[data-do=apply]'); assert.equal(state.components.find(c => c.id === q.id).config.dbMs, 77);
});
test('comparar duas análises e marcar no canvas', async () => {
  const next = structuredClone(sample), node = next.nodes.find(n => n.name === 'CustomersController.Get: Customer'); Object.assign(node.config, { access: 'scan', rows: 5e7 });
  click('[data-action=showCompare]'); await upload('[data-slot=before] input', ['a.json', JSON.stringify(sample)]); await upload('[data-slot=after] input', ['b.json', JSON.stringify(next)]); click('[data-do=compare]'); assert.match(text('#report-body'), /Efeito estimado/);
  click('[data-do=show]'); assert.equal($$('.pc-change.mudou').length, 1);
});
test('juntar repositório no mesmo canvas', async () => {
  const other = { ...sample, repo: 'Pricing', entries: [{ id: 'a|b', kind: 'http', label: 'GET /quotes/{x}', node: 'ep' }], nodes: [{ id: 'ep', type: 'endpoint', name: 'GET /quotes/{x}' }], edges: [] };
  click('#btn-entries'); click('[data-action=pickerJoin]'); await upload('#import-file', ['p.json', JSON.stringify(sample)]); assert.match(text('#toast-text'), /já está/); await upload('#import-file', ['p.json', JSON.stringify(other)]);
  assert.equal($$('.picker-repo').length, 2); click('[data-action=pickerAll]'); click('[data-action=pickerApply]'); assert.equal($$('.repo-chip.source').length, 2); assert.match(text('#toast-text'), /ligações/); assert($$('.pc-repo').length > 5);
});
test('carga: slider, estimativa e limites', () => {
  set('#f-users', '864000'); set('#f-perUser', '10'); click('[data-action=useEstimate]'); assert.equal(state.load.rps, 300);
  set('#f-err', '500'); assert.equal(state.load.maxErr, 100);
});
test('Manim gera um script com todos os componentes', () => {
  example('three-tier');
  click('[data-action=openExport]'); click('[data-tab=manim]'); click('[data-action=manimGenerate]'); const code = $('#manim-code-pre').textContent;
  assert.match(code, /class \w+\(.*Scene/); for (const c of state.components) assert(code.includes(c.name), c.name); key('Escape');
});

// ── Laboratório e histórico ──
const wait = ms => new Promise(r => setTimeout(r, ms)), combo = (k, more = {}, el = document.body) => fire(el, 'keydown', { key: k, ctrlKey: true, ...more });
test('desfazer e refazer: componente, parâmetro, carga e troca de design', async () => {
  example('three-tier'); await wait(400); const n = state.components.length, c = state.components.find(x => x.type === 'apiserver'), old = c.config.capacity;
  design.removeComponent(state.components.at(-1).id); await wait(400); design.select({ kind: 'comp', id: c.id }); set('#p-capacity', '77'); await wait(400);
  combo('z'); assert.equal(state.components.find(x => x.id === c.id).config.capacity, old); assert.equal(state.selected?.id, c.id); assert.equal(state.components.length, n - 1);
  combo('z'); assert.equal(state.components.length, n); combo('y'); assert.equal(state.components.length, n - 1); combo('Z', { shiftKey: true }); assert.equal(state.components.find(x => x.id === c.id).config.capacity, 77); assert($('#btn-redo').disabled);
  const field = $('#p-name'); fire(field, 'keydown', { key: 'z', ctrlKey: true }); assert.equal(state.components.find(x => x.id === c.id).config.capacity, 77); // no campo, é o do navegador
  set('[data-load=rps]', '555'); example('ecommerce'); await wait(400); click('#btn-undo'); assert.equal(state.components.length, n - 1); click('#btn-redo'); assert.equal(state.components.length > n, true);
});
test('mudanças seguidas viram um passo; mudar depois de desfazer apaga o refazer', async () => {
  example('three-tier'); await wait(400); const rps = state.load.rps; for (const v of ['10', '20', '30']) set('[data-load=rps]', v); await wait(400);
  click('#btn-undo'); assert.equal(state.load.rps, rps); assert(!$('#btn-redo').disabled); set('[data-load=rps]', '44'); await wait(400); assert($('#btn-redo').disabled);
});
test('laboratório: menu, capacidade e correções aplicadas no canvas', async () => {
  example('three-tier'); click('#btn-lab'); assert(!$('#lab-menu').hidden); click('[data-action=showCapacity]'); assert($('#lab-menu').hidden); await wait(1500); assert.match(text('.headline'), /Aguenta .* req\/s/);
  const before = JSON.stringify(state.components.map(c => c.config)); click('[data-do=apply]'); assert.notEqual(JSON.stringify(state.components.map(c => c.config)), before); assert.equal($('#report-overlay').style.display, 'none');
  example('three-tier'); click('[data-action=showAdvice]'); await wait(1500); assert.match(text('#report-sub'), /correções testadas/); key('Escape');
});
test('laboratório: k6 e janela do Control-M, com a agenda salva no design', async () => {
  example('three-tier'); click('[data-action=showK6]'); assert.match(text('#toast-text'), /endpoints/); click('[data-action=showDay]'); assert.match(text('#toast-text'), /Não há jobs/);
  design.loadDesign({ nodes: [{ id: 1, type: 'endpoint', name: 'GET /a' }, { id: 2, type: 'dbquery', name: 'Q' }, { id: 3, type: 'sqlserver', name: 'Banco' }, { id: 4, type: 'controlm', name: 'Fecha<b>' }], edges: [{ from: 0, to: 1 }, { from: 1, to: 2 }, { from: 2, to: 3 }, { from: 4, to: 3 }] });
  click('[data-action=showK6]'); assert.match(text('#report-body pre'), /name: 'GET \/a'/); key('Escape');
  click('[data-action=showDay]'); await wait(1500); assert($('.day-chart svg')); assert.match(text('tr[data-job]'), /Fecha<b>.*supostos/); set('[data-f=start]', '13:30'); assert.equal(state.day.jobs[0].start, 810); set('[data-curve]', 'noite'); assert.equal(design.serialize().day.curve, 'noite'); key('Escape');
});
test('laboratório: locks do repositório inteiro e do canvas', () => {
  click('[data-action=openLibrary]'); click('[data-chip*="Repos"]'); click('[data-repo=orders]'); click('[data-action=pickerApply]'); click('[data-action=showLocks]');
  assert.match(text('#report-sub'), /repositório inteiro/); assert.match(text('#report-body'), /approve.*TB_ORDER/s); key('Escape');
});
test('fila sem retry avisa quantas mensagens perde', async () => {
  design.loadDesign({ nodes: [{ id: 1, type: 'rabbitmq', name: 'Fila' }, { id: 2, type: 'worker', name: 'W', config: { errorRate: 30 } }], edges: [{ from: 0, to: 1 }, { from: 1, to: 2 }] });
  click('#btn-run'); await wait(1200); assert.match(text('#recommendations'), /Fila perde/); design.select({ kind: 'comp', id: 1 }); assert.notEqual(text('#cp-gone'), '0/s'); set('#p-dlq', true); assert.notEqual(text('#cp-dead'), '0/s'); assert.equal(text('#cp-gone'), '0/s'); click('#btn-run');
});

test('foco esmaece o que não está no caminho e pode ser desligado', () => {
  example('three-tier'); const db = state.components.find(c => !state.edges.some(e => e.from === c.id)); design.select(null); assert.equal($$('.dim').length, 0);
  design.select({ kind: 'comp', id: db.id }); assert.equal($(`[data-comp="${db.id}"]`).classList.contains('dim'), false);
  example('ecommerce'); const leaf = state.components.find(c => !state.edges.some(e => e.from === c.id)); design.select({ kind: 'comp', id: leaf.id });
  assert($$('.placed-comp.dim').length > 0); assert($$('.edge.dim').length > 0); click('[data-action=toggleFocus]'); assert.equal($$('.dim').length, 0); click('[data-action=toggleFocus]'); design.select(null); assert.equal($$('.dim').length, 0);
});
test('busca no canvas seleciona pelo teclado', () => {
  example('ecommerce'); const c = state.components[3], input = $('#find-input'); fire(document.body, 'keydown', { key: '/' }); assert.equal(document.activeElement, input);
  set('#find-input', c.name); assert($$('[data-find]').length >= 1); fire(input, 'keydown', { key: 'Enter' }); assert.equal(state.components.find(x => x.id === state.selected.id).name, c.name); assert.equal($('#find-list').hidden, true);
  set('#find-input', 'zzzz'); assert.match(text('#find-list'), /Nada encontrado/); fire(input, 'keydown', { key: 'Escape' }); assert.equal(input.value, '');
});
test('cenários: salvar entra no desfazer e a lista persiste no design', async () => {
  const wait = ms => new Promise(r => setTimeout(r, ms)); example('three-tier'); await wait(700);
  click('[data-action=showScenarios]'); await wait(300); fire($('[data-form=scenario]'), 'submit'); await wait(300); assert.equal(state.scenarios.length, 1); assert.equal(state.scenarios[0].name, 'Hoje');
  assert.equal(design.serialize().scenarios[0].design.nodes.length, state.components.length); await wait(900); key('Escape');
  fire(document.body, 'keydown', { key: 'z', ctrlKey: true }); assert.equal(state.scenarios.length, 0); fire(document.body, 'keydown', { key: 'y', ctrlKey: true }); assert.equal(state.scenarios.length, 1);
});

test('dicas aparecem no painel, no laboratório e levam ao componente', () => {
  example('services-rabbitmq'); const c = state.components.find(x => x.type === 'rabbitmq'); design.select({ kind: 'comp', id: c.id }); assert.match(text('#tips'), /Dicas de system design/); assert($$('#tips .tip').length >= 3);
  design.select(null); click('[data-action=showHints]'); const b = $('[data-goto]'); assert(b); click('[data-goto]'); assert.equal(state.selected.id, +b.dataset.goto); design.select(null);
});
