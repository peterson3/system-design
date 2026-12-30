import { ASYNC } from './traffic.js';

export default {
  id: 'ride-sharing', icon: '🚕', title: 'Transporte por aplicativo', cat: 'Tempo real & IoT', level: 'Avançado',
  desc: 'Estilo Uber: motoristas enviam posição a cada poucos segundos enquanto o matching busca o mais próximo.',
  load: { rps: 20000, users: 5000000, burst: 3, readPct: 20, p99: 700 },
  nodes: [
    ['gw', 'apigateway', 1, 1, 'API Gateway', { instances: 4 }], ['loc', 'microservice', 2, 0, 'Location Service', { instances: 12, runtime: 'go' }],
    ['ride', 'microservice', 2, 2, 'Trip Service', { instances: 4 }], ['geo', 'redis', 3, 0, 'Índice geoespacial', { cacheHit: 100, writePolicy: 'back', shards: 2 }],
    ['match', 'microservice', 3, 2, 'Matching', { instances: 4, calls: 'par' }], ['maps', 'thirdparty', 4, 1, 'API de mapas', { capacity: 5000, latency: 120, cacheHit: 0 }],
    ['price', 'inference', 4, 2, 'Preço dinâmico', { instances: 8 }], ['db', 'postgres', 3, 3, 'Viagens', { shards: 2, replicas: 1 }],
    ['kafka', 'kafka', 4, 0, 'Posições'], ['stream', 'streamproc', 5, 0, 'Demanda por região'], ['ts', 'timeseries', 6, 0, 'Histórico'],
  ],
  edges: [['in', 'gw'], ['gw', 'loc', { ratio: 80 }], ['gw', 'ride', { ratio: 20 }], ['loc', 'geo'], ['geo', 'kafka', ASYNC], ['kafka', 'stream'], ['stream', 'ts'], ['ride', 'match', { ratio: 50 }], ['ride', 'db'], ['match', 'maps'], ['match', 'price']],
  notes: ['Posições são efêmeras: vão para memória, não para o banco transacional.', 'O Matching consulta mapas e preço em paralelo, então paga só a chamada mais lenta.'],
  tries: ['Mude as chamadas do Matching para Sequenciais e compare o P99.', 'Defina uma cota de 500 req/s na API de mapas.'],
};
