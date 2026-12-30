import { READ, WRITE, ASYNC } from './traffic.js';

export default {
  id: 'analytics', icon: '📊', title: 'Plataforma de dados (Lakehouse)', cat: 'Dados & IA', level: 'Avançado',
  desc: 'Eventos e bancos operacionais alimentam o lake; o warehouse serve dashboards com cache.',
  load: { rps: 10000, users: 500000, burst: 3, readPct: 1, p99: 6000 },
  nodes: [
    ['lb', 'lb', 1, 1], ['ing', 'microservice', 2, 2, 'Coletor de eventos', { instances: 8, runtime: 'go' }], ['kafka', 'kafka', 3, 2, 'Kafka', { partitions: 24 }],
    ['etl', 'etl', 4, 1, 'Spark (lote)', { instances: 10, batch: 1000 }], ['flink', 'streamproc', 4, 3, 'Flink (tempo real)'],
    ['lake', 'datalake', 5, 1, 'Lake (Delta)', { format: 'delta' }], ['ts', 'timeseries', 5, 3, 'Métricas em tempo real'],
    ['bi', 'graphql', 2, 0, 'API de dashboards'], ['redis', 'redis', 3, 0, 'Cache de resultados', { cacheHit: 85 }], ['dw', 'warehouse', 4, 0, 'Data Warehouse', { size: 'l' }],
  ],
  edges: [['in', 'lb'], ['lb', 'ing', WRITE], ['lb', 'bi', READ], ['bi', 'redis'], ['redis', 'dw'], ['ing', 'kafka', ASYNC], ['kafka', 'etl'], ['kafka', 'flink'], ['etl', 'lake'], ['flink', 'ts']],
  notes: ['O mesmo log alimenta o caminho rápido (Flink) e o completo (Spark).', 'Consultas no warehouse custam segundos: o cache de resultados é o que torna o dashboard utilizável.'],
  tries: ['Desligue as tabelas particionadas do warehouse.', 'Reduza o tamanho dos lotes do Spark para 10.'],
};
