// Relacionais
import { define } from './define.js';
import { bool, cores, indexed, memory, num, pct, pool, replicas, sel, shards, sizeGB, storage } from './params.js';

const SQL_CORES = { express: 4, standard: 24 }, SQL_RAM = { express: 1.4, standard: 128 };

export default [
  define('sql', 'sqlserver', '🗄️', 'SQL Server', 'Microsoft, Always On', { capacity: 3500, latency: 15, cost: 900, avail: 99.9 }, [
    sel('edition', 'Edição', 'standard', [['express', 'Express', { cost: 0.15 }], ['standard', 'Standard'], ['enterprise', 'Enterprise', { cost: 3.5, cap: 1.1 }], ['azure', 'Azure SQL', { cost: 1.3, red: 2 }]],
      { hint: 'Limites do SQL Server 2022: Express usa até 4 núcleos e 1,4 GB de buffer; Standard, 24 núcleos e 128 GB.' }),
    num('cores', 'vCores', 8, '', (v, c) => ({ cap: (Math.min(v, SQL_CORES[c.edition] ?? v) / 8) ** 0.85, cost: v / 8 }), { min: 1, max: 256, hint: 'Licenciado por núcleo. A edição limita quantos são usados.' }),
    ...memory(64, 32, (v, c) => Math.min(v, SQL_RAM[c.edition] ?? v)),
    num('replicas', 'Réplicas Always On', 0, '', (v, c) => ({ capR: c.edition === 'standard' || c.edition === 'express' ? 1 : 1 + v, cost: 1 + v * 0.8, red: 1 + v }), { max: 8, hint: 'Réplicas legíveis exigem Enterprise ou Azure SQL; no Standard servem só para alta disponibilidade.' }),
    sel('commit', 'Commit no AG', 'async', [['async', 'Assíncrono'], ['sync', 'Síncrono']], { when: c => c.replicas > 0, fx: (v, c) => v === 'sync' && c.replicas > 0 ? { latW: 1.7, capW: 0.8 } : {} }),
    sel('isolation', 'Isolamento', 'rc', [['ru', 'Read Uncommitted', { cap: 1.2 }], ['rc', 'Read Committed'], ['rcsi', 'RCSI (versionado)', { cap: 1.15, latW: 1.05 }], ['snapshot', 'Snapshot', { cap: 1.1, latW: 1.1 }], ['serial', 'Serializable', { cap: 0.5, lat: 1.5, tail: 1.5 }]]),
    storage, pool(), indexed,
    bool('hekaton', 'In-Memory OLTP', false, { capW: 2, latW: 0.4, addCost: 100 }),
    bool('columnstore', 'Índice columnstore', false, { capR: 1.4, latW: 1.25 }, { hint: 'Acelera leitura analítica e encarece a escrita.' }),
    bool('tde', 'Criptografia TDE', false, { cap: 0.95, lat: 1.04 }),
    sizeGB(200),
  ]),
  define('sql', 'postgres', '🐘', 'PostgreSQL', 'RDBMS transacional', { capacity: 3000, latency: 15, cost: 350 }, [
    cores(8), ...memory(32, 16), replicas(), shards('Shards (Citus)'),
    sel('syncCommit', 'synchronous_commit', 'on', [['off', 'off', { latW: 0.5, capW: 1.5 }], ['on', 'on'], ['apply', 'remote_apply', { latW: 1.8, capW: 0.8 }]]),
    sel('isolation', 'Isolamento', 'rc', [['rc', 'Read Committed'], ['rr', 'Repeatable Read', { cap: 0.92 }], ['serial', 'Serializable (SSI)', { cap: 0.65, lat: 1.25, err: 0.05 }]]),
    storage, pool(100),
    bool('pgbouncer', 'PgBouncer', false, { concX: 5, addLat: 0.3 }, { hint: 'Multiplexa conexões: multiplica o pool por 5.' }),
    pct('bloat', 'Bloat de tabelas', 0, v => ({ cap: 1 - v * 0.008, lat: 1 + v * 0.01 }), { max: 90, hint: 'Autovacuum mal ajustado acumula tuplas mortas.' }),
    indexed, sizeGB(100),
  ]),
  define('sql', 'mysql', '🐬', 'MySQL / MariaDB', 'InnoDB', { capacity: 3200, latency: 12, cost: 320 }, [
    cores(8), ...memory(32, 16), replicas(), shards('Shards (Vitess)'),
    sel('flush', 'flush_log_at_trx', '1', [['1', '1 (ACID)'], ['2', '2 (SO)', { latW: 0.6, capW: 1.5 }], ['0', '0 (1×/s)', { latW: 0.45, capW: 1.8 }]]),
    sel('replMode', 'Replicação', 'async', [['async', 'Assíncrona'], ['semi', 'Semissíncrona', { latW: 1.3 }], ['group', 'Group Replication', { latW: 1.7, capW: 0.8, red: 2 }]]),
    storage, pool(150), indexed, sizeGB(100),
  ]),
  define('sql', 'oracle', '🏛️', 'Oracle Database', 'RAC, Data Guard', { capacity: 4500, latency: 12, cost: 2500, avail: 99.95 }, [
    sel('edition', 'Edição', 'ee', [['se2', 'Standard 2', { cap: 0.7, cost: 0.4 }], ['ee', 'Enterprise']]),
    num('rac', 'Nós RAC', 1, '', v => ({ cap: 1, n: v ** 0.85, cost: v ** 0.15, red: v }), { min: 1, max: 32, hint: 'Cluster ativo-ativo sobre disco compartilhado; escala menos que linearmente.' }),
    cores(8), ...memory(64, 32),
    sel('guard', 'Data Guard', 'none', [['none', 'Desligado'], ['perf', 'Max Performance', { red: 2, cost: 1.8 }], ['avail', 'Max Availability', { red: 2, cost: 1.8, latW: 1.5 }]]),
    bool('exadata', 'Exadata', false, { cap: 3, lat: 0.5, cost: 4 }),
    storage, pool(300), indexed, sizeGB(500),
  ]),
  define('sql', 'newsql', '🌎', 'SQL Distribuído', 'Spanner, CockroachDB', { capacity: 2500, latency: 12, cost: 300, avail: 99.95 }, [
    num('instances', 'Nós', 3, '', v => ({ n: v, red: v }), { min: 1, max: 1000 }),
    num('rf', 'Fator de replicação', 3, '', v => ({ capW: 3 / v, latW: 0.7 + v * 0.1 }), { min: 1, max: 9 }),
    sel('topology', 'Topologia', 'zone', [['zone', 'Multi-zona'], ['region', 'Multi-região', { latW: 5, red: 2, cost: 1.5 }]]),
    sel('reads', 'Leituras', 'strong', [['strong', 'Fortes'], ['stale', 'Follower (stale)', { capR: 1.8, latR: 0.5 }]]),
    storage, indexed, sizeGB(200, 0.3),
  ]),
];
