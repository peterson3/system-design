import { CATEGORIES } from './categories.js';
import { INF, bool, group, num, pct, sel } from './params.js';

// b: capacity, latency, cost e, opcionais, tail (P99 ÷ média), avail (%), buffer (desacopla: chamadas seguintes são assíncronas)
export function define(cat, type, icon, label, desc, b, params = []) {
  const c = CATEGORIES.find(x => x.id === cat);
  const base = [
    ...group('Capacidade', [
      num('capacity', 'Capacidade por nó', b.capacity, 'req/s', null, { min: 1, max: INF }),
      num('latency', 'Latência base', b.latency, 'ms', null, { step: 0.1, max: 600000 }),
    ]),
    ...params.map(p => ({ group: 'Específicos', ...p })),
    ...group('Operação', [
      sel('health', 'Estado', 'ok', [['ok', '🟢 Saudável'], ['slow', '🟡 Degradado', { cap: 0.5, lat: 3 }], ['down', '🔴 Fora do ar', { down: true }]], { hint: 'Injeta falhas para testar a resiliência.' }),
      pct('errorRate', 'Taxa de erro', 0, v => ({ err: v }), { step: 0.01 }),
      pct('availability', 'Disponib. por nó', b.avail ?? 99.9, null, { step: 0.001 }),
      num('tail', 'Cauda P99', b.tail ?? 2.5, '× média', null, { min: 1, max: 50, step: 0.1 }),
      num('calib', 'Ajuste medido', 1, '×', v => ({ calib: v }), { min: 0.001, max: 1000, step: 0.01, hint: 'Corrige a latência estimada. É preenchido ao importar medições reais.' }),
      num('cost', 'Custo por nó', b.cost, 'US$/mês', null, { step: 1 }),
    ]),
  ];
  return { type, cat, icon, label, desc, color: c.color, border: c.border, buffer: !!b.buffer, capacity: b.capacity, latency: b.latency, params: base };
}
