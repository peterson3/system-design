import { READ } from './traffic.js';

export default {
  id: 'typeahead', icon: '🔎', title: 'Busca com autocomplete', cat: 'Fundamentos', level: 'Intermediário',
  desc: 'Sugestões a cada tecla em menos de 100 ms, com índice atualizado por um pipeline offline.',
  load: { rps: 30000, users: 20000000, burst: 3, readPct: 98, p99: 100 },
  nodes: [
    ['cdn', 'cdn', 1, 1, 'CDN', { cacheHit: 50 }], ['lb', 'lb', 2, 1, 'Load Balancer', { algo: 'lc' }],
    ['sug', 'microservice', 3, 0, 'Suggestion Service', { instances: 8, runtime: 'go', latency: 8 }],
    ['redis', 'redis', 4, 0, 'Prefixos (top-K)', { cacheHit: 92 }], ['es', 'elasticsearch', 5, 0, 'Índice de busca', { instances: 6, query: 'term' }],
    ['kafka', 'kafka', 3, 2, 'Log de buscas'], ['agg', 'streamproc', 4, 2, 'Agregação por janela'], ['lake', 'datalake', 5, 2, 'Data Lake'],
  ],
  edges: [['in', 'cdn'], ['cdn', 'lb'], ['lb', 'sug', READ], ['lb', 'kafka', { traffic: 'write', async: true }], ['sug', 'redis'], ['redis', 'es'], ['kafka', 'agg'], ['agg', 'lake']],
  notes: ['Prefixos curtos são poucos e muito repetidos: ótimos para cache.', 'A agregação por janela transforma milhares de eventos em poucos registros.'],
  tries: ['Troque o tipo de consulta do Elasticsearch para Agregações.', 'Baixe o hit rate do cache de prefixos para 50%.'],
};
