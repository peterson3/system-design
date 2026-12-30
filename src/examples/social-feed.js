import { READ, WRITE, ASYNC } from './traffic.js';

export default {
  id: 'social-feed', icon: '🐦', title: 'Feed de rede social', cat: 'Social & Mídia', level: 'Avançado',
  desc: 'Estilo X/Instagram: fan-out na escrita pré-calcula as timelines para a leitura ser instantânea.',
  load: { rps: 25000, users: 100000000, burst: 3, readPct: 97, p99: 200 },
  nodes: [
    ['cdn', 'cdn', 1, 1, 'CDN', { cacheHit: 30 }], ['lb', 'lb', 2, 1, 'Load Balancer', { instances: 2 }],
    ['feed', 'microservice', 3, 0, 'Timeline Service', { instances: 14 }], ['post', 'microservice', 3, 2, 'Post Service', { instances: 2 }],
    ['tl', 'redis', 4, 0, 'Timelines', { cacheHit: 97, shards: 3, replicas: 1, ramGB: 64, hotGB: 50 }], ['db', 'cassandra', 5, 1, 'Posts', { instances: 6 }],
    ['graph', 'graphdb', 6, 2, 'Grafo social', { replicas: 2 }], ['kafka', 'kafka', 4, 3, 'Novos posts'],
    ['fan', 'worker', 5, 3, 'Fan-out Workers', { instances: 12, threads: 2000, latency: 50 }], ['tlw', 'redis', 6, 3, 'Timelines (escrita)', { cacheHit: 0, shards: 6, writePolicy: 'through' }],
  ],
  edges: [['in', 'cdn'], ['cdn', 'lb'], ['lb', 'feed', READ], ['lb', 'post', WRITE], ['feed', 'tl'], ['tl', 'db'], ['post', 'db'], ['post', 'kafka', ASYNC], ['kafka', 'fan'], ['fan', 'graph'], ['fan', 'tlw', { ratio: 20000 }]],
  notes: ['Cada post é copiado para a timeline de cada seguidor (aqui, 200 em média): uma escrita vira centenas.', 'Contas com milhões de seguidores pedem abordagem híbrida, com fan-out na leitura.'],
  tries: ['Suba a proporção da conexão Workers → Timelines para 100000% (celebridade).', 'Remova réplicas do cache de timelines durante uma rajada.'],
};
