// Animação das requisições percorrendo as conexões. É uma amostra visual: a
// quantidade de bolinhas cresce com o log do RPS para não travar o navegador.
import { compById, on, state } from '../state.js';
import { $ } from './dom.js';
import { edgeCurve, outOfFocus, pointAt } from './canvas.js';

const MAX = 160, COLOR = { r: 'var(--read)', w: 'var(--write)', fail: 'var(--danger)' };
let balls = [], raf = null, last = 0, debt = 0;
export const activeBalls = () => balls;

function send(edge, kind, depth) {
  if (balls.length >= MAX) return;
  if (!edgeCurve(edge.id)) { if (depth < 8) leave(edge.to, kind, depth + 1); return; } // dentro de um grupo recolhido: segue até sair dele
  const el = document.createElement('div');
  el.className = `req-ball${outOfFocus(edge.id) ? ' dim' : ''}`;
  el.style.background = COLOR[kind]; el.style.boxShadow = `0 0 6px ${COLOR[kind]}`;
  const [x, y] = edgeCurve(edge.id);
  el.style.transform = `translate(${x - 3}px,${y - 3}px)`;
  $('world').appendChild(el);
  balls.push({ edge, kind, el, t: 0, speed: 1.3 + Math.random() * 0.6, x, y });
}

// Segue pelas saídas do nó, com a mesma probabilidade usada pelo motor.
function leave(id, kind, depth = 0) {
  for (const e of state.edges) if (e.from === id && Math.random() < Math.min(1, (kind === 'r' ? e.pr : e.pw) || 0)) send(e, kind, depth);
}

function pop(x, y, color) {
  const el = document.createElement('div');
  el.className = 'pop';
  el.style.cssText = `left:${x - 8}px;top:${y - 8}px;width:16px;height:16px;background:${color}`;
  $('world').appendChild(el);
  setTimeout(() => el.remove(), 500);
}

function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  debt += dt * Math.min(45, 4 + 8 * Math.log10(state.load.rps)) * (state.burstMode ? 2.5 : 1);
  while (debt >= 1) { debt--; leave(0, Math.random() * 100 < state.load.readPct ? 'r' : 'w'); }
  const arrived = [];
  balls = balls.filter(b => {
    b.t += dt * b.speed;
    const curve = edgeCurve(b.edge.id);
    if (!curve) { b.el.remove(); return false; }
    [b.x, b.y] = pointAt(curve, Math.min(b.t, 1));
    b.el.style.transform = `translate(${b.x - 3}px,${b.y - 3}px)`;
    if (b.t < 1) return true;
    b.el.remove(); arrived.push(b);
    return false;
  });
  for (const b of arrived) {
    const node = compById(b.edge.to);
    if (!node) continue;
    if (Math.random() < (node.metrics?.errors || 0)) pop(b.x, b.y, COLOR.fail);
    else leave(node.id, node.metrics?.emit || b.kind);
  }
  raf = requestAnimationFrame(frame);
}

export function initRequests() {
  on('run', () => {
    cancelAnimationFrame(raf);
    balls.forEach(b => b.el.remove());
    balls = []; debt = 0;
    if (state.running) { last = performance.now(); raf = requestAnimationFrame(frame); }
  });
}
