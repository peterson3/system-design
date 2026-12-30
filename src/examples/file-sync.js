export default {
  id: 'file-sync', icon: '📦', title: 'Armazenamento de arquivos', cat: 'Social & Mídia', level: 'Intermediário',
  desc: 'Estilo Dropbox/Drive: arquivos em blocos no object store, metadados em SQL e sincronização por push.',
  load: { rps: 5000, users: 10000000, burst: 3, readPct: 70, p99: 400 },
  nodes: [
    ['lb', 'lb', 1, 1], ['meta', 'microservice', 2, 0, 'Metadata Service', { instances: 4 }], ['block', 'microservice', 2, 2, 'Block Service', { instances: 4 }],
    ['redis', 'redis', 3, 0, 'Cache de metadados', { cacheHit: 85 }], ['db', 'mysql', 4, 0, 'Metadados', { replicas: 1, shards: 2 }],
    ['kafka', 'kafka', 3, 1, 'Mudanças'], ['ws', 'websocket', 4, 1, 'Sync (WebSocket)', { instances: 2 }],
    ['kms', 'vault', 3, 3, 'KMS', { clientCache: 80 }], ['s3', 's3', 3, 2, 'Blocos', { sizeGB: 500000, prefixes: 50 }],
  ],
  edges: [['in', 'lb'], ['lb', 'meta', { ratio: 60 }], ['lb', 'block', { ratio: 40 }], ['meta', 'redis'], ['redis', 'db'], ['meta', 'kafka', { traffic: 'write', async: true }], ['kafka', 'ws', { ratio: 300 }], ['block', 's3'], ['block', 'kms']],
  notes: ['Dividir em blocos permite deduplicar e enviar só o que mudou.', 'Metadados exigem consistência forte; os blocos são imutáveis.'],
  tries: ['Suba a proporção Mudanças → Sync para simular pastas muito compartilhadas.', 'Zere o hit rate do cache de metadados e veja a carga do MySQL.'],
};
