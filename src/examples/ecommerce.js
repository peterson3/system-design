import { READ, WRITE, ASYNC } from './traffic.js';

export default {
  id: 'ecommerce', icon: '🛒', title: 'E-commerce em microsserviços', cat: 'Comércio & Finanças', level: 'Avançado',
  desc: 'Catálogo com leitura pesada, checkout transacional e processamento de pedidos orientado a eventos.',
  load: { rps: 6000, users: 5000000, burst: 5, readPct: 92, p99: 1500 },
  nodes: [
    ['cdn', 'cdn', 1, 1, 'CDN', { cacheHit: 60 }], ['gw', 'apigateway', 2, 1, 'API Gateway', { rateLimit: 9000, jwt: true }],
    ['cat', 'microservice', 3, 0, 'Catálogo', { instances: 3 }], ['order', 'microservice', 3, 2, 'Checkout', { instances: 2, retries: 2, breaker: true, timeout: 3000 }],
    ['redis', 'redis', 4, 0, 'Cache de catálogo'], ['es', 'elasticsearch', 5, 0, 'Busca de produtos'],
    ['sql', 'sqlserver', 4, 1, 'Pedidos (SQL Server)', { replicas: 1, commit: 'sync' }], ['pay', 'payment', 4, 2, 'Pagamento', { errorRate: 1 }],
    ['kafka', 'kafka', 4, 3, 'Eventos de pedido'], ['stock', 'worker', 5, 2, 'Estoque', { instances: 3 }], ['mail', 'notification', 5, 3, 'E-mail', { channel: 'email' }],
    ['pg', 'postgres', 6, 2, 'Estoque (DB)'],
  ],
  edges: [['in', 'cdn'], ['cdn', 'gw'], ['gw', 'cat', READ], ['gw', 'order', WRITE], ['cat', 'redis'], ['redis', 'es'], ['order', 'sql'], ['order', 'pay'], ['order', 'kafka', ASYNC], ['kafka', 'stock'], ['kafka', 'mail'], ['stock', 'pg']],
  notes: ['O caminho de compra fica isolado do de navegação.', 'Retries com circuit breaker contornam os erros esporádicos do gateway de pagamento.', 'Estoque e e-mail são assíncronos: não atrasam o checkout.'],
  tries: ['Simule Black Friday com a rajada: o rate limit protege a origem.', 'Coloque o Pagamento em Fora do ar e veja quem é afetado.', 'Zere os retries do Checkout e compare a taxa de erro.'],
};
