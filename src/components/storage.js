// Arquivos & Analytics
import { define } from './define.js';
import { INF, autoscaling, bandwidth, bool, cacheHit, instances, multiAZ, num, sel, sizeGB, storage } from './params.js';

export default [
  define('data', 's3', '🪣', 'Object Store', 'S3 / GCS, blobs', { capacity: INF, latency: 60, cost: 0, avail: 99.99 }, [
    num('prefixes', 'Prefixos', 20, '', v => ({ capRMax: v * 5500, capWMax: v * 3500 }), { min: 1, hint: 'No S3, cada prefixo sustenta 5.500 leituras/s e 3.500 escritas/s.' }),
    sel('tier', 'Classe', 'std', [['std', 'Standard'], ['ia', 'Infrequente', { perM: 1 }], ['glacier', 'Arquivo', { addLat: 200000 }]]),
    num('sizeGB', 'Dados', 1000, 'GB', (v, c) => ({ addCost: v * ({ std: 0.023, ia: 0.0125, glacier: 0.004 })[c.tier] })),
    num('price', 'Preço', 0.4, 'US$/M', v => ({ perM: v }), { step: 0.1 }),
  ]),
  define('data', 'fileserver', '📁', 'File Storage', 'NFS, SMB, EFS', { capacity: 3000, latency: 8, cost: 120 }, [
    ...bandwidth(5, 100), storage, multiAZ, sizeGB(1000, 0.08),
  ]),
  define('data', 'warehouse', '🏢', 'Data Warehouse', 'BigQuery, Snowflake, Synapse', { capacity: 50, latency: 2000, cost: 500 }, [
    num('instances', 'Clusters', 1, '', v => ({ n: v, red: v }), { min: 1, max: 100 }),
    sel('size', 'Tamanho', 'm', [['s', 'Pequeno', { cap: 0.5, lat: 2, cost: 0.5 }], ['m', 'Médio'], ['l', 'Grande', { cap: 2, lat: 0.55, cost: 2 }], ['xl', 'Extra grande', { cap: 4, lat: 0.3, cost: 4 }]]),
    bool('partitioned', 'Tabelas particionadas', true, {}, { off: { latR: 3, capR: 0.35 } }),
    cacheHit(0, 'Cache de resultados'), sizeGB(5000, 0.02),
  ]),
  define('data', 'datalake', '🏞️', 'Data Lake', 'Delta, Iceberg, Parquet', { capacity: 5000, latency: 150, cost: 50 }, [
    sel('format', 'Formato', 'parquet', [['json', 'JSON / CSV', { latR: 5, capR: 0.2 }], ['parquet', 'Parquet'], ['delta', 'Delta / Iceberg', { latR: 0.8, latW: 1.3 }]]),
    num('fileMB', 'Tamanho dos arquivos', 128, 'MB', v => { const k = Math.max(1, (128 / v) ** 0.4); return { latR: k, capR: 1 / k }; }, { min: 0.1, hint: 'Muitos arquivos pequenos degradam a leitura.' }),
    sizeGB(10000, 0.023),
  ]),
  define('data', 'etl', '🔁', 'ETL / Batch', 'Spark, Glue, SSIS', { capacity: 2000, latency: 1000, cost: 300 }, [
    instances('Executores'),
    num('batch', 'Registros por lote', 100, '', v => ({ passR: 1 / v, passW: 1 / v, cap: Math.min(3, (v / 100) ** 0.2) }), { min: 1, max: 1000000 }),
    bool('spot', 'Instâncias spot', false, { cost: 0.35, err: 0.5 }), ...autoscaling(),
  ]),
];
