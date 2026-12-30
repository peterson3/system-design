export default {
  id: 'services-http', icon: '🔗', title: 'Dois serviços: chamada direta (HTTP)', cat: 'Corporativo', level: 'Básico',
  desc: 'O Pedidos chama o Estoque por HTTP e espera a resposta. Cada serviço abre recolhido em um cartão.',
  load: { rps: 300, users: 200000, burst: 3, readPct: 30, p99: 300, maxErr: 1 },
  nodes: [
    ['gw', 'apigateway', 1, 1], ['ped', 'microservice', 2, 1, 'Pedidos API', { instances: 3 }], ['criar', 'usecase', 3, 1, 'Criar pedido'],
    ['pedq', 'dbquery', 4, 0, 'PedidoRepository.Salvar', { op: 'write' }], ['peddb', 'sqlserver', 5, 0, 'Banco de Pedidos'],
    ['cli', 'httpcall', 4, 1, 'EstoqueClient.Reservar'],
    ['est', 'microservice', 5, 1, 'Estoque API', { instances: 3 }], ['res', 'usecase', 6, 1, 'Reservar itens'],
    ['estq', 'dbquery', 7, 1, 'EstoqueRepository.Reservar', { op: 'write' }], ['estdb', 'sqlserver', 8, 1, 'Banco de Estoque'],
  ],
  services: { Pedidos: ['ped', 'criar', 'pedq', 'peddb', 'cli'], Estoque: ['est', 'res', 'estq', 'estdb'] },
  collapsed: ['ped', 'est'],
  edges: [['in', 'gw'], ['gw', 'ped'], ['ped', 'criar'], ['criar', 'pedq'], ['pedq', 'peddb'], ['criar', 'cli'], ['cli', 'est'], ['est', 'res'], ['res', 'estq'], ['estq', 'estdb']],
  notes: ['Clique no ＋N de um cartão para abrir o serviço. “Expandir tudo” mostra os dois.', 'A chamada é síncrona: a latência do Estoque soma na resposta do Pedidos.', 'Se o Estoque cai, o Pedidos falha junto.'],
  tries: ['Selecione o Estoque API, mude a saúde para “Fora do ar” e simule: os pedidos falham.', 'Faça o mesmo no exemplo com RabbitMQ e compare.', 'Clique em 💥 Falhas para ver o efeito de cada queda.'],
};
