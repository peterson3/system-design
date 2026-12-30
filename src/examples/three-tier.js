import { READ, WRITE } from './traffic.js';

export default {
  id: 'three-tier', icon: '🏗️', title: 'Aplicação web em 3 camadas', cat: 'Fundamentos', level: 'Básico',
  desc: 'O ponto de partida clássico: balanceador, servidores de aplicação, cache e banco relacional.',
  load: { rps: 1500, users: 200000, burst: 4, readPct: 85, p99: 250 },
  nodes: [
    ['lb', 'lb', 1, 1], ['api', 'apiserver', 2, 1, 'App Server', { instances: 3 }],
    ['redis', 'redis', 3, 0, 'Redis', { cacheHit: 80 }], ['db', 'postgres', 4, 1, 'PostgreSQL', { replicas: 1 }],
  ],
  edges: [['in', 'lb'], ['lb', 'api'], ['api', 'redis', READ], ['redis', 'db'], ['api', 'db', WRITE]],
  notes: ['Os servidores não guardam estado, então escalam na horizontal.', 'O cache absorve 80% das leituras; o banco recebe só misses e escritas.'],
  tries: ['Dispare uma rajada: os App Servers saturam primeiro.', 'Ative o auto scaling no App Server e repita a rajada.', 'Zere o cache hit rate e veja a carga do banco subir.'],
};
