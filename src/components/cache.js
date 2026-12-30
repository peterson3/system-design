// Cache
import { define } from './define.js';
import { bool, cacheHit, instances, memory, num, replicas, sel, shards } from './params.js';

export default [
  define('cache', 'redis', '💾', 'Redis / Cache', 'In-memory, TTL', { capacity: 50000, latency: 1, cost: 90 }, [
    cacheHit(90), shards('Shards (cluster)'), replicas({ label: 'Réplicas' }),
    sel('writePolicy', 'Escrita', 'through', [['through', 'Write-through'], ['around', 'Write-around', { latW: 0.5 }], ['back', 'Write-back', { passW: 0.2 }]], { hint: 'Write-back agrupa escritas no banco, com risco de perda se o cache cair.' }),
    sel('eviction', 'Expulsão', 'lru', [['lru', 'allkeys-lru'], ['lfu', 'allkeys-lfu', { cap: 0.97 }], ['none', 'noeviction', { err: 0.2 }]]),
    sel('persistence', 'Persistência', 'none', [['none', 'Nenhuma'], ['rdb', 'RDB', { cap: 0.92, tail: 1.2 }], ['aof', 'AOF everysec', { cap: 0.8, latW: 1.3 }], ['always', 'AOF always', { cap: 0.25, latW: 4 }]]),
    ...memory(16, 8),
    bool('pipeline', 'Pipelining', false, { cap: 3, addLat: 0.3 }),
  ]),
  define('cache', 'memcached', '⚡', 'Memcached', 'Cache simples multi-thread', { capacity: 80000, latency: 0.8, cost: 60 }, [
    cacheHit(85), instances('Nós'),
    num('threads', 'Threads', 4, '', v => ({ cap: (v / 4) ** 0.8 }), { min: 1, max: 64 }),
    ...memory(16, 8),
  ]),
  define('cache', 'memorycache', '🧠', 'Cache em memória', 'IMemoryCache, HybridCache L1', { capacity: 500000, latency: 0.02, cost: 0 }, [
    cacheHit(80),
    num('pods', 'Pods com cache próprio', 1, '', (v, c) => ({ passR: Math.min(1 / Math.max(1 - c.cacheHit / 100, 0.001), 1 + (v - 1) * 0.1) }), { min: 1, max: 1000, hint: 'Cada pod aquece o próprio cache: mais pods, mais misses.' }),
  ]),
];
