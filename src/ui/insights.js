// Janelas de confiança, cenários e documento de arquitetura.
import { PRINCIPLES } from '../components/tips.js';
import { loadDesign, select, serialize } from '../design.js';
import { allHints, hintsMarkdown } from '../lab/hints.js';
import { fixesFor, money } from '../lab/advise.js';
import { amount, confidence, confidenceMarkdown, confidenceSentence, informValue, span } from '../lab/confidence.js';
import { architectureDoc } from '../lab/document.js';
import { ORIGINS } from '../lab/origin.js';
import { addScenario, compareScenarios, versusMarkdown, versusSentence } from '../lab/versus.js';
import { emit, state } from '../state.js';
import { closeExport } from '../export/modal.js';
import { $, esc, formatInt, formatMoney, formatMs, formatNum, toast } from './dom.js';
import { centerOn } from './canvas.js';
import { reveal } from './groups.js';
import { closeReport, show, table } from './lab.js';
import { open } from './library.js';
import { stopSim } from './simulation.js';
import { later } from './studies.js';

const pct = v => v.toFixed(1).replace('.', ',') + '%', rate = v => (v === null ? 'sem limite' : `${v < 10 ? (+v.toPrecision(2)).toLocaleString('pt-BR') : formatInt(v)}/s`);
const attempt = f => { try { return f(); } catch (e) { toast(`Não foi possível: ${e.message}.`); return null; } };

// ── Confiança ──
const bar = s => `<div class="origin-bar" role="img" aria-label="${Object.keys(ORIGINS).filter(k => s[k] >= 0.5).map(k => `${ORIGINS[k]} ${Math.round(s[k])}%`).join(', ')}">${Object.keys(ORIGINS).filter(k => s[k] >= 0.5).map(k => `<i class="${k}" style="width:${s[k]}%"></i>`).join('')}</div>`;
export const showConfidence = () => later('🎯 Confiança dos números', design => {
  const r = confidence(design);
  const rows = r.assumptions.slice(0, 15).map(a => `<tr><td class="wrap"><b>${esc(a.label)}</b><div class="hint">${esc(a.how)}</div>${a.sql ? `<details class="hint"><summary>Consulta pronta (SQL Server)</summary><code>${esc(a.sql)}</code></details>` : ''}</td><td>${Math.round(a.share)}%<div class="cap-bar"><i style="width:${Math.max(1, a.share)}%"></i></div></td><td>${amount(a, a.value)}<div class="hint">testado de ${span(a)}</div></td><td>${formatMs(a.p99[0])} a ${formatMs(a.p99[1])}<div class="hint">gargalo: ${Math.round(a.load[0])}% a ${Math.round(a.load[1])}%</div></td>
    <td><span class="inform"><input class="config-input" type="number" min="0" step="any" placeholder="valor real" data-inform="${esc(a.id)}" aria-label="Valor real de ${esc(a.label)}"><button class="tool-btn" data-do="inform">Usar</button></span></td></tr>`);
  const ends = r.endpoints.slice(0, 40).map(e => `<tr><td class="wrap"><b>${esc(e.name)}</b></td><td>${formatMs(e.p99)}</td><td>${bar(e.share)}</td><td>${Math.round(e.share.suposto)}%</td></tr>`);
  const legend = `<div class="origin-legend">${Object.entries(ORIGINS).map(([k, l]) => `<span><i class="${k}"></i>${l} ${Math.round(r.total[k])}%</span>`).join('')}</div>`;
  show('🎯 Confiança dos números', `P99 simulado de ${formatMs(r.p99)}. Mudando uma suposição por vez, vai de ${formatMs(r.range[0])} a ${formatMs(r.range[1])}.${r.rps < r.asked ? ` Testado com ${rate(r.rps)}, porque o sistema não aguenta ${rate(r.asked)}.` : ''}`, `<p class="headline">${esc(confidenceSentence(r))}</p>${bar(r.total)}${legend}${r.loadAssumed ? '<p class="warn-note">⚠ Sem repositório de testes de carga, a carga total e o peso de cada endpoint também são suposições.</p>' : ''}
    ${rows.length ? `<h3>O que medir primeiro</h3>${table(['Suposição', 'Peso', 'Usado hoje', 'P99 na faixa', 'Informar'], rows)}` : ''}${ends.length ? `<h3>De onde vem a latência</h3>${table(['Entrada', 'P99', 'Origem', 'Suposto'], ends)}` : ''}<p class="hint">Cada suposição é testada sozinha; efeitos combinados podem ser maiores. ${r.skipped ? `Outras ${r.skipped}, de menor peso, não foram testadas.` : ''}</p>`, {
    md: confidenceMarkdown(state.title, r),
    on: { click: e => {
      if (e.target.dataset.do !== 'inform') return;
      const input = e.target.parentElement.querySelector('input'); if (input.value === '') return toast('Digite o valor real.');
      const next = attempt(() => informValue(serialize(), input.dataset.inform, input.value)); if (!next) return;
      stopSim(); loadDesign(next); showConfidence(); toast('Valor informado. Ctrl+Z desfaz.');
    } },
  });
});

// ── Cenários ──
const nameNow = () => { for (let i = state.scenarios.length + 1; ; i++) if (!state.scenarios.some(s => s.name === `Cenário ${i}`)) return state.scenarios.length ? `Cenário ${i}` : 'Hoje'; };
export const showScenarios = () => later('⚖ Comparar cenários', design => {
  const { scenarios, ...now } = design, saved = scenarios || [], plain = d => JSON.stringify([d.nodes.map(n => [n.id, n.type, n.config]), d.edges.map(e => [e.from, e.to, e.ratio, e.traffic, e.async]), d.load]);
  const current = saved.find(s => plain(s.design) === plain(now)), items = current || !saved.length ? saved : [...saved, { name: 'Canvas agora (não salvo)', design: now, unsaved: true }];
  const r = items.length > 1 ? compareScenarios(items) : null, base = r?.rows[0], cls = (v, b, less = true, floor = 0) => (Math.abs(v - b) <= Math.max(Math.abs(b) * 0.03, floor) || v === b ? '' : (v < b) === less ? 'better' : 'worse');
  const buttons = s => (s.unsaved ? '' : `<button class="tool-btn" data-open="${esc(s.name)}">Abrir</button> <button class="tool-btn" data-drop="${esc(s.name)}" aria-label="Excluir ${esc(s.name)}">✕</button>`);
  const rows = items.map((s, i) => { const x = r?.rows[i]; return `<tr${x && r.pick === x.name ? ' class="picked"' : ''}><td class="wrap"><b>${esc(s.name)}</b>${s === current ? ' <span class="hint-inline">(no canvas)</span>' : ''}${x ? `<div class="hint">${i ? esc(x.changes.slice(0, 5).join('; ') || 'igual à referência') + (x.changes.length > 5 ? ` e mais ${x.changes.length - 5}` : '') : 'referência'}</div>` : ''}</td>${x ? `<td class="${cls(x.p99, base.p99)}">${formatMs(x.p99)}</td><td class="${cls(x.errorPct, base.errorPct, true, 0.1)}">${pct(x.errorPct)}</td><td class="${cls(x.max ?? 1e12, base.max ?? 1e12, false)}">${rate(x.max)}</td><td class="${cls(x.cost, base.cost)}">${formatMoney(x.cost)}${i ? `<div class="hint">${money(x.cost - base.cost)}</div>` : ''}</td><td>${x.ok ? '✓ atende' : '✗ não atende'}<div class="hint">${esc(x.bottleneck ?? '')}</div></td>` : ''}<td class="nowrap">${buttons(s)}</td></tr>`; });
  show('⚖ Comparar cenários', r ? `Todos com ${rate(r.rps)}${r.rps < r.asked ? `, porque o primeiro não aguenta ${rate(r.asked)}` : ''}, e meta de P99 de ${formatMs(r.slo.p99)}. Valores simulados.` : 'Salve o design atual, mude o canvas e salve de novo para comparar lado a lado.', `${r ? `<p class="headline">${esc(versusSentence(r))}</p>` : ''}
    <form class="inline-form" data-form="scenario"><input class="text-input" name="name" maxlength="60" value="${esc(nameNow())}" aria-label="Nome do cenário"><button class="btn btn-primary">Salvar o canvas como cenário</button></form>
    ${rows.length ? table(r ? ['Cenário', 'P99', 'Erro', 'Capacidade', 'Custo/mês', 'Meta e gargalo', ''] : ['Cenário', ''], rows) : ''}<p class="hint">Os cenários vão junto com o design: salve na Biblioteca ou em JSON para não perdê-los ao fechar a página. Para criar vários de uma vez, use 🛠 Sugestões de correção → “Comparar as marcadas”.</p>`, {
    md: r ? versusMarkdown(state.title, r) : null, file: 'cenarios.md',
    on: {
      submit: e => { const list = attempt(() => addScenario(state.scenarios, e.target.elements.name.value, serialize())); if (list) { state.scenarios = list; emit('design'); showScenarios(); } },
      click: e => {
        const { open: name, drop } = e.target.dataset;
        if (drop !== undefined) { state.scenarios = state.scenarios.filter(s => s.name !== drop); emit('design'); showScenarios(); toast('Cenário excluído. Ctrl+Z desfaz.'); }
        if (name !== undefined) { const s = state.scenarios.find(x => x.name === name); if (open({ ...s.design, scenarios: state.scenarios, decisions: state.decisions }, `Cenário “${name}” no canvas.${current ? '' : ' O anterior não estava salvo como cenário.'}`)) closeReport(); }
      },
    },
  });
});

// ── Dicas ──
export function showHints() {
  const design = serialize(), list = allHints(design);
  const card = h => `<div class="tip ${h.level}"><span aria-hidden="true">${h.level === 'atencao' ? '⚠️' : '💡'}</span><span>${esc(h.text)}<br>${h.nodes.slice(0, 8).map(n => `<button class="tool-btn" data-goto="${n.id}">${esc(n.name)}</button>`).join(' ')}${h.nodes.length > 8 ? ` e mais ${h.nodes.length - 8}` : ''}</span></div>`;
  show('💡 Dicas de system design', 'Regras gerais aplicadas a este desenho. São pontos para pensar, não erros confirmados.', `${design.nodes.length ? `<h3>Neste desenho</h3>${list.map(card).join('') || '<p class="about">Nenhum ponto de atenção pelas regras conhecidas.</p>'}` : ''}<h3>Princípios</h3>${PRINCIPLES.map(([t, d]) => `<div class="tip"><span aria-hidden="true">🧭</span><span><b>${esc(t)}.</b> ${esc(d)}</span></div>`).join('')}<p class="hint">Selecione um componente no canvas para ver as dicas dele no painel da direita.</p>`, {
    md: hintsMarkdown(state.title, list), file: 'dicas.md',
    on: { click: e => { const id = +e.target.dataset.goto; if (id) { closeReport(); reveal(id); select({ kind: 'comp', id }); centerOn(id); } } },
  });
}

// ── Documento ──
export const showDocument = () => {
  const diagram = $('doc-diagram').value; closeExport();
  later('📄 Documento de arquitetura', design => {
    const md = architectureDoc(design, { diagram, fixes: fixesFor }), list = state.decisions.map((d, i) => `<div class="link-row"><span><b>${esc(d.title)}</b>${d.why ? `<br>${esc(d.why)}` : ''}</span><button class="tool-btn" data-undecide="${i}" aria-label="Remover ${esc(d.title)}">✕</button></div>`).join('');
    const change = next => { state.decisions = next; emit('design'); $('doc-diagram').value = diagram; showDocument(); };
    show('📄 Documento de arquitetura', 'Diagrama em Mermaid, metas, premissas, riscos e decisões. Não leva código nem SQL, mas cita nomes de tabelas e arquivos.', `<h3>Decisões</h3>${list}<form class="inline-form" data-form="decision"><input class="text-input" name="title" maxlength="160" placeholder="Decisão (ex.: publicar eventos com outbox)" aria-label="Decisão" required><input class="text-input" name="why" maxlength="2000" placeholder="Por quê" aria-label="Motivo"><button class="btn btn-ghost">Acrescentar</button></form><h3>Prévia</h3><pre class="code tall">${esc(md)}</pre>`, {
      md, file: 'arquitetura.md',
      on: { submit: e => { const { title, why } = e.target.elements; if (title.value.trim()) change([...state.decisions, { title: title.value.trim(), why: why.value.trim(), date: new Date().toLocaleDateString('pt-BR') }]); }, click: e => { const i = e.target.dataset.undecide; if (i !== undefined) change(state.decisions.filter((_, k) => k !== +i)); } },
    });
  });
};
export const insightActions = { showConfidence, showScenarios, showHints, showDocument };
