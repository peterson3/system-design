export default {
  id: 'batch-window', icon: '🗓️', title: 'Batch do Control-M × API', cat: 'Corporativo', level: 'Intermediário',
  desc: 'A API de pedidos e dois jobs do Control-M gravam no mesmo SQL Server. O fechamento começa no horário de pico.',
  load: { rps: 1200, users: 180000, burst: 2, readPct: 80, p99: 200, maxErr: 1 },
  nodes: [
    ['gw', 'apigateway', 1, 0], ['api', 'k8s', 2, 0, 'Pedidos API', { instances: 4 }],
    ['get', 'endpoint', 3, 0, 'GET /pedidos/{id}'], ['post', 'endpoint', 3, 1, 'POST /pedidos', { verb: 'POST' }],
    ['ler', 'dbquery', 4, 0, 'PedidoRepository.Obter', { rows: 5000000, tracking: false }], ['gravar', 'dbquery', 4, 1, 'PedidoRepository.Salvar', { op: 'write', rows: 5000000 }],
    ['fech', 'controlm', 1, 2, 'Fechamento diário'], ['preco', 'controlm', 1, 3, 'Carga de preços'],
    ['fechq', 'dbquery', 4, 2, 'Fechamento: atualizar pedido', { op: 'write', rows: 5000000, writeIndexes: 4 }], ['precoq', 'dbquery', 4, 3, 'Preços: gravar lote', { op: 'write', rows: 200000 }],
    ['db', 'sqlserver', 5, 1, 'SQL Server de Pedidos', { cores: 8 }],
  ],
  edges: [['in', 'gw'], ['gw', 'api'], ['api', 'get', { ratio: 85 }], ['api', 'post', { ratio: 15 }], ['get', 'ler'], ['post', 'gravar'], ['ler', 'db'], ['gravar', 'db'],
    ['in', 'fech', { ratio: 0.01, async: true }], ['in', 'preco', { ratio: 0.01, async: true }], ['fech', 'fechq'], ['preco', 'precoq'], ['fechq', 'db'], ['precoq', 'db']],
  day: { curve: 'comercial', jobs: [['fech', '09:00', 90, 3000000], ['preco', '02:00', 60, 1500000]] },
  notes: ['Abra 🧪 Laboratório → Janela do Control-M para ver o dia inteiro.', 'O job e a API não se chamam, mas disputam o mesmo banco.', 'A janela considera a carga de cada hora: o mesmo job pode ser inofensivo às 2h e derrubar a API às 9h.'],
  tries: ['Na janela, clique em “Mover para” e veja o conflito sumir.', 'Dobre os registros do fechamento: ele ainda cabe na madrugada?', 'Troque a curva para “Pico à noite” e procure outro horário.'],
};
