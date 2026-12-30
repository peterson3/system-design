import { COMP_DEFS } from '../components/index.js';

export const $ = id => document.getElementById(id);
export const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export function formatNum(n) {
  if (n >= 1e8) return '∞';
  if (n >= 1e6) return (n / 1e6).toFixed(n < 1e7 ? 1 : 0).replace('.', ',') + 'M';
  if (n >= 1e4) return (n / 1e3).toFixed(0) + 'k';
  if (n >= 1e3) return (n / 1e3).toFixed(1).replace('.', ',').replace(',0', '') + 'k';
  return n >= 10 || Number.isInteger(n) ? n.toFixed(0) : n.toFixed(1).replace('.', ',');
}
export const formatInt = n => Math.round(n).toLocaleString('pt-BR');
export function formatMs(ms) {
  if (ms >= 60000) return (ms / 60000).toFixed(1).replace('.', ',') + 'min';
  if (ms >= 10000) return (ms / 1000).toFixed(1).replace('.', ',') + 's';
  return (ms < 10 ? ms.toFixed(1).replace('.', ',').replace(',0', '') : ms.toFixed(0)) + 'ms';
}
export const formatMoney = v => 'US$ ' + formatInt(v);

export const compIcon = comp => COMP_DEFS[comp.type].icon;

let timer;
export function toast(text, action) {
  $('toast-text').textContent = text;
  const btn = $('toast-action');
  btn.hidden = !action;
  if (action) { btn.textContent = action.label; btn.onclick = () => { $('toast').classList.remove('visible'); action.run(); }; }
  $('toast').classList.add('visible');
  clearTimeout(timer);
  timer = setTimeout(() => $('toast').classList.remove('visible'), action ? 8000 : 3000);
}

export function download(name, content, type) {
  const a = document.createElement('a');
  const url = URL.createObjectURL(content instanceof Blob ? content : new Blob([content], { type }));
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
