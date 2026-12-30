import { WRITE } from './traffic.js';

export default {
  id: 'payments', icon: '💸', title: 'Plataforma de pagamentos', cat: 'Comércio & Finanças', level: 'Avançado',
  desc: 'Consistência antes de tudo: idempotência, ledger em SQL distribuído, antifraude e liquidação assíncrona.',
  load: { rps: 2000, users: 3000000, burst: 3, readPct: 30, p99: 1800 },
  nodes: [
    ['waf', 'waf', 1, 1], ['gw', 'apigateway', 2, 1, 'API Gateway', { jwt: true, instances: 2 }], ['pay', 'microservice', 3, 1, 'Payment Service', { instances: 4, timeout: 5000 }],
    ['idem', 'redis', 4, 0, 'Chaves de idempotência', { cacheHit: 0, persistence: 'aof', replicas: 1 }], ['fraud', 'inference', 4, 1, 'Antifraude (ML)', { instances: 10 }],
    ['ledger', 'newsql', 4, 2, 'Ledger', { instances: 5 }], ['psp', 'payment', 4, 3, 'Adquirente', { capacity: 4000 }],
    ['kafka', 'kafka', 5, 2, 'Outbox'], ['settle', 'worker', 6, 2, 'Liquidação', { instances: 6 }], ['hook', 'notification', 6, 3, 'Webhooks'],
    ['hsm', 'vault', 5, 0, 'KMS / HSM', { hsm: true, instances: 2 }],
  ],
  edges: [['in', 'waf'], ['waf', 'gw'], ['gw', 'pay'], ['pay', 'idem'], ['idem', 'hsm', { ratio: 10 }], ['pay', 'fraud', WRITE], ['pay', 'ledger'], ['pay', 'psp', WRITE], ['ledger', 'kafka', { traffic: 'write', async: true }], ['kafka', 'settle'], ['kafka', 'hook']],
  notes: ['A chave de idempotência torna seguro repetir a mesma cobrança.', 'O padrão outbox publica o evento na mesma transação que grava o ledger.', 'O P99 é dominado pela adquirente, que está fora do seu controle.'],
  tries: ['Mude o ledger para Multi-região: mais disponibilidade, escrita bem mais lenta.', 'Degrade a Adquirente e observe o P99.'],
};
