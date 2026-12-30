// NoSQL & Busca
import { define } from './define.js';
import { bool, indexed, instances, memory, num, pct, pool, replicas, sel, shards, sizeGB, storage } from './params.js';

export default [
  define('nosql', 'nosql', '🍃', 'NoSQL / DynamoDB', 'Chave-valor, alta escala', { capacity: 5000, latency: 5, cost: 120, avail: 99.99 }, [
    num('shards', 'Partições', 1, '', v => ({ n: v }), { min: 1, max: 10000 }),
    pct('hotKey', 'Tráfego na chave quente', 0, (v, c) => ({ cap: 1 / Math.max(1, v / 100 * c.shards) }), { hint: 'Uma partição quente limita a tabela inteira.' }),
    sel('consistency', 'Leitura', 'eventual', [['eventual', 'Eventual'], ['strong', 'Forte', { capR: 0.5, latR: 1.3 }]]),
    num('gsi', 'Índices secundários', 0, '', v => ({ capW: 1 / (1 + v), cost: 1 + v * 0.5 }), { max: 20, hint: 'Cada índice global replica as escritas.' }),
    bool('dax', 'Acelerador DAX', false, { latR: 0.2, capR: 5, addCost: 200 }),
    bool('global', 'Tabelas globais', false, { red: 2, cost: 2, latW: 1.1 }),
    sizeGB(100, 0.25),
  ]),
  define('nosql', 'mongodb', '🥭', 'MongoDB', 'Documentos', { capacity: 6000, latency: 8, cost: 250 }, [
    shards(), replicas({ label: 'Secundários', def: 2 }),
    sel('writeConcern', 'Write concern', 'maj', [['1', 'w: 1', { latW: 0.6, capW: 1.3 }], ['maj', 'majority'], ['all', 'todos', { latW: 1.8, capW: 0.7 }]]),
    sel('readPref', 'Read preference', 'sec', [['pri', 'primary'], ['sec', 'secondary']], { fx: (v, c) => v === 'pri' ? { capR: 1 / (1 + c.replicas) } : {}, hint: 'Lendo só do primário, os secundários não somam capacidade.' }),
    ...memory(32, 16), storage, pool(300), indexed, sizeGB(100),
  ]),
  define('nosql', 'cassandra', '👁️', 'Cassandra / Scylla', 'Wide-column, escrita massiva', { capacity: 12000, latency: 6, cost: 300 }, [
    num('instances', 'Nós', 3, '', v => ({ n: v, red: v }), { min: 1, max: 2000 }),
    num('rf', 'Fator de replicação', 3, '', v => ({ cap: 3 / v }), { min: 1, max: 9 }),
    sel('cl', 'Consistência', 'quorum', [['one', 'ONE', { lat: 0.6, cap: 1.4 }], ['quorum', 'QUORUM'], ['all', 'ALL', { lat: 1.8, cap: 0.6, tail: 1.5 }]]),
    sel('compaction', 'Compactação', 'stcs', [['stcs', 'Size-tiered'], ['lcs', 'Leveled', { capR: 1.4, capW: 0.7 }], ['twcs', 'Time-window', { capW: 1.2 }]]),
    storage, sizeGB(500, 0.1),
  ]),
  define('nosql', 'graphdb', '🔗', 'Banco de Grafos', 'Neo4j, Neptune', { capacity: 1500, latency: 15, cost: 400 }, [
    num('hops', 'Saltos por consulta', 2, '', v => ({ latR: 1.8 ** (v - 2), capR: 1.8 ** (2 - v) }), { min: 1, max: 10, hint: 'Cada salto multiplica os nós visitados.' }),
    replicas(), ...memory(64, 32), pool(200), sizeGB(50),
  ]),
  define('nosql', 'timeseries', '📈', 'Time Series DB', 'InfluxDB, TimescaleDB', { capacity: 40000, latency: 8, cost: 250 }, [
    instances('Nós'),
    num('cardinality', 'Cardinalidade', 100, 'mil séries', v => ({ cap: Math.min(1.5, (100 / Math.max(v, 1)) ** 0.3) }), { min: 1 }),
    num('retention', 'Retenção', 30, 'dias', (v, c) => ({ addCost: v * c.gbDay * 0.1 }), { min: 1 }),
    num('gbDay', 'Ingestão', 10, 'GB/dia', null, { step: 0.1 }),
    bool('downsampling', 'Downsampling', false, { latR: 0.4, capR: 2 }), storage,
  ]),
  define('nosql', 'elasticsearch', '🔎', 'Elasticsearch', 'Busca full-text, logs', { capacity: 2000, latency: 25, cost: 300 }, [
    num('instances', 'Data nodes', 3, '', v => ({ n: v, red: v }), { min: 1, max: 1000 }),
    num('replicas', 'Réplicas por shard', 1, '', v => ({ capR: (1 + v) / 2, capW: 2 / (1 + v) }), { max: 10 }),
    num('refresh', 'Refresh interval', 1, 's', v => ({ capW: Math.min(2, 0.7 + v * 0.3) }), { min: 0.1, max: 600, step: 0.1, hint: 'Intervalos maiores aceleram a indexação e atrasam a visibilidade.' }),
    sel('query', 'Tipo de consulta', 'match', [['term', 'Termo exato', { latR: 0.5, capR: 1.8 }], ['match', 'Full-text'], ['agg', 'Agregações', { latR: 3, capR: 0.35 }]]),
    ...memory(32, 16), storage, sizeGB(200),
  ]),
  define('nosql', 'vectordb', '🧬', 'Vector DB', 'Pinecone, pgvector, Qdrant', { capacity: 800, latency: 20, cost: 200 }, [
    instances('Nós'), replicas({ label: 'Réplicas' }),
    num('vectors', 'Vetores', 1, 'milhões', v => ({ latR: Math.max(0.5, 1 + Math.log10(Math.max(v, 0.01)) * 0.4), addCost: v * 8 }), { min: 0.01, step: 0.1 }),
    num('dims', 'Dimensões', 1024, '', v => ({ cap: 1024 / v }), { min: 16, max: 8192 }),
    num('topK', 'Top-K', 10, '', v => ({ latR: 0.9 + v * 0.01 }), { min: 1, max: 1000 }),
    sel('index', 'Índice', 'hnsw', [['flat', 'Exato (flat)', { latR: 8, capR: 0.1 }], ['hnsw', 'HNSW'], ['ivf', 'IVF-PQ', { capR: 1.6, cost: 0.5 }]]),
  ]),
];
