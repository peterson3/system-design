// Mensageria
import { define } from './define.js';
import { INF, autoscaling, bool, delivery, depth, group, instances, num, pct, sel } from './params.js';

export default [
  define('msg', 'queue', '📨', 'Message Queue', 'Fila genérica', { buffer: true, capacity: 20000, latency: 5, cost: 60 }, [
    instances('Nós'), delivery, depth(1000000),
    bool('persist', 'Persistir em disco', true, { lat: 1.4, cap: 0.8 }),
  ]),
  define('msg', 'kafka', '🪵', 'Apache Kafka', 'Log distribuído', { buffer: true, capacity: 100000, latency: 5, cost: 250 }, [
    num('instances', 'Brokers', 3, '', v => ({ n: v, red: v }), { min: 1, max: 1000 }),
    num('partitions', 'Partições', 12, '', (v, c) => ({ capMax: v * 10000 / c.instances }), { min: 1, max: 100000, hint: 'Cada partição sustenta cerca de 10 mil msgs/s.' }),
    num('rf', 'Fator de replicação', 3, '', v => ({ cap: 3 / v }), { min: 1, max: 7 }),
    sel('acks', 'acks', 'all', [['0', '0 (fire & forget)', { cap: 1.6, lat: 0.3, err: 0.1 }], ['1', '1 (líder)', { cap: 1.3, lat: 0.6 }], ['all', 'all (ISR)']]),
    sel('compression', 'Compressão', 'none', [['none', 'Nenhuma'], ['lz4', 'LZ4', { cap: 1.4, addLat: 0.5 }], ['zstd', 'Zstd', { cap: 1.6, addLat: 1.5 }]]),
    num('linger', 'linger.ms', 0, 'ms', v => ({ addLat: v, cap: 1 + Math.min(v, 100) / 50 }), { max: 5000, hint: 'Espera para formar lotes: mais vazão, mais latência.' }),
    delivery, depth(50000000, 'Retenção'),
  ]),
  define('msg', 'rabbitmq', '🐰', 'RabbitMQ', 'AMQP, exchanges', { buffer: true, capacity: 20000, latency: 3, cost: 90 }, [
    instances('Nós'),
    sel('queueType', 'Tipo de fila', 'classic', [['classic', 'Clássica'], ['quorum', 'Quorum', { cap: 0.6, lat: 1.8, red: 2 }], ['stream', 'Stream', { cap: 4 }]]),
    sel('exchange', 'Exchange', 'direct', [['direct', 'Direct'], ['topic', 'Topic', { cap: 0.85 }], ['fanout', 'Fanout', { cap: 1.1 }]]),
    num('prefetch', 'Prefetch', 50, '', v => ({ cap: Math.min(1.2, 0.3 + v / 70) }), { min: 1, max: 5000 }),
    delivery, depth(1000000),
    ...group('Resiliência', [
      sel('onFail', 'Se o consumidor falhar', 'drop', [['drop', 'Tira da fila'], ['requeue', 'Volta para a fila na hora', { onFail: 'requeue' }], ['retry', 'Tenta de novo depois', { onFail: 'retry' }]], { hint: 'Voltar na hora repete sem limite: uma falha longa ocupa todo o consumidor.' }),
      num('maxRetries', 'Novas tentativas', 3, '', v => ({ maxRetries: v }), { min: 1, max: 100, when: c => c.onFail === 'retry' }),
      num('retryDelay', 'Espera entre tentativas', 10, 's', v => ({ retryDelay: v }), { max: 86400, when: c => c.onFail === 'retry', hint: 'Fila de espera com TTL, ou o plugin de mensagens com atraso.' }),
      bool('dlq', 'Fila de mensagens mortas (DLQ)', false, { dlq: true }, { when: c => c.onFail !== 'requeue', hint: 'Guarda o que falhou de vez para análise e reenvio. Sem ela, a mensagem se perde.' }),
      pct('duplicates', 'Mensagens entregues de novo', 0, (v, c) => (c.delivery === 'alo' ? { duplicates: v / 100 } : {}), { step: 0.1, when: c => c.delivery === 'alo', hint: 'Queda do consumidor antes do ack, reenvio do produtor.' }),
      bool('idempotent', 'Consumidor idempotente', false, { idempotent: true, addLat: 1 }, { hint: 'Reconhece a mensagem repetida (inbox ou chave única) e não refaz o trabalho.' }),
      pct('publishFail', 'Publicações que falham', 0, v => ({ publishFail: v / 100 }), { step: 0.1, hint: 'O banco gravou, mas o evento não saiu: processo caiu ou broker fora do ar.' }),
      bool('outbox', 'Outbox no produtor', false, { outbox: true, addLat: 1 }, { hint: 'O evento é gravado na mesma transação e publicado depois: nenhum se perde.' }),
    ]),
  ]),
  define('msg', 'sqs', '📬', 'SQS / Service Bus', 'Fila gerenciada', { buffer: true, capacity: INF, latency: 10, cost: 0, avail: 99.95 }, [
    sel('kind', 'Tipo', 'std', [['std', 'Standard', { perM: 0.4 }], ['fifo', 'FIFO', { capMax: 3000, perM: 0.5 }]], { hint: 'FIFO garante ordem, limitado aqui a 3 mil msgs/s.' }),
    num('batch', 'Lote de envio', 1, '', v => ({ addLat: v > 1 ? 5 : 0, passR: 1 / v, passW: 1 / v }), { min: 1, max: 10 }),
    delivery, depth(120000),
  ]),
  define('msg', 'pubsub', '📣', 'Pub/Sub', 'SNS, EventBridge, Pub/Sub', { buffer: true, capacity: 200000, latency: 15, cost: 0, avail: 99.95 }, [
    num('price', 'Preço', 0.5, 'US$/M', v => ({ perM: v }), { step: 0.1 }),
    pct('filter', 'Descartado por filtro', 0, v => ({ passR: 1 - v / 100, passW: 1 - v / 100 })),
    delivery, depth(1000000),
  ]),
  define('msg', 'streamproc', '🌊', 'Stream Processor', 'Flink, Spark Streaming', { capacity: 25000, latency: 50, cost: 200 }, [
    num('instances', 'Paralelismo', 2, '', v => ({ n: v, red: v }), { min: 1, max: 1000 }),
    num('window', 'Janela', 10, 's', v => ({ addLat: v * 2, passR: 1 / Math.max(v, 1), passW: 1 / Math.max(v, 1) }), { max: 3600, hint: 'Janelas maiores emitem menos agregados.' }),
    num('checkpoint', 'Checkpoint', 60, 's', v => ({ cap: Math.max(0.3, 1 - 5 / Math.max(v, 1)) }), { min: 1, max: 3600, hint: 'Checkpoints frequentes consomem vazão.' }),
    ...autoscaling(20),
  ]),
];
