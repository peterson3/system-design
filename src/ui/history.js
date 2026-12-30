// Desfazer e refazer: guarda uma cópia do design a cada mudança.
import { loadDesign, select, serialize } from '../design.js';
import { compById, on, state } from '../state.js';
import { $, toast } from './dom.js';

const WAIT = 350, MAX = 100, MAX_CHARS = 3e7; // mudanças seguidas (arrastar, digitar) viram um passo só
// os cenários podem ser grandes e nunca são alterados no lugar: basta guardar a referência
const snapshot = () => { const { scenarios, ...rest } = serialize(); return { text: JSON.stringify(rest), scenarios }; };
let past = [], future = [], now = { text: '' }, timer = null, applying = false;

function buttons() {
  $('btn-undo').disabled = !past.length && !timer; $('btn-redo').disabled = !future.length;
}
function commit() {
  clearTimeout(timer); timer = null;
  const next = snapshot();
  if (next.text !== now.text || next.scenarios !== now.scenarios) {
    past.push(now); future = []; now = next;
    let size = past.reduce((s, x) => s + x.text.length, 0);
    while (past.length > MAX || (size > MAX_CHARS && past.length > 1)) size -= past.shift().text.length;
  }
  buttons();
}
function changed() { if (applying) return; clearTimeout(timer); timer = setTimeout(commit, WAIT); buttons(); }

function go(from, to, empty) {
  if (timer) commit();
  if (!from.length) return toast(empty);
  const kept = state.selected;
  to.push(now); now = from.pop();
  applying = true;
  try { loadDesign({ ...JSON.parse(now.text), scenarios: now.scenarios }); } finally { applying = false; }
  now = snapshot();
  if (kept?.kind === 'comp' && compById(kept.id)) select(kept);
  buttons();
}
const undo = () => go(past, future, 'Nada para desfazer.'), redo = () => go(future, past, 'Nada para refazer.');
export const historyActions = { undo, redo };

export function initHistory() {
  now = snapshot();
  ['graph', 'moved', 'load', 'design'].forEach(e => on(e, changed));
  document.addEventListener('keydown', e => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || !e.key) return;
    const key = e.key.toLowerCase(), action = key === 'z' ? (e.shiftKey ? redo : undo) : key === 'y' ? redo : null;
    // em campo de texto, o Ctrl+Z é do próprio campo
    if (!action || e.target.closest?.('textarea, input:not([type=range]):not([type=checkbox])') || $('report-overlay').style.display === 'flex') return;
    e.preventDefault(); action();
  });
  buttons();
}
