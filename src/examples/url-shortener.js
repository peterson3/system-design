import { READ, WRITE, ASYNC } from './traffic.js';

export default {
  id: 'url-shortener', icon: '🔗', title: 'Encurtador de URL', cat: 'Fundamentos', level: 'Básico',
  desc: 'Estilo bit.ly: leitura domina a escrita em cerca de 100:1 e a latência do redirecionamento é tudo.',
  load: { rps: 20000, users: 50000000, burst: 3, readPct: 99, p99: 150 },
  nodes: [
    ['dns', 'dns', 1, 1], ['cdn', 'cdn', 2, 1, 'CDN (redirects 301)', { cacheHit: 60, objKB: 0.5 }], ['lb', 'lb', 3, 1],
    ['read', 'microservice', 4, 0, 'Redirect Service', { instances: 8, runtime: 'go' }],
    ['write', 'microservice', 4, 2, 'Shorten Service', { instances: 2 }],
    ['redis', 'redis', 5, 0, 'Redis', { cacheHit: 95 }], ['db', 'nosql', 6, 1, 'Mapeamentos', { shards: 4 }],
    ['kafka', 'kafka', 5, 3, 'Eventos de clique'], ['dw', 'timeseries', 6, 3, 'Analytics'],
  ],
  edges: [['in', 'dns'], ['dns', 'cdn'], ['cdn', 'lb'], ['lb', 'read', READ], ['lb', 'write', WRITE], ['read', 'redis'], ['redis', 'db'], ['write', 'db'], ['read', 'kafka', ASYNC], ['kafka', 'dw']],
  notes: ['Chave-valor basta: a consulta é sempre por código curto.', 'Cliques são publicados de forma assíncrona, sem atrasar o redirecionamento.', 'Cache 301 na CDN alivia a origem, mas esconde cliques do analytics (use 302 se precisar contar todos).'],
  tries: ['Derrube o Kafka: os redirecionamentos continuam funcionando.', 'Derrube o Redis: aqui ele está no caminho da leitura e vira ponto único de falha.'],
};
