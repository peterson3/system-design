// Entrada / Rede
import { define } from './define.js';
import { INF, bool, cacheHit, instances, multiAZ, num, pct, resilience, sel } from './params.js';

export default [
  define('edge', 'dns', '🧭', 'DNS / GSLB', 'Route 53, geo-routing', { capacity: INF, latency: 20, cost: 5, avail: 99.999 }, [
    pct('ttlHit', 'Cacheado por TTL', 95, v => ({ lat: 1 - v / 100 * 0.95 }), { hint: 'TTL maior = mais respostas em cache, porém failover mais lento.' }),
    sel('policy', 'Roteamento', 'simple', [['simple', 'Simples'], ['latency', 'Por latência', { addLat: -0.5 }], ['failover', 'Failover', { red: 2, cost: 2 }]]),
  ]),
  define('edge', 'cdn', '🌐', 'CDN', 'Cache de borda global', { capacity: 50000, latency: 5, cost: 50, avail: 99.99 }, [
    cacheHit(85),
    num('pops', 'PoPs', 4, '', v => ({ n: v / 4, red: v, lat: Math.max(0.5, (4 / v) ** 0.3) }), { min: 1, max: 600, hint: 'Pontos de presença: mais capacidade e proximidade do usuário.' }),
    bool('shield', 'Origin shield', false, { passR: 0.5, cost: 1.2 }, { hint: 'Camada extra que consolida misses antes da origem.' }),
    bool('gzip', 'Compressão Brotli', false, { lat: 0.8, perM: -0.02 }),
    num('egressPrice', 'Preço de saída', 0.05, 'US$/GB', (v, c) => ({ perM: v * c.objKB }), { step: 0.01 }),
    num('objKB', 'Objeto médio', 1, 'KB', null, { min: 0.1, step: 0.1 }),
  ]),
  define('edge', 'waf', '🛡️', 'WAF / Anti-DDoS', 'Filtra tráfego malicioso', { capacity: 100000, latency: 3, cost: 60, avail: 99.99 }, [
    pct('blocked', 'Tráfego bloqueado', 0, v => ({ block: v }), { max: 99, hint: 'Requisições barradas contam como rejeitadas.' }),
    num('rules', 'Regras', 100, '', v => ({ addLat: v * 0.005, addCost: v }), { max: 5000 }),
    bool('bot', 'Bot management', false, { addLat: 2, cost: 3 }),
  ]),
  define('edge', 'apigateway', '🔀', 'API Gateway', 'Roteamento, rate-limit', { capacity: 10000, latency: 10, cost: 100, avail: 99.95 }, [
    instances(),
    num('rateLimit', 'Rate limit', 0, 'req/s', v => ({ limit: v || Infinity }), { hint: '0 = sem limite. O excedente recebe HTTP 429.' }),
    bool('jwt', 'Validar JWT', false, { addLat: 2, cap: 0.9 }),
    bool('transform', 'Transformar payload', false, { addLat: 5, cap: 0.7 }),
    cacheHit(0, 'Cache de resposta'),
    ...resilience(),
  ]),
  define('edge', 'lb', '⚖️', 'Load Balancer', 'L4 / L7', { capacity: 20000, latency: 2, cost: 25, avail: 99.99 }, [
    instances(),
    sel('algo', 'Algoritmo', 'rr', [['rr', 'Round-Robin'], ['lc', 'Least Connections', { tail: 0.8 }], ['ip', 'IP Hash', { cap: 0.85, tail: 1.2 }], ['p2c', 'Power of two', { tail: 0.85 }]]),
    sel('layer', 'Camada', 'l7', [['l4', 'L4 (TCP)', { cap: 5, lat: 0.3 }], ['l7', 'L7 (HTTP)']]),
    bool('tls', 'Terminar TLS', false, { addLat: 1, cap: 0.75 }),
    bool('sticky', 'Sessão fixa', false, { cap: 0.85, tail: 1.2 }, { hint: 'Afinidade desequilibra a distribuição.' }),
    multiAZ,
  ]),
  define('edge', 'proxy', '🚦', 'Reverse Proxy', 'Nginx, Envoy, HAProxy', { capacity: 30000, latency: 1, cost: 40 }, [
    instances(),
    num('workers', 'Conexões máx.', 10000, '', v => ({ conc: v }), { min: 1, max: 1000000 }),
    cacheHit(0, 'Micro-cache'),
    bool('tls', 'Terminar TLS', true, { addLat: 1, cap: 0.75 }),
    bool('gzip', 'Compressão gzip', false, { cap: 0.7, addLat: 1 }),
    ...resilience(),
  ]),
  define('edge', 'ratelimiter', '🚧', 'Rate Limiter', 'Token bucket, sliding window', { capacity: 50000, latency: 1, cost: 40 }, [
    instances(),
    num('rateLimit', 'Limite', 5000, 'req/s', (v, c) => ({ limit: v * (c.algo === 'token' ? 1 + c.burstPct / 100 : 1) || Infinity }), { hint: '0 = sem limite.' }),
    sel('algo', 'Algoritmo', 'token', [['token', 'Token bucket'], ['sliding', 'Sliding window', { cap: 0.7, addLat: 0.5 }], ['fixed', 'Fixed window', { cap: 1.2 }]]),
    pct('burstPct', 'Folga de rajada', 20, null, { max: 500, when: c => c.algo === 'token' }),
  ]),
  define('edge', 'mesh', '🕸️', 'Service Mesh', 'Istio, Linkerd', { capacity: 40000, latency: 2, cost: 80 }, [
    instances(),
    bool('mtls', 'mTLS', true, { addLat: 0.8, cap: 0.9 }),
    pct('tracing', 'Amostragem de traces', 1, v => ({ cap: 1 - v / 250, addLat: v * 0.01 })),
    ...resilience(),
  ]),
];
