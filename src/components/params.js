// ─── BLOCOS DE PARÂMETROS ────────────────────────────────────────────────────
// Cada parâmetro declara o próprio efeito (`fx`). Chaves aceitas em um efeito:
//   multiplicam : cap (por nó) · capR/capW (leitura/escrita) · lat/latR/latW · cost
//                 n (nós que somam capacidade e custo) · red (redundância)
//                 passR/passW (fração que segue adiante) · tail (cauda P99)
//   somam       : addLat/addLatW (ms) · addCost (US$/mês) · perM (US$/milhão req) · err (%)
//   limitam     : capMax (req/s por nó) · conc (concorrência por nó) · limit (rate limit)
//                 maxDepth (mensagens em fila)
//   definem     : timeout · retries · breaker · parallel · coldPct/coldMs · hit · block · down · emit (saída vira 'r' ou 'w')
//                 work (peso de cada chamada no destino) · jitter (variação aleatória) · repeat (chamadas em sequência) · calib (correção medida da latência)
//                 onFail/maxRetries/retryDelay/dlq (destino do que falha no consumidor) · duplicates/idempotent · publishFail/outbox
// Capacidades, latências e custos padrão são ordens de grandeza didáticas.
export const INF = 1e9;

export const num  = (key, label, def, unit, fx, o = {}) => ({ type: 'number', key, label, def, unit, fx, min: 0, ...o });
export const pct  = (key, label, def, fx, o = {}) => num(key, label, def, '%', fx, { max: 100, ...o });
export const sel  = (key, label, def, options, o = {}) =>
  ({ type: 'select', key, label, def, options: options.map(([v, l, fx]) => ({ v, l, fx: fx || {} })), ...o });
export const bool = (key, label, def, on, o = {}) => ({ type: 'bool', key, label, def, on, ...o });
export const group = (name, params) => params.map(p => ({ ...p, group: name }));

// ── Blocos reutilizáveis ──
export const instances = (label = 'Instâncias') =>
  num('instances', label, 1, '', v => ({ n: v, red: v }), { min: 1, max: 1000, hint: 'Cada instância soma capacidade, custo e redundância.' });

export const autoscaling = (max = 10) => group('Auto scaling', [
  bool('autoscale', 'Ativar', false, {}, { hint: 'Cria instâncias quando a carga passa do alvo.' }),
  num('maxInstances', 'Máx. instâncias', max, '', null, { min: 1, max: 1000, when: c => c.autoscale }),
  pct('scaleTarget', 'Carga alvo', 65, null, { min: 10, max: 95, when: c => c.autoscale }),
  num('scaleDelay', 'Provisionamento', 3, 's', null, { max: 300, when: c => c.autoscale, hint: 'Tempo até a instância nova começar a receber tráfego.' }),
]);

export const resilience = (timeout = 2000) => group('Resiliência', [
  num('timeout', 'Timeout', timeout, 'ms', v => ({ timeout: v || INF }), { hint: '0 = sem timeout. Acima disso a requisição falha.' }),
  num('retries', 'Retries', 0, '', v => ({ retries: v }), { max: 10, hint: 'Repete chamadas que falharam. Recupera erros esporádicos, mas amplifica a carga de um serviço saturado (retry storm).' }),
  bool('breaker', 'Circuit breaker', false, { breaker: true }, { hint: 'Suspende os retries quando o destino falha em mais de 50% das chamadas.' }),
  sel('calls', 'Chamadas', 'seq', [['seq', 'Sequenciais'], ['par', 'Paralelas', { parallel: true }]], { hint: 'Sequenciais somam as latências das dependências; paralelas esperam só a mais lenta.' }),
]);

export const cores = (ref, o = {}) => num('cores', 'vCPUs', ref, '', v => ({ cap: (v / ref) ** 0.85, cost: v / ref }), { min: 1, max: 256, ...o });
export const storage = sel('storage', 'Disco', 'ssd', [
  ['hdd', 'HDD', { cap: 0.35, lat: 2.5, cost: 0.85 }], ['ssd', 'SSD'], ['nvme', 'NVMe', { cap: 1.5, lat: 0.6, cost: 1.35 }]]);
export const sizeGB = (def, price = 0.12) => num('sizeGB', 'Dados', def, 'GB', v => ({ addCost: v * price }), { hint: 'Entra no custo de armazenamento.' });
export const shards = (label = 'Shards') => num('shards', label, 1, '', v => ({ n: v }), { min: 1, max: 1000, hint: 'Particiona os dados: escala leituras e escritas.' });
export const pool = (def = 200) => num('pool', 'Pool de conexões', def, '', v => ({ conc: v }), { min: 1, max: 100000, hint: 'Concorrência máxima por nó: capacidade ≤ conexões ÷ latência.' });
export const indexed = pct('indexed', 'Consultas com índice', 95, v => { const k = Math.max(0.8, 1 + (95 - v) * 0.08); return { latR: k, capR: 1 / k }; },
  { hint: 'Leituras sem índice viram table scan: mais lentas e mais caras.' });
export const replicas = (o = {}) => num('replicas', 'Réplicas de leitura', 0, '', v => ({ capR: 1 + v, cost: 1 + v, red: 1 + v }), { max: 15, hint: 'Escalam só leituras e dão redundância. Escritas continuam no primário.', ...o });
export const memFx = (ram, hot) => { const k = hot > ram ? 1 + (1 - ram / hot) * 4 : 1; return { latR: k, capR: 1 / k }; };
export const memory = (ram, hot, limit = v => v) => [
  num('ramGB', 'Memória', ram, 'GB', (v, c) => ({ ...memFx(limit(v, c), c.hotGB), addCost: v * 3 }), { min: 1, max: 12000, hint: 'Se os dados quentes não cabem na memória, as leituras vão a disco.' }),
  num('hotGB', 'Dados quentes', hot, 'GB', null, { min: 1, hint: 'Working set: o que é lido com frequência.' }),
];
export const multiAZ = bool('multiAZ', 'Multi-AZ', false, { red: 2, cost: 1.5 }, { hint: 'Réplica em outra zona de disponibilidade.' });
export const cacheHit = (def, label = 'Cache hit rate') => pct('cacheHit', label, def, v => ({ passR: 1 - v / 100, hit: v }), { hint: 'Leituras atendidas aqui não seguem adiante.' });
export const bandwidth = (gbps, kb) => [
  num('gbps', 'Banda por nó', gbps, 'Gbps', (v, c) => ({ capMax: v * 125000 / Math.max(c.payloadKB, 0.01) }), { min: 0.1, step: 0.1, hint: 'Capacidade ≤ banda ÷ tamanho da resposta.' }),
  num('payloadKB', 'Resposta média', kb, 'KB', null, { min: 0.1, step: 0.1 }),
];
export const delivery = sel('delivery', 'Entrega', 'alo', [
  ['amo', 'At-most-once', { cap: 1.3, err: 0.1 }], ['alo', 'At-least-once'], ['eo', 'Exactly-once', { cap: 0.6, lat: 1.6 }]]);
export const depth = (def, label = 'Profundidade máx.') => num('maxDepth', label, def, 'msgs', v => ({ maxDepth: v }), { min: 1, hint: 'Acima disso, mensagens são descartadas.' });

export const randomness = () => group('Comportamento das respostas', [
  pct('jitter', 'Variação aleatória', 0, v => ({ jitter: v / 100 }), { max: 200, hint: 'Faz a latência e a taxa de erro oscilarem ao longo do tempo.' }),
  pct('slowPct', 'Respostas lentas', 0, (v, c) => ({ lat: 1 + v / 100 * (c.slowX - 1), tail: v >= 1 ? Math.max(1, c.slowX / c.tail) : 1 }), { step: 0.1 }),
  num('slowX', 'Quanto mais lentas', 10, '×', null, { min: 1, max: 1000, when: c => c.slowPct > 0 }),
]);
