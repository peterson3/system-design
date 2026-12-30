import { READ, WRITE, ASYNC } from './traffic.js';

export default {
  id: 'cqrs', icon: '🪞', title: 'CQRS com Event Sourcing', cat: 'Corporativo', level: 'Avançado',
  desc: 'Modelos separados de escrita e leitura: eventos são a fonte da verdade e alimentam projeções.',
  load: { rps: 4000, users: 1000000, burst: 4, readPct: 80, p99: 200 },
  nodes: [
    ['gw', 'apigateway', 1, 1], ['cmd', 'microservice', 2, 2, 'Command API', { instances: 2 }], ['qry', 'microservice', 2, 0, 'Query API', { instances: 4 }],
    ['es', 'postgres', 3, 2, 'Event Store'], ['kafka', 'kafka', 4, 2, 'Eventos de domínio'],
    ['p1', 'worker', 5, 1, 'Projeção de leitura', { instances: 4 }], ['p2', 'worker', 5, 3, 'Projeção de busca', { instances: 4 }],
    ['mongo', 'mongodb', 6, 0, 'Read Model'], ['search', 'elasticsearch', 6, 3, 'Índice de busca'],
  ],
  edges: [['in', 'gw'], ['gw', 'cmd', WRITE], ['gw', 'qry', READ], ['cmd', 'es'], ['es', 'kafka', ASYNC], ['kafka', 'p1'], ['kafka', 'p2'], ['p1', 'mongo'], ['p2', 'search'], ['qry', 'mongo']],
  notes: ['Leitura e escrita escalam de forma independente.', 'O preço é a consistência eventual: a projeção atrasa quando a fila cresce.', 'Novas projeções podem ser reconstruídas reprocessando os eventos.'],
  tries: ['Derrube a Projeção de leitura: a API continua, mas a fila acumula.', 'Restaure a projeção e observe a fila drenar.'],
};
