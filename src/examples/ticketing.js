export default {
  id: 'ticketing', icon: '🎟️', title: 'Venda de ingressos', cat: 'Comércio & Finanças', level: 'Intermediário',
  desc: 'Abertura de vendas de um show: pico extremo, estoque limitado e sala de espera para proteger o núcleo.',
  load: { rps: 8000, users: 2000000, burst: 15, readPct: 60, p99: 700 },
  nodes: [
    ['cdn', 'cdn', 1, 1, 'CDN (página estática)', { cacheHit: 90, pops: 20 }], ['rl', 'ratelimiter', 2, 1, 'Sala de espera', { rateLimit: 6000 }],
    ['api', 'k8s', 3, 1, 'Reserva API', { instances: 6, autoscale: true, maxInstances: 40 }], ['lock', 'redis', 4, 0, 'Lock de assentos', { cacheHit: 0 }],
    ['db', 'sqlserver', 5, 0, 'Assentos', { hekaton: true, cores: 16 }], ['q', 'rabbitmq', 4, 2, 'Pedidos'], ['w', 'worker', 5, 2, 'Emissão', { instances: 10 }], ['pay', 'payment', 6, 2, 'Pagamento', { capacity: 5000 }],
  ],
  edges: [['in', 'cdn'], ['cdn', 'rl'], ['rl', 'api'], ['api', 'lock'], ['lock', 'db'], ['api', 'q', { traffic: 'write', async: true }], ['q', 'w'], ['w', 'pay']],
  notes: ['Rejeitar cedo (429) é melhor do que deixar tudo cair.', 'O lock em Redis reserva o assento por alguns minutos, sem segurar transação no banco.'],
  tries: ['Dispare a rajada de 15× com e sem limite na Sala de espera.', 'Desligue o auto scaling da Reserva API.'],
};
