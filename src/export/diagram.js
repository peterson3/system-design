// Desenha o diagrama em um <canvas>, sem capturar o DOM.
import { COMP_DEFS } from '../components/index.js';
import { state } from '../state.js';
import { ENTRY_COLORS, isLight, palette, viewMode } from '../ui/appearance.js';
import { blockLook, bounds, edgeCurve, isAsync, labelOf, nodeBox, pointAt, shownEdges, view, visibleNodes } from '../ui/canvas.js';
import { $, compIcon, formatMs, formatNum } from '../ui/dom.js';
import { VIEWS, arrowHead, center } from '../ui/projection.js';
import { activeBalls } from '../ui/requests.js';

// bg: 'theme' (tema atual), cor ou 'transparent'. O desenho segue a visão escolhida no canvas.
// region: 'all' (diagrama inteiro) ou 'view' (área visível).
export function renderDiagram({ scale = 1, bg = 'theme', region = 'all', requests = false } = {}) {
  const area = $('canvas');
  const box = region === 'view'
    ? { x: -view.x / view.z, y: -view.y / view.z, w: area.clientWidth / view.z, h: area.clientHeight / view.z }
    : bounds(40);
  const zoom = region === 'view' ? view.z * scale : scale;
  const cvs = document.createElement('canvas');
  cvs.width = Math.round(box.w * zoom);
  cvs.height = Math.round(box.h * zoom);
  const ctx = cvs.getContext('2d');
  ctx.scale(zoom, zoom);
  ctx.translate(-box.x, -box.y);

  const light = bg === '#ffffff' || (bg !== '#0a0c10' && isLight()), pal = palette(light), mode = viewMode();
  if (bg !== 'transparent') { ctx.fillStyle = bg === 'theme' ? pal.bg : bg; ctx.fillRect(box.x, box.y, box.w, box.h); }

  const line = state.running ? pal.live : pal.edge;
  ctx.lineWidth = 2;
  for (const link of shownEdges()) {
    const e = link.edge;
    const p = edgeCurve(e.id);
    if (!p) continue;
    ctx.strokeStyle = ctx.fillStyle = line;
    ctx.setLineDash(isAsync(e) ? [3, 5] : []);
    ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.bezierCurveTo(...p.slice(2)); ctx.stroke();
    ctx.setLineDash([]);
    ctx.beginPath(); arrowHead(mode, p, 9).forEach(q => ctx.lineTo(...q)); ctx.closePath(); ctx.fill();
    const label = labelOf(link), [mx, my] = pointAt(p, 0.5);
    if (label) { ctx.font = 'bold 9px monospace'; ctx.textAlign = 'center'; ctx.fillStyle = pal.label; ctx.fillText(label, mx, my - 5); ctx.textAlign = 'left'; }
  }

  const label = c => (state.running && c.metrics ? `${formatNum(c.metrics.rps)} rps · ${formatMs(c.metrics.latency)}` : c.el.querySelector('.pc-sub').textContent);
  const entryLabel = state.running ? $('entry-rps').textContent : '';
  if (mode === 'flat') {
    const en = nodeBox(state.entry);
    drawCard(ctx, pal, en, ENTRY_COLORS, ENTRY_COLORS.border, '🌍', 'Internet', entryLabel, null);
    for (const c of visibleNodes()) {
      const def = COMP_DEFS[c.type], cls = c.el.classList;
      drawCard(ctx, pal, nodeBox(c), def, cls.contains('overloaded') || c.config.health === 'down' ? pal.danger : cls.contains('warning') ? pal.warn : def.border, compIcon(c), c.name, label(c), state.running && c.metrics ? c.metrics.load : null);
    }
  } else {
    const depth = n => center(mode, n)[1];
    for (const n of [state.entry, ...visibleNodes()].sort((a, b) => depth(a) - depth(b))) drawBlock(ctx, pal, mode, n, n.id === 0 ? entryLabel : label(n), bg === 'theme' ? pal.bg : bg);
  }

  if (requests) for (const b of activeBalls()) {
    ctx.beginPath(); ctx.arc(b.x, b.y, 3, 0, Math.PI * 2);
    ctx.fillStyle = ctx.shadowColor = pal[b.kind]; ctx.shadowBlur = 6 * zoom; ctx.fill(); ctx.shadowBlur = 0;
  }

  ctx.fillStyle = pal.mark;
  ctx.font = 'bold 11px monospace';
  ctx.fillText('SysDesign.sim', box.x + box.w - 100, box.y + box.h - 10);
  return cvs;
}

function fitText(ctx, text, max) {
  if (ctx.measureText(text).width <= max) return text;
  while (text && ctx.measureText(text + '…').width > max) text = text.slice(0, -1);
  return text + '…';
}

function drawBlock(ctx, pal, mode, n, sub, halo) {
  const [cx, cy] = center(mode, n), b = blockLook(n, pal), { svg } = VIEWS[mode];
  ctx.save();
  ctx.translate(cx, cy);
  ctx.lineWidth = 1; ctx.lineJoin = 'round';
  for (const f of b.faces) {
    const path = new Path2D(f.d);
    ctx.fillStyle = b.fill[f.face]; ctx.fill(path);
    if (f.face !== 'shadow') { ctx.strokeStyle = b.line; ctx.stroke(path); }
  }
  ctx.textAlign = 'center';
  ctx.font = '26px serif'; ctx.fillStyle = pal.text;
  ctx.fillText(n.id === 0 ? '🌍' : compIcon(n), 0, -b.height + 9);
  const y = svg.h - svg.floor;
  const text = (t, dy) => { if (halo !== 'transparent') { ctx.strokeStyle = halo; ctx.lineWidth = 4; ctx.strokeText(t, 0, dy); } ctx.fillText(t, 0, dy); };
  ctx.font = 'bold 10px monospace'; text(fitText(ctx, n.id === 0 ? 'Internet' : n.name, 128), y + 12);
  ctx.font = '9px monospace'; ctx.fillStyle = pal.text2; text(sub, y + 24);
  ctx.restore();
}

function drawCard(ctx, pal, { x, y, w, h }, def, border, icon, name, rpsLabel, load) {
  const bg = pal.card(def);
  // Shadow glow
  if (border !== '#1e3a5f') {
    ctx.shadowColor = border + '66';
    ctx.shadowBlur = 12;
  }
  // Card bg
  roundRect(ctx, x, y, w, h, 10);
  ctx.fillStyle = bg;
  ctx.fill();
  ctx.strokeStyle = border;
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.shadowBlur = 0;

  // Icon box
  roundRect(ctx, x+10, y+10, 28, 28, 6);
  ctx.fillStyle = bg;
  ctx.fill();
  ctx.font = '15px serif';
  ctx.fillStyle = '#fff';
  ctx.fillText(icon, x+14, y+28);

  // Name
  ctx.font = 'bold 11px monospace';
  ctx.fillStyle = pal.text;
  ctx.fillText(fitText(ctx, name, w - 52), x+44, y+22);

  // RPS label
  if (rpsLabel !== null && rpsLabel !== undefined) {
    ctx.font = '9px monospace';
    ctx.fillStyle = pal.text2;
    ctx.fillText(rpsLabel, x+44, y+34);
  }

  // Load bar
  if (load !== null && load !== undefined && load > 0) {
    const barY = y + h - 8;
    const barW = w - 16;
    ctx.fillStyle = pal.track;
    roundRect(ctx, x+8, barY, barW, 3, 2);
    ctx.fill();
    const fillCol = load < 60 ? pal.ok : load < 85 ? pal.warn : pal.danger;
    ctx.fillStyle = fillCol;
    roundRect(ctx, x+8, barY, barW * Math.min(load/100, 1), 3, 2);
    ctx.fill();
  }

}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x+r, y);
  ctx.lineTo(x+w-r, y);
  ctx.quadraticCurveTo(x+w, y, x+w, y+r);
  ctx.lineTo(x+w, y+h-r);
  ctx.quadraticCurveTo(x+w, y+h, x+w-r, y+h);
  ctx.lineTo(x+r, y+h);
  ctx.quadraticCurveTo(x, y+h, x, y+h-r);
  ctx.lineTo(x, y+r);
  ctx.quadraticCurveTo(x, y, x+r, y);
  ctx.closePath();
}
