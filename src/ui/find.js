// Busca no canvas: nome, tipo, tabela, arquivo ou problema. Atalhos: Ctrl+F e /.
import { COMP_DEFS } from '../components/index.js';
import { select } from '../design.js';
import { searchNodes } from '../lab/path.js';
import { on, state } from '../state.js';
import { centerOn } from './canvas.js';
import { $, compIcon, esc } from './dom.js';
import { reveal } from './groups.js';

let hits = [], at = 0;
const close = () => { $('find-list').hidden = true; $('find-input').setAttribute('aria-expanded', 'false'); };
function render() {
  const q = $('find-input').value.trim(), box = $('find-list');
  hits = searchNodes(state.components, q, n => COMP_DEFS[n.type].label); at = Math.min(at, Math.max(0, hits.length - 1));
  box.hidden = !q; $('find-input').setAttribute('aria-expanded', String(!!q));
  box.innerHTML = hits.map(({ node: n, why }, i) => `<button role="option" id="find-${i}" data-find="${i}" aria-selected="${i === at}" tabindex="-1"><span>${esc(compIcon(n))}</span><span><b>${esc(n.name)}</b><small>${esc([COMP_DEFS[n.type].label, n.repo, why === 'tabela' ? (n.tables || []).join(', ') : why === 'arquivo' ? n.source : why === 'problema' ? 'tem problema com esse texto' : ''].filter(Boolean).join(' · '))}</small></span></button>`).join('') || '<div class="empty-note">Nada encontrado no canvas.</div>';
  hits.length ? $('find-input').setAttribute('aria-activedescendant', `find-${at}`) : $('find-input').removeAttribute('aria-activedescendant');
  box.querySelector('[aria-selected=true]')?.scrollIntoView?.({ block: 'nearest' });
}
function go(i) {
  const n = hits[i]?.node; if (!n) return;
  reveal(n.id); select({ kind: 'comp', id: n.id }); centerOn(n.id); close();
}
export function initFind() {
  const input = $('find-input');
  input.addEventListener('input', () => { at = 0; render(); });
  input.addEventListener('focus', () => { if (input.value) { input.select(); render(); } });
  input.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (hits.length) { at = (at + (e.key === 'ArrowDown' ? 1 : hits.length - 1)) % hits.length; render(); } }
    else if (e.key === 'Enter') { e.preventDefault(); go(at); }
    else if (e.key === 'Escape') { e.stopPropagation(); input.value = ''; close(); input.blur(); }
  });
  $('canvas-find').addEventListener('pointerdown', e => e.stopPropagation()); // não desloca o canvas
  $('find-list').addEventListener('click', e => { const b = e.target.closest('[data-find]'); if (b) go(+b.dataset.find); });
  document.addEventListener('pointerdown', e => { if (!e.target.closest('#canvas-find')) close(); });
  document.addEventListener('keydown', e => {
    if (!e.key || e.altKey || e.target.closest?.('input, textarea, select')) return;
    const wanted = (e.ctrlKey || e.metaKey) ? e.key.toLowerCase() === 'f' : e.key === '/';
    if (!wanted || !state.components.length || [...document.querySelectorAll('.export-modal-overlay')].some(o => o.style.display !== 'none')) return;
    e.preventDefault(); input.focus();
  });
  on('graph', () => { $('canvas-find').hidden = !state.components.length; if (!$('find-list').hidden) render(); });
}
