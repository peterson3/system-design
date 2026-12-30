// Janelas de capacidade, correções, k6, janela do Control-M e locks.
import { parseAnalysis } from '../analysis/index.js';
import { serialize } from '../design.js';
import { adviceMarkdown, advise, applyFixes, fixesFor, money } from '../lab/advise.js';
import { capacityMarkdown, capacityReport, capacitySentence } from '../lab/capacity.js';
import { CURVES, canMove, clock, conflictText, dayMarkdown, dayReport, dayVerdict, jobText, minutesOf, schedule } from '../lab/day.js';
import { k6Script, routes } from '../lab/k6.js';
import { analysisLockNodes, lockMap, lockNodes, locksMarkdown } from '../lab/locks.js';
import { emit, state } from '../state.js';
import { loadedAnalyses } from './analysis.js';
import { dayChart, hoverDay } from './day-chart.js';
import { $, download, esc, formatInt, formatMs, formatNum, toast } from './dom.js';
import { closeReport, show, table } from './lab.js';
import { proposalFor, proposalMarkdown } from '../lab/proposal.js';
import { scenariosFrom } from '../lab/versus.js';
import { showScenarios } from './insights.js';
import { open } from './library.js';

const EMPTY = 'Adicione componentes ou abra um exemplo da Biblioteca.';
const pct = v => v.toFixed(1).replace('.', ',') + '%', rate = v => (v === null ? 'sem limite' : `${v < 10 ? (+v.toPrecision(2)).toLocaleString('pt-BR') : formatInt(v)}/s`);
// mostra "Simulando…" antes de ocupar a página com o cálculo
export function later(title, work) {
  if (!state.components.length) return toast(EMPTY);
  show(title, '', '<div class="empty-note">Simulando…</div>');
  setTimeout(() => { try { work(serialize()); } catch (e) { closeReport(); toast(`Não foi possível: ${e.message}.`); } }, 30);
}
const replace = (design, message) => { if (open(design, message)) closeReport(); };

// ── Capacidade máxima ──
const showCapacity = () => later('📈 Capacidade máxima', design => {
  const r = capacityReport(design, { fixes: fixesFor }), changed = r.steps.some(s => s.fix), top = Math.max(...r.steps.map(s => s.max ?? 0), 1e-9);
  const slack = r.max === null || r.max === 0 ? '' : r.slack >= 1 ? `Folga de ${formatNum(r.slack)}× sobre a carga de hoje (${rate(r.now)}).` : `A carga configurada (${rate(r.now)}) passa do limite.`;
  const rows = r.steps.map((s, i) => `<tr><td><b>${s.max === null ? 'Sem limite encontrado' : rate(s.max)}</b><div class="cap-bar"><i style="width:${s.max === null ? 100 : Math.max(1, s.max / top * 100)}%"></i></div>${i ? '' : '<div class="hint">como está hoje</div>'}</td><td class="wrap">${s.node ? `<b>${esc(s.node)}</b><div class="hint">${esc(s.why)}</div>` : '—'}</td><td class="wrap">${s.fix ? `${esc(s.fix)}<div class="hint">${money(s.cost)}</div>` : '—'}</td></tr>`);
  show('📈 Capacidade máxima', slack, `<p class="headline">${esc(capacitySentence(r))}</p>${r.slo.relaxed ? `<p class="warn-note">⚠ A meta configurada não é cumprida nem com pouca carga. A busca usou P99 de ${formatMs(r.slo.p99)} e ${pct(r.slo.maxErr)} de erro.</p>` : ''}${table(['Aguenta', 'Quem cede primeiro', 'Correção que leva à próxima linha'], rows)}`, {
    md: capacityMarkdown(state.title, r), actions: changed ? '<button class="btn btn-primary" data-do="apply">Aplicar as correções no canvas</button>' : '',
    on: { click: e => { if (e.target.dataset.do === 'apply') replace({ ...r.design, auto: false }, 'Correções aplicadas.'); } },
  });
});

// ── Sugestões de correção ──
const showAdvice = () => later('🛠 Sugestões de correção', design => {
  const r = advise(design), b = r.base, cls = (now, before, less = true, floor = 0) => (Math.abs(now - before) < Math.max(before * 0.03, floor) ? '' : (now < before) === less ? 'better' : 'worse');
  const rows = r.rows.map(x => `<tr><td><label class="pick"><input type="checkbox" value="${esc(x.id)}" ${r.combo?.ids.includes(x.id) ? 'checked' : ''}><span><b>${esc(x.label)}</b><span class="hint">${esc(x.note)}</span>${x.endpoint ? `<span class="hint">${esc(x.endpoint.name)}: P99 de ${formatMs(x.endpoint.before)} → ${formatMs(x.endpoint.after)}</span>` : ''}</span></label></td>
    <td class="${cls(x.p99, b.p99)}">${formatMs(x.p99)}</td><td class="${cls(x.errorPct, b.errorPct, true, 0.1)}">${pct(x.errorPct)}</td><td class="${x.max === null ? 'better' : cls(x.max, b.max ?? Infinity, false)}">${rate(x.max)}</td><td>${money(x.cost)}</td><td>${x.effort}</td><td><button class="tool-btn" data-proposal="${esc(x.id)}" title="Onde mexer, esboço de código e o que conferir">📝 Proposta</button></td></tr>`);
  const now = `${b.rps < b.asked ? `O sistema não aguenta ${rate(b.asked)}; a comparação usa ${rate(b.rps)}. ` : ''}Hoje: P99 de ${formatMs(b.p99)}, ${pct(b.errorPct)} de erro, capacidade de ${rate(b.max)}. ${r.tested} correções testadas.`;
  const combo = r.combo ? `<p class="headline">As ${r.combo.ids.length} marcadas, juntas: P99 de ${formatMs(r.combo.p99)}, ${pct(r.combo.errorPct)} de erro, capacidade de ${rate(r.combo.max)}, ${money(r.combo.cost)}.</p>` : '';
  show('🛠 Sugestões de correção', now, rows.length ? combo + table(['Correção', 'P99', 'Erro', 'Capacidade', 'Custo', 'Esforço', ''], rows) : '<div class="empty-note">Nenhuma correção testada traz ganho relevante nesta carga.</div>', {
    md: adviceMarkdown(state.title, r), actions: rows.length ? '<button class="btn btn-ghost" data-do="scenarios" title="Cria um cenário para hoje, um para cada marcada e um com todas">⚖ Comparar as marcadas</button><button class="btn btn-primary" data-do="apply">Aplicar as marcadas</button>' : '',
    on: { change: () => { const p = document.querySelector('#report-body .headline'); if (p) p.textContent = 'Seleção alterada: aplique no canvas para ver o efeito em conjunto.'; }, click: e => {
      if (e.target.dataset.proposal) return showProposal(e.target.dataset.proposal);
      if (e.target.dataset.do === 'scenarios') return keepScenarios(design, r);
      if (e.target.dataset.do !== 'apply') return;
      const ids = [...document.querySelectorAll('#report-body .pick input:checked')].map(i => i.value);
      if (!ids.length) return toast('Marque ao menos uma correção.');
      replace(applyFixes(design, ids), ids.length > 1 ? `${ids.length} correções aplicadas.` : 'Correção aplicada.');
    } },
  });
});

// ── k6 ──
function showK6() {
  if (!state.components.length) return toast(EMPTY);
  const design = serialize(); let text;
  try { text = k6Script(design); } catch (e) { return toast(`Não foi possível: ${e.message}.`); }
  const list = routes(design), writes = list.some(r => r.method !== 'GET');
  show('⚙ Teste de carga k6', `${list.length} rotas, ${rate(Math.round(design.load.rps))}, com os pesos do diagrama.`, `<ol class="about steps"><li>Troque os valores de <code>PARAMS</code> por ids que existem no ambiente${writes ? ' e preencha os corpos marcados com TODO' : ''}.</li><li>Rode <code>k6 run -e BASE_URL=https://seu-ambiente-de-teste carga.js</code>.</li><li>Importe o <code>resumo.json</code> em 📏 Medições: o diagrama é calibrado com ele.</li></ol>${writes ? '<p class="warn-note">⚠ Há rotas que gravam dados. Elas só rodam com -e ALLOW_WRITES=1.</p>' : ''}<pre class="code tall">${esc(text)}</pre>`, {
    actions: '<button class="btn btn-ghost" data-do="copy">📋 Copiar</button><button class="btn btn-primary" data-do="save">⬇ Baixar carga.js</button>',
    on: { click: e => {
      if (e.target.dataset.do === 'save') download('carga.js', text, 'text/javascript');
      if (e.target.dataset.do === 'copy') navigator.clipboard.writeText(text).then(() => toast('Script copiado.'), () => toast('O navegador não permitiu copiar. Use Baixar.'));
    } },
  });
}

// ── Janela do Control-M ──
function renderDay(plan) {
  const design = serialize(), r = dayReport(design, plan);
  const jobs = r.jobs.map(j => `<tr data-job="${j.node}"><td><b>${esc(j.name)}</b>${j.assumed ? '<div class="hint">valores supostos: ajuste ao real</div>' : ''}${jobText(j) ? `<div class="hint">⚠ ${esc(jobText(j))}</div>` : ''}</td>
    <td><input class="config-input" type="time" data-f="start" value="${clock(j.start)}" aria-label="Início de ${esc(j.name)}"></td><td><input class="config-input" type="number" min="1" max="1440" data-f="minutes" value="${j.minutes}" aria-label="Duração prevista de ${esc(j.name)}, em minutos"> min</td>
    <td><input class="config-input" type="number" min="1" data-f="records" value="${j.records}" aria-label="Registros de ${esc(j.name)}"></td><td>${formatInt(j.took)} min</td><td>${canMove(j) ? `<button class="tool-btn" data-move="${j.best.start}">Mover para ${clock(j.best.start)}</button>` : ''}</td></tr>`);
  const curve = `<div class="link-row"><label for="day-curve">Tráfego da API (100% = ${formatNum(design.load.rps)} req/s)</label><select class="config-select" id="day-curve" data-curve>${Object.entries(CURVES).map(([k, c]) => `<option value="${k}" ${k === r.curve ? 'selected' : ''}>${c.label}</option>`).join('')}${r.curve === 'propria' ? '<option value="propria" selected>Curva própria</option>' : ''}</select></div>`;
  const conflicts = r.conflicts.length ? `<ul class="about">${r.conflicts.slice(0, 6).map(c => `<li>${esc(conflictText(c))}</li>`).join('')}</ul>` : '';
  show('🗓 Janela do Control-M', 'Um dia de 24 horas, com os jobs e a API disputando o banco. Valores simulados.', `<p class="headline">${dayVerdict(r)}</p>${dayChart(r, design.load)}${conflicts}${curve}${table(['Job', 'Início', 'Previsto', 'Registros', 'Levou', ''], jobs)}
    <details class="hours"><summary>Valores por hora</summary>${table(['Hora', 'API', ...r.focus.map(f => esc(f.name)), 'P99 da API', 'Jobs'], r.slots.filter(s => s.minute % 60 === 0).map(s => `<tr><td>${clock(s.minute)}</td><td>${formatNum(s.rps)}/s</td>${r.focus.map(f => `<td>${Math.round(s.total[f.id])}%</td>`).join('')}<td>${formatMs(s.p99)}</td><td class="wrap">${esc(s.running.map(id => r.jobs.find(j => j.node === id).name).join(', ')) || '—'}</td></tr>`))}</details>`, {
    md: dayMarkdown(state.title, r),
    on: {
      change: e => {
        const t = e.target, next = { ...plan, jobs: plan.jobs.map(j => ({ ...j })) }, job = next.jobs.find(j => j.node === +t.closest('[data-job]')?.dataset.job);
        if (t.dataset.curve !== undefined) { if (t.value === 'propria') return; next.curve = t.value; next.hours = CURVES[t.value].hours; }
        else if (job) { const v = t.dataset.f === 'start' ? minutesOf(t.value) : Math.round(+t.value); if (v === null || !(v >= (t.dataset.f === 'start' ? 0 : 1))) return renderDay(plan); job[t.dataset.f] = t.dataset.f === 'minutes' ? Math.min(1440, v) : v; delete job.assumed; }
        else return;
        keep(next);
      },
      click: e => { const m = e.target.dataset.move; if (m === undefined) return; const node = +e.target.closest('[data-job]').dataset.job; keep({ ...plan, jobs: plan.jobs.map(j => (j.node === node ? { ...j, start: +m } : j)) }); },
    },
  });
  hoverDay($('report-body'), r);
}
// A agenda fica salva no design; os valores supostos só entram quando alguém mexe neles.
function keep(plan) {
  state.day = { curve: plan.curve, ...(plan.curve === 'propria' ? { hours: plan.hours } : {}), jobs: plan.jobs.filter(j => !j.assumed).map(({ node, start, minutes, records }) => ({ node, start, minutes, records })) };
  emit('design'); renderDay(plan);
}
const showDay = () => {
  if (state.components.length && !schedule(serialize()).jobs.length) return toast('Não há jobs no desenho: adicione um Control-M ou, em Endpoints, marque os jobs do repositório.');
  later('🗓 Janela do Control-M', design => renderDay(schedule(design)));
};

// ── Locks e deadlocks ──
function showLocks() {
  // com o repositório aberto, olha todas as entradas e não só as do canvas
  const all = loadedAnalyses().filter(a => state.repos.some(r => r.name === a.repo)), whole = all.length > 0;
  const m = lockMap(whole ? all.flatMap(a => analysisLockNodes(parseAnalysis(a)).map(n => ({ ...n, id: `${a.repo}|${n.id}`, steps: n.steps.map(s => (s.kind === 'call' ? { ...s, node: `${a.repo}|${s.node}` } : s)) }))) : lockNodes(serialize()));
  if (!m.writers) return toast(state.repos.length ? 'Nenhuma gravação reconhecida. Se a análise é antiga, rode o analisador de novo.' : 'O mapa de locks vem do código: abra um repositório .NET na Biblioteca.');
  const strong = m.risks.filter(r => r.severity === 'alta').length;
  const risks = m.risks.slice(0, 60).map(r => `<div class="finding"><span class="flag ${r.severity}">${r.severity}</span> ${esc(r.message)}<div class="fix">→ ${esc(r.fix)}</div>${[...new Set(r.at)].map(a => `<code>${esc(a)}</code>`).join(' ')}</div>`).join('');
  const rows = m.tables.slice(0, 200).map(t => `<tr><td><b>${esc(t.table)}</b>${state.repos.length > 1 ? `<div class="hint">${esc(t.repo)}</div>` : ''}</td><td>${t.writers.length}</td><td class="wrap">${t.writers.slice(0, 8).map(w => `${esc(w.name)} <span class="hint-inline">${w.ops.join(', ')}${w.loop ? ', em laço' : ''}${w.scan ? ', com varredura' : ''}</span>`).join('<br>')}${t.writers.length > 8 ? `<br>e mais ${t.writers.length - 8}` : ''}</td></tr>`);
  show('🔒 Locks e deadlocks', `${m.writers} ${m.writers > 1 ? 'entradas gravam' : 'entrada grava'} em ${m.tables.length} ${m.tables.length > 1 ? 'tabelas' : 'tabela'}${whole ? ', no repositório inteiro' : ', entre as que estão no canvas'}. Lido do código, sem consultar o banco.`,
    `<p class="headline">${strong ? `${strong} ${strong > 1 ? 'pares gravam' : 'par grava'} as mesmas tabelas em ordem contrária.` : m.risks.length ? 'Nenhuma ordem contrária certa, mas há pontos de atenção.' : 'Nenhum risco de deadlock encontrado.'}</p>${risks}<h3>Quem grava cada tabela</h3>${table(['Tabela', 'Entradas', 'Quem grava'], rows)}<p class="hint">Não são vistos: triggers, procedures sem o texto no repositório e transações abertas fora do código (como um pipeline do MediatR).</p>`, { md: locksMarkdown(state.title, m) });
}

const checkedFixes = () => [...document.querySelectorAll('#report-body .pick input:checked')].map(i => i.value);
function keepScenarios(design, r) {
  const rows = r.rows.filter(x => checkedFixes().includes(x.id)); if (!rows.length) return toast('Marque ao menos uma correção.');
  try { state.scenarios = scenariosFrom(design, rows, state.scenarios); } catch (e) { return toast(`Não foi possível: ${e.message}.`); }
  emit('design'); showScenarios();
}
function showProposal(id) {
  const p = proposalFor(serialize(), id), md = proposalMarkdown(p), list = items => `<ul class="about">${items.map(x => `<li>${esc(x)}</li>`).join('')}</ul>`, code = c => `<h3>${esc(c.title)}</h3><pre class="code">${esc(c.text)}</pre>`, e = p.effect;
  show('📝 Proposta de mudança', p.title, `<p class="headline">${esc(p.what)}</p><p class="warn-note">Esboço para revisão. Nada foi alterado no código nem no banco. Complete os TODO e confira os nomes.</p>${p.first.length ? `<h3>Antes de tudo</h3>${list(p.first)}` : ''}
    ${p.files.length ? `<h3>Onde</h3><p class="about">${p.files.map(f => `<code>${esc(f)}</code>`).join('<br>')}</p>` : p.inConfig ? '<h3>Onde</h3><p class="about">No repositório de configuração ou na infraestrutura.</p>' : ''}${p.before ? code({ title: 'Hoje', text: p.before.text }) : ''}${p.code.map(code).join('')}
    <h3>Efeito simulado</h3><p class="about">P99 de ${formatMs(e.p99[0])} → ${formatMs(e.p99[1])}; capacidade de ${rate(e.max[0])} → ${rate(e.max[1])}.</p><h3>Conferir</h3>${list(p.check)}<h3>Como voltar atrás</h3><pre class="code">${esc(p.undo)}</pre>`, {
    md, file: 'proposta.md', actions: '<button class="btn btn-ghost" data-do="agent" title="Cole no opencode, com o agente system-designer">🤖 Copiar pedido para o agente</button><button class="btn btn-ghost" data-do="back">← Sugestões</button>',
    on: { click: ev => {
      if (ev.target.dataset.do === 'back') showAdvice();
      if (ev.target.dataset.do === 'agent') navigator.clipboard.writeText(`Prepare a mudança "${p.title}"${p.repo ? ` no repositório ${p.repo}` : ''}. Use propose_fix com o id ${p.id}, leia o código e me mostre o diff. Não altere nenhum arquivo antes de eu aprovar.`).then(() => toast('Pedido copiado.'), () => toast('O navegador não permitiu copiar.'));
    } },
  });
}

export const studyActions = { showCapacity, showAdvice, showK6, showDay, showLocks };
