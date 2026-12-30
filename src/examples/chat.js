import { READ } from './traffic.js';

export default {
  id: 'chat', icon: '💬', title: 'Mensageria instantânea', cat: 'Tempo real & IoT', level: 'Avançado',
  desc: 'Estilo WhatsApp: conexões persistentes, entrega em tempo real e push para quem está offline.',
  load: { rps: 30000, users: 50000000, burst: 3, readPct: 40, p99: 150 },
  nodes: [
    ['lb', 'lb', 1, 1, 'Load Balancer L4', { layer: 'l4' }], ['ws', 'websocket', 2, 1, 'Chat Gateway', { instances: 6 }],
    ['pres', 'redis', 3, 0, 'Presença e sessões', { cacheHit: 100 }], ['msg', 'microservice', 3, 1, 'Message Service', { instances: 16, runtime: 'go', latency: 8 }],
    ['db', 'cassandra', 4, 0, 'Mensagens', { instances: 9, compaction: 'twcs' }], ['kafka', 'kafka', 4, 2, 'Entrega', { partitions: 48 }],
    ['fan', 'worker', 5, 1, 'Roteador de entrega', { capacity: 5000, latency: 10, instances: 6 }], ['off', 'worker', 5, 3, 'Usuários offline', { capacity: 3000, latency: 20, instances: 3 }], ['push', 'notification', 6, 3, 'Push (FCM/APNs)', { capacity: 20000 }],
  ],
  edges: [['in', 'lb'], ['lb', 'ws'], ['ws', 'pres', READ], ['ws', 'msg'], ['msg', 'db'], ['msg', 'kafka', { traffic: 'write', async: true }], ['kafka', 'fan'], ['kafka', 'off', { ratio: 30 }], ['off', 'push']],
  notes: ['O balanceador L4 mantém conexões longas sem inspecionar HTTP.', 'Cassandra atende bem a escrita massiva e a leitura por conversa.', 'A mensagem é gravada antes de ser entregue: nada se perde se o destinatário estiver offline.'],
  tries: ['Reduza as conexões por nó do Chat Gateway para 5000.', 'Derrube o Push: as mensagens online não são afetadas.'],
};
