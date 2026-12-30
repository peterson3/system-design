import { ASYNC } from './traffic.js';

export default {
  id: 'iot', icon: '📡', title: 'Telemetria IoT', cat: 'Tempo real & IoT', level: 'Intermediário',
  desc: 'Milhares de sensores enviando dados: ingestão durável, processamento em janela e alertas.',
  load: { rps: 50000, users: 1000000, burst: 3, readPct: 1, p99: 300 },
  nodes: [
    ['dev', 'iot', 1, 1, 'Sensores'], ['lb', 'lb', 2, 1, 'Broker LB', { layer: 'l4' }], ['mqtt', 'websocket', 3, 1, 'Broker MQTT', { instances: 10, connections: 100000 }],
    ['kafka', 'kafka', 4, 1, 'Ingestão', { partitions: 48, compression: 'lz4' }], ['flink', 'streamproc', 5, 0, 'Regras e janelas', { instances: 6 }], ['ts', 'timeseries', 5, 1, 'Séries temporais', { instances: 3 }],
    ['lake', 'etl', 5, 2, 'Gravação em lote', { instances: 40, batch: 500 }], ['s3', 'datalake', 6, 2, 'Data Lake'], ['alert', 'notification', 6, 0, 'Alertas'], 
  ],
  edges: [['in', 'dev'], ['dev', 'lb'], ['lb', 'mqtt'], ['mqtt', 'kafka', ASYNC], ['kafka', 'flink'], ['kafka', 'ts'], ['kafka', 'lake'], ['flink', 'alert', { ratio: 5 }], ['lake', 's3']],
  notes: ['Quase tudo é escrita: o log do Kafka absorve o pico e cada consumidor lê no próprio ritmo.', 'Gravar em lotes evita milhões de arquivos pequenos no lake.'],
  tries: ['Agrupe 10 leituras por envio nos Sensores.', 'Aumente a cardinalidade da base temporal para 100000 mil séries.'],
};
