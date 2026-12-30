// Janelas de falhas, medições e comparação de versões.
import { analysisToDesign, isAnalysis, parseAnalysis } from '../analysis/index.js';
import { serialize } from '../design.js';
import { calibrate } from '../lab/calibrate.js';
import { compareAnalyses, diffMarkdown, markChanges, touchedSelection } from '../lab/diff.js';
import { autoGroup } from '../lab/groups.js';
import { parseMeasurements } from '../lab/measurements.js';
import { applyStatement, candidates, isPlan, isQueryStore, matchQuery, parseStatements } from '../lab/plans.js';
import { markOrigin } from '../lab/origin.js';
import { applyTo } from '../lab/run.js';
import { applyScenario, failureMarkdown, failureReport } from '../lab/scenarios.js';
import { state } from '../state.js';
import { loadedAnalyses } from './analysis.js';
import { $, download, esc, formatInt, formatMs, formatNum, toast } from './dom.js';
import { open } from './library.js';

let markdown = null, fileName = '', handlers = {};
export function show(title, subtitle, html, { md = null, file = 'relatorio.md', actions = '', on = {} } = {}) {
  markdown = md; fileName = file; handlers = on;
  $('toast').classList.remove('visible'); // não cobre o título
  $('report-title').textContent = title; $('report-sub').textContent = subtitle;
  $('report-body').innerHTML = html;
  $('report-actions').innerHTML = (md ? '<button class="btn btn-ghost" data-action="reportCopy">📋 Copiar em Markdown</button><button class="btn btn-ghost" data-action="reportSave">⬇ Baixar .md</button>' : '') + actions;
  $('report-overlay').style.display = 'flex';
}
export const closeReport = () => { $('report-overlay').style.display = 'none'; };
const pct = v => v.toFixed(1).replace('.', ',') + '%', short = (s, n = 90) => (s.length > n ? s.slice(0, n) + '…' : s);
const fail = e => toast(`Não foi possível: ${e.message}.`);
const readText = async file => { const b = new Uint8Array(await file.arrayBuffer()); return new TextDecoder(b[0] === 0xff && b[1] === 0xfe ? 'utf-16le' : 'utf-8').decode(b); }; // o SSMS salva em UTF-16
export const table = (head, rows) => `<div class="table-wrap"><table class="report"><thead><tr>${head.map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`;

// ── Falhas ──
const VERDICT = { cai: ['alta', 'cai'], degrada: ['media', 'degrada'], resiste: ['ok', 'resiste'] };
function showFailures() {
  if (!state.components.length) return toast('Adicione componentes ou abra um exemplo da Biblioteca.');
  show('💥 Cenários de falha', '', '<div class="empty-note">Simulando…</div>');
  setTimeout(() => {
    const design = serialize(), r = failureReport(design), count = v => r.rows.filter(x => x.verdict === v).length;
    const rows = r.rows.map(x => `<tr><td><b>${esc(x.label)}</b>${x.advice ? `<div class="hint">${esc(x.advice)}</div>` : ''}${x.affected.length ? `<div class="hint">Atinge: ${esc(x.affected.slice(0, 4).join(', '))}${x.affected.length > 4 ? ` e mais ${x.affected.length - 4}` : ''}</div>` : ''}</td>
      <td><span class="flag ${VERDICT[x.verdict][0]}">${VERDICT[x.verdict][1]}</span></td><td>${formatNum(x.throughput)}/s</td><td>${pct(x.errorPct)}</td><td>${formatMs(x.p99)}</td><td><button class="tool-btn" data-scenario="${esc(x.id)}" title="Leva esta falha para o canvas">Aplicar</button></td></tr>`);
    show('💥 Cenários de falha', `Derrubam o sistema: ${count('cai')}. Degradam: ${count('degrada')}. Sem efeito relevante: ${count('resiste')}. Normal: ${formatNum(r.base.throughput)}/s, ${pct(r.base.errorPct)} de erro, P99 de ${formatMs(r.base.p99)}.`, (r.warning ? `<p class="warn-note">⚠ ${esc(r.warning)}</p>` : '') + table(['Falha', 'Resultado', 'Vazão', 'Erro', 'P99', ''], rows), {
      md: failureMarkdown(state.title, r),
      on: { click: e => {
        const id = e.target.dataset.scenario; if (!id) return;
        const s = applyScenario(design, id);
        if (open(applyTo(design, s), `${s.label}: aplicado. Clique em Simular.`)) closeReport();
      } },
    });
  }, 30);
}

// ── Medições: k6, JMeter, APM, planos e Query Store ──
const nodeOptions = (nodes, chosen) => `<option value="">não usar</option>${nodes.map(n => `<option value="${n.id}" ${n.id === chosen ? 'selected' : ''}>${esc(short(n.name, 60))}</option>`).join('')}`;
const pickFile = (accept, multiple = false) => `<label class="file-drop"><input type="file" accept="${accept}" ${multiple ? 'multiple' : ''}><b>Escolher arquivo${multiple ? 's' : ''}</b></label>`;
function showMeasure() {
  if (!state.components.length) return toast('Abra um design ou repositório antes de importar medições.');
  show('📏 Medições reais', 'Troca estimativas por números medidos. Os arquivos são lidos aqui mesmo e não saem do seu computador.', `${pickFile('.json,.csv,.sqlplan,.xml,.txt,.jsonl,.ndjson', true)}
    <ul class="about"><li><b>Teste de carga</b>: resumo do k6 (<code>--summary-export</code>), <code>k6 --out json</code> ou relatório CSV do JMeter</li><li><b>APM</b>: CSV com <code>name, avg</code> em ms e, se houver, <code>p99, rps, error %</code></li><li><b>SQL Server</b>: plano <code>.sqlplan</code> ou CSV do Query Store com <code>query_sql_text, avg_ms</code></li></ul>`, {
    on: { change: async e => {
      const files = [...e.target.files]; if (!files.length) return;
      try {
        const texts = await Promise.all(files.map(readText)), sql = texts.map(t => isPlan(t) || isQueryStore(t));
        if (sql.every(Boolean)) plans(texts.flatMap(parseStatements));
        else if (files.length === 1) calibration(parseMeasurements(texts[0]), {});
        else throw new Error('importe um teste de carga por vez; vários arquivos só valem para planos de execução');
      } catch (err) { fail(err); }
    } },
  });
}
function calibration(m, links) {
  const design = serialize(); let c = null, error = '';
  try { c = calibrate(design, m, { links }); } catch (e) { error = e.message; }
  const missing = m.items.filter(i => !c || c.unmatched.includes(i.name) || Object.hasOwn(links, i.name)).map(i => i.name).slice(0, 40), cell = x => `${formatMs(x.avg)}${x.p99 ? ` · ${formatMs(x.p99)}` : ''}`;
  const rows = (c?.rows || []).map(r => `<tr><td><b>${esc(short(r.node))}</b>${r.name === r.node ? '' : `<div class="hint">${esc(short(r.name))}</div>`}</td><td>${cell(r.measured)}</td><td>${cell(r.before)}</td><td>${cell(r.simulated)}</td></tr>`);
  show('📏 Calibrar com medições', c ? `${m.source}: a diferença média entre o simulado e o medido cai de ${Math.round(c.gapBefore)}% para ${Math.round(c.gapAfter)}%, com ${formatNum(c.load.rps)} req/s.${c.noP99 ? ' Sem P99 no arquivo, a cauda continua estimada.' : ''}` : `${m.source}: ${error}.`,
    `${rows.length ? table(['Componente', 'Medido', 'Antes', 'Calibrado'], rows) + '<p class="hint">Latência média · P99, contando as dependências.</p>' : ''}
     ${missing.length ? `<h3>Medições sem componente</h3>${missing.map(n => `<div class="link-row"><span>${esc(short(n, 70))}</span><select class="config-select" data-link="${esc(n)}">${nodeOptions(design.nodes, links[n])}</select></div>`).join('')}` : ''}`, {
      actions: c ? '<button class="btn btn-primary" data-do="apply">Aplicar no design</button>' : '',
      on: {
        change: e => { const { link } = e.target.dataset; if (link === undefined) return; const next = { ...links }; if (e.target.value) next[link] = +e.target.value; else delete next[link]; calibration(m, next); },
        click: e => { if (e.target.dataset.do === 'apply' && open({ ...markOrigin(design, applyTo(design, c), 'medido'), calibration: { source: m.source, date: new Date().toLocaleDateString('pt-BR'), gapPct: c.gapAfter } }, 'Design calibrado com as medições.')) closeReport(); },
      },
    });
}
function plans(list) {
  const design = serialize(), queries = design.nodes.filter(n => n.type === 'dbquery');
  if (!queries.length) throw new Error('o design não tem componentes de query');
  // primeiro as que têm candidato; o Query Store traz muita coisa de fora do sistema
  const items = list.map(st => ({ st, id: matchQuery(design.nodes, st), n: candidates(design.nodes, st).length })).sort((a, b) => !!b.id - !!a.id || b.n - a.n || (b.st.dbMs || 0) - (a.st.dbMs || 0)).slice(0, 60);
  const render = () => show('📏 Dados do SQL Server', `${items.filter(i => i.id).length} de ${list.length} consultas ligadas a componentes. Confira e complete as outras.`, table(['Consulta', 'Medido', 'Componente'], items.map(({ st, id }, i) => `<tr><td><code>${esc(short(st.sql.replace(/\s+/g, ' '), 160))}</code>${st.issues.map(x => `<div class="hint">⚠ ${esc(x.message)}</div>`).join('')}</td>
    <td>${st.dbMs === null ? 'só estimado' : formatMs(st.dbMs)}${st.reads ? `<div class="hint">${formatInt(st.reads)} leituras</div>` : ''}</td><td><select class="config-select" data-statement="${i}">${nodeOptions(queries, id)}</select></td></tr>`)), {
    actions: '<button class="btn btn-primary" data-do="apply">Aplicar no design</button>',
    on: {
      change: e => { const i = e.target.dataset.statement; if (i !== undefined) { items[i].id = +e.target.value || null; $('report-sub').textContent = `${items.filter(x => x.id).length} de ${list.length} consultas ligadas a componentes.`; } },
      click: e => {
        if (e.target.dataset.do !== 'apply') return;
        const used = items.filter(i => i.id); if (!used.length) return toast('Ligue ao menos uma consulta a um componente.');
        const next = structuredClone(design); used.forEach(({ st, id }) => applyStatement(next.nodes.find(n => n.id === id), st));
        if (open(next, `${used.length} queries com dados do banco.`)) closeReport();
      },
    },
  });
  render();
}

// ── Comparar versões ──
function showCompare() {
  const files = { before: null, after: loadedAnalyses().length === 1 ? loadedAnalyses()[0] : null };
  const name = raw => (raw ? `✓ ${esc(raw.repo)}${raw === loadedAnalyses()[0] ? ' (aberto agora)' : ''}` : 'nenhum arquivo');
  const render = () => show('🔀 Comparar versões', 'Mostra o que mudou entre duas análises do mesmo repositório. Gere uma em cada branch com o analisador, ou peça ao agente: compare_repo faz isso sozinho.',
    ['before', 'after'].map(k => `<div class="link-row"><span><b>${k === 'before' ? 'Antes' : 'Depois'}</b> ${name(files[k])}</span><span data-slot="${k}">${pickFile('.json')}</span></div>`).join(''), {
      actions: files.before && files.after ? '<button class="btn btn-primary" data-do="compare">Comparar</button>' : '',
      on: {
        change: async e => {
          const slot = e.target.closest('[data-slot]')?.dataset.slot, file = e.target.files?.[0]; if (!slot || !file) return;
          try { const raw = JSON.parse(await readText(file)); if (!isAnalysis(raw)) throw new Error('o arquivo não é uma análise .NET'); parseAnalysis(raw); files[slot] = raw; render(); } catch (err) { fail(err); }
        },
        click: e => { if (e.target.dataset.do === 'compare') try { diffReport(files.before, files.after); } catch (err) { fail(err); } },
      },
    });
  render();
}
function diffReport(before, after) {
  const d = compareAnalyses(before, after), list = (title, items) => (items.length ? `<h3>${title} (${items.length})</h3>${items.slice(0, 50).join('')}` : '');
  const finding = f => `<div class="finding"><span class="flag ${esc(f.severity)}">${esc(f.severity)}</span> ${esc(f.message)}<div class="fix">→ ${esc(f.fix)}</div><code>${esc(f.file)}${f.line ? `:${f.line}` : ''}</code></div>`;
  const html = list('🔴 Problemas novos', d.findings.added.map(finding)) + list('✅ Problemas resolvidos', d.findings.fixed.map(finding))
    + (d.impact.length ? `<h3>Efeito estimado por requisição</h3>${table(['Endpoint', 'Antes', 'Depois', 'Idas ao banco'], d.impact.slice(0, 50).map(i => `<tr><td><b>${esc(i.entry)}</b></td><td>${formatMs(i.beforeMs)}</td><td class="${i.afterMs > i.beforeMs ? 'worse' : 'better'}">${formatMs(i.afterMs)}</td><td>${+i.beforeTrips.toFixed(1)} → ${+i.afterTrips.toFixed(1)}</td></tr>`))}` : '')
    + list('Endpoints novos', d.entries.added.map(x => `<div class="link-row">${esc(x)}</div>`)) + list('Endpoints removidos', d.entries.removed.map(x => `<div class="link-row">${esc(x)}</div>`))
    + list('Alterados', d.nodes.changed.map(n => `<div class="link-row"><span><b>${esc(n.name)}</b> ${esc(n.changes.map(c => `${c.key}: ${c.from} → ${c.to}`).join('; '))}</span></div>`));
  show(`🔀 Mudanças em ${d.repo}`, 'Latências simuladas: servem para comparar as versões, não como medição.', html || '<div class="empty-note">Nenhuma mudança relevante de arquitetura ou performance.</div>', {
    md: diffMarkdown(d), actions: '<button class="btn btn-primary" data-do="show">Ver no canvas</button>',
    on: { click: e => {
      if (e.target.dataset.do !== 'show') return;
      const a = parseAnalysis(after);
      if (open(autoGroup(markChanges(analysisToDesign(a, touchedSelection(a, d)), d)), 'Versão nova no canvas, com selos no que mudou.')) closeReport();
    } },
  });
}

export const closeLabMenu = () => { $('lab-menu').hidden = true; $('btn-lab').setAttribute('aria-expanded', 'false'); };
function toggleLab() { const open = $('lab-menu').hidden; $('lab-menu').hidden = !open; $('btn-lab').setAttribute('aria-expanded', open); if (open) $('lab-menu').querySelector('button').focus(); }

export function initLab() {
  document.addEventListener('pointerdown', e => { if (!e.target.closest('#lab-menu, #btn-lab')) closeLabMenu(); });
  $('lab-menu').addEventListener('click', closeLabMenu);
  for (const type of ['click', 'change']) $('report-overlay').addEventListener(type, e => handlers[type]?.(e));
  $('report-overlay').addEventListener('submit', e => { e.preventDefault(); handlers.submit?.(e); });
}
export const labActions = {
  showFailures, showMeasure, showCompare, closeReport, toggleLab,
  reportCopy: () => navigator.clipboard.writeText(markdown).then(() => toast('Relatório copiado.'), () => toast('O navegador não permitiu copiar. Use Baixar.')),
  reportSave: () => download(fileName, markdown, 'text/markdown'),
};
