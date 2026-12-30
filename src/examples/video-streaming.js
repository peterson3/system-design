import { READ, WRITE, ASYNC } from './traffic.js';

export default {
  id: 'video-streaming', icon: '🎬', title: 'Streaming de vídeo', cat: 'Social & Mídia', level: 'Avançado',
  desc: 'Estilo YouTube/Netflix: upload passa por transcodificação assíncrona e a CDN entrega quase tudo.',
  load: { rps: 40000, users: 80000000, burst: 2, readPct: 99.8, p99: 500 },
  nodes: [
    ['cdn', 'cdn', 1, 0, 'CDN de vídeo', { cacheHit: 95, pops: 40, objKB: 500, egressPrice: 0.01 }], ['gw', 'apigateway', 1, 2],
    ['meta', 'microservice', 2, 1, 'Catálogo', { instances: 4 }], ['up', 'microservice', 2, 3, 'Upload Service'],
    ['redis', 'redis', 3, 1, 'Metadados'], ['mysql', 'mysql', 4, 1, 'MySQL (Vitess)', { shards: 2, replicas: 1 }],
    ['raw', 's3', 3, 2, 'Vídeos originais', { sizeGB: 500000, tier: 'ia' }], ['q', 'queue', 4, 3, 'Fila de transcodificação'],
    ['tc', 'transcoder', 5, 3, 'Transcoders', { gpu: true }], ['s3', 's3', 6, 0, 'Segmentos HLS/DASH', { sizeGB: 2000000, prefixes: 100 }],
  ],
  edges: [['in', 'cdn', { ratio: 90, traffic: 'read' }], ['in', 'gw', { ratio: 10 }], ['gw', 'meta', READ], ['gw', 'up', WRITE], ['redis', 'mysql'], ['meta', 'redis'], ['up', 'raw'], ['up', 'q', ASYNC], ['q', 'tc'], ['tc', 's3', { ratio: 400 }], ['cdn', 's3']],
  notes: ['A CDN é o sistema: quase todo o custo e quase todo o tráfego passam por ela.', 'Transcodificar leva dezenas de segundos, então precisa ficar atrás de uma fila.'],
  tries: ['Baixe o hit rate da CDN para 70% e veja a origem.', 'Desligue a GPU dos Transcoders e acompanhe a fila crescer.', 'Troque o codec para AV1.'],
};
