import { ASYNC } from './traffic.js';

export default {
  id: 'services-rabbitmq', icon: '🐰', title: 'Serviços por pub/sub (RabbitMQ)', cat: 'Corporativo', level: 'Básico',
  desc: 'O Pedidos publica um evento no RabbitMQ e responde na hora. Estoque e Avisos consomem no próprio ritmo.',
  load: { rps: 300, users: 200000, burst: 3, readPct: 30, p99: 200, maxErr: 1 },
  nodes: [
    ['gw', 'apigateway', 1, 1], ['ped', 'microservice', 2, 1, 'Pedidos API', { instances: 3 }], ['criar', 'usecase', 3, 1, 'Criar pedido'],
    ['pedq', 'dbquery', 4, 0, 'PedidoRepository.Salvar', { op: 'write' }], ['peddb', 'sqlserver', 5, 0, 'Banco de Pedidos'],
    ['prod', 'usecase', 4, 1, 'Producer: PedidoCriado'],
    ['mq', 'rabbitmq', 5, 1, 'RabbitMQ', { exchange: 'fanout', queueType: 'quorum', instances: 3, onFail: 'retry', maxRetries: 3, retryDelay: 10, dlq: true, idempotent: true, outbox: true }],
    ['est', 'worker', 6, 0, 'Consumer do Estoque', { instances: 4 }], ['res', 'usecase', 7, 0, 'Reservar itens'], ['estq', 'dbquery', 8, 0, 'EstoqueRepository.Reservar', { op: 'write' }], ['estdb', 'sqlserver', 9, 0, 'Banco de Estoque'],
    ['not', 'worker', 6, 2, 'Consumer de Avisos', { instances: 4 }], ['env', 'usecase', 7, 2, 'Avisar cliente'], ['mail', 'thirdparty', 8, 2, 'Provedor de e-mail'],
  ],
  services: { Pedidos: ['ped', 'criar', 'pedq', 'peddb', 'prod'], Estoque: ['est', 'res', 'estq', 'estdb'], Avisos: ['not', 'env', 'mail'] },
  collapsed: ['ped', 'est', 'not'],
  edges: [['in', 'gw'], ['gw', 'ped'], ['ped', 'criar'], ['criar', 'pedq'], ['pedq', 'peddb'], ['criar', 'prod'], ['prod', 'mq', ASYNC], ['mq', 'est'], ['mq', 'not'], ['est', 'res'], ['res', 'estq'], ['estq', 'estdb'], ['not', 'env'], ['env', 'mail']],
  notes: ['Clique no ＋N de um cartão para abrir o serviço. “Expandir tudo” mostra todos.', 'A exchange fanout entrega uma cópia do evento a cada consumidor.', 'O Pedidos não espera: se um consumidor cai, a fila acumula e ninguém percebe na API.', 'O preço é a consistência eventual: o estoque é reservado depois da resposta.', 'A fila tenta de novo 3 vezes, com 10 s de espera, e no fim guarda a mensagem na DLQ. O outbox garante que o evento saia.'],
  tries: ['Selecione o Consumer do Estoque, mude a saúde para “Fora do ar” e simule: a API continua e a fila cresce.', 'Restaure o consumidor e veja a fila drenar.', 'No RabbitMQ, troque “Se o consumidor falhar” para “Volta para a fila na hora” e suba a taxa de erro do provedor de e-mail.', 'Compare com o exemplo de chamada direta (HTTP).'],
};
