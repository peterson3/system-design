// IA
import { define } from './define.js';
import { autoscaling, bool, cacheHit, instances, num, resilience, sel } from './params.js';

export default [
  define('ai', 'llm', '🧠', 'LLM', 'API ou modelo próprio', { capacity: 50, latency: 300, cost: 0, tail: 2.5, avail: 99.5 }, [
    instances('Réplicas / cotas'),
    num('inTokens', 'Tokens de entrada', 1500, '', (v, c) => ({ addLat: v * 0.05, perM: v * c.inPrice }), { min: 1 }),
    num('outTokens', 'Tokens de saída', 300, '', (v, c) => ({ addLat: c.stream ? 0 : v / c.tps * 1000, cap: 300 / v, perM: v * c.outPrice }), { min: 1 }),
    num('tps', 'Velocidade', 80, 'tok/s', null, { min: 1 }),
    num('inPrice', 'Preço entrada', 3, 'US$/M tok', null, { step: 0.1 }),
    num('outPrice', 'Preço saída', 15, 'US$/M tok', null, { step: 0.1 }),
    bool('stream', 'Streaming', true, {}, { hint: 'Com streaming, a latência medida é a do primeiro token.' }),
    cacheHit(0, 'Cache semântico'), ...resilience(60000),
  ]),
  define('ai', 'inference', '🤖', 'Inferência de ML', 'Embeddings, ranking, visão', { capacity: 300, latency: 30, cost: 500 }, [
    instances(),
    sel('hw', 'Hardware', 'gpu', [['cpu', 'CPU', { cap: 0.15, lat: 4, cost: 0.25 }], ['gpu', 'GPU'], ['gpu2', 'GPU topo de linha', { cap: 4, lat: 0.5, cost: 5 }]]),
    num('batch', 'Batch size', 1, '', v => ({ cap: v ** 0.6, lat: 1 + (v - 1) * 0.08 }), { min: 1, max: 512, hint: 'Lotes maiores usam melhor a GPU, com mais latência.' }),
    sel('quant', 'Precisão', 'fp16', [['fp32', 'FP32', { cap: 0.55, lat: 1.6 }], ['fp16', 'FP16'], ['int8', 'INT8', { cap: 1.7, lat: 0.65 }]]),
    ...autoscaling(), ...resilience(5000),
  ]),
];
