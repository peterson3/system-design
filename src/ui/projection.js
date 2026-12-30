// Projeções do canvas. Os nós guardam sempre a posição 2D; cada visão só muda como ela é desenhada. Sem DOM.
// gap: folga da seta, para a ponta não ficar atrás do bloco na isométrica.
// basis leva um ponto do piso para a tela; stretch afasta as linhas para os blocos não se cobrirem.
const linear = (a, b, c, d) => ({ basis: (x, y) => [a * x + b * y, c * x + d * y], inverse: (x, y) => { const k = a * d - b * c; return [(d * x - b * y) / k, (a * y - c * x) / k]; } });
export const VIEWS = {
  flat: { label: '2D', stretch: 1, ...linear(1, 0, 0, 1) },
  top: { label: '3D de cima', stretch: 2.4, gap: 0, svg: { w: 130, h: 92, floor: 68 }, ...linear(1, 0, 0, 0.5) },
  iso: { label: '3D isométrica', stretch: 1.5, gap: 40, svg: { w: 130, h: 112, floor: 76 }, ...linear(0.8, -0.8, 0.4, 0.4) },
};
export const CARD = { w: 150, h: 98 }, ENTRY = { w: 118, h: 64 };
export const HALF = 38; // metade do lado da base de um bloco

const size = n => (n.id === 0 ? ENTRY : CARD);
export const project = (view, x, y) => VIEWS[view].basis(x, y * VIEWS[view].stretch);
export const unproject = (view, x, y) => { const [px, py] = VIEWS[view].inverse(x, y); return [px, py / VIEWS[view].stretch]; };
// centro do nó no piso, já com o espaçamento da visão
const floor = (view, n) => [n.x + size(n).w / 2, (n.y + size(n).h / 2) * VIEWS[view].stretch];
export const center = (view, n) => VIEWS[view].basis(...floor(view, n));

const curve = (x1, y1, x2, y2) => { const c = Math.max(40, Math.abs(x2 - x1) / 2); return [[x1, y1], [x1 + c, y1], [x2 - c, y2], [x2, y2]]; };
// from/to: caixas no 2D, nós no 3D. to também pode ser um ponto da tela (conexão sendo arrastada).
export function edgePoints(view, from, to) {
  if (view === 'flat') return curve(from.x + from.w, from.y + from.h / 2, to.x, to.w ? to.y + to.h / 2 : to.y).flat();
  const [ax, ay] = floor(view, from), [bx, by] = to.type || to.id === 0 ? floor(view, to) : VIEWS[view].inverse(to.x, to.y);
  return curve(ax + HALF, ay, to.type ? bx - HALF - VIEWS[view].gap : bx, by).flatMap(p => VIEWS[view].basis(...p));
}
export function arrowHead(view, p, len = 8) {
  const [ux, uy] = VIEWS[view].basis(1, 0), k = Math.hypot(ux, uy), x = ux / k, y = uy / k, bx = p[6] - x * len, by = p[7] - y * len;
  return [[p[6], p[7]], [bx - y * len / 2, by + x * len / 2], [bx + y * len / 2, by - x * len / 2]];
}

// ── Blocos ──
const ROUND = ['sql', 'nosql', 'cache', 'data'], LOW = ['client', 'edge', 'sec'];
export const shapeOf = cat => ({ round: ROUND.includes(cat), height: LOW.includes(cat) ? 16 : cat === 'dotnet' ? 24 : 38 });
const M = (...pts) => 'M' + pts.map(p => p.map(v => +v.toFixed(2)).join(',')).join('L') + 'Z';

// Faces de um bloco apoiado em (0,0), da mais distante para a mais próxima. Cada camada extra é uma réplica.
export function blockFaces(view, { round, height }, layers = 1) {
  const { basis } = VIEWS[view], s = HALF, faces = [], n = Math.min(3, Math.max(1, layers)), gap = n > 1 ? 4 : 0, each = (height - gap * (n - 1)) / n;
  const at = (x, y, z) => { const [a, b] = basis(x, y); return [a, b - z]; };
  const rx = Math.hypot(basis(s, 0)[0], basis(0, s)[0]), ry = Math.hypot(basis(s, 0)[1], basis(0, s)[1]), k = s + 5;
  faces.push({ face: 'shadow', d: round ? `M${-rx - 6},0A${rx + 6},${ry + 3} 0 0 0 ${rx + 6},0A${rx + 6},${ry + 3} 0 0 0 ${-rx - 6},0Z` : M(at(-k, -k, 0), at(k, -k, 0), at(k, k, 0), at(-k, k, 0)) });
  for (let i = 0; i < n; i++) {
    const lo = i * (each + gap), hi = lo + each;
    if (round) {
      faces.push({ d: `M${-rx},${-hi}L${-rx},${-lo}A${rx},${ry} 0 0 0 ${rx},${-lo}L${rx},${-hi}Z`, face: 'left' });
      faces.push({ d: `M${-rx},${-hi}A${rx},${ry} 0 0 0 ${rx},${-hi}A${rx},${ry} 0 0 0 ${-rx},${-hi}Z`, face: 'top' });
    } else {
      faces.push({ d: M(at(-s, s, lo), at(s, s, lo), at(s, s, hi), at(-s, s, hi)), face: 'left' });
      if (view === 'iso') faces.push({ d: M(at(s, -s, lo), at(s, s, lo), at(s, s, hi), at(s, -s, hi)), face: 'right' });
      faces.push({ d: M(at(-s, -s, hi), at(s, -s, hi), at(s, s, hi), at(-s, s, hi)), face: 'top' });
    }
  }
  return faces;
}
