// Aplicação .NET — peças de uma vertical slice, normalmente geradas pelo analisador
// em tools/dotnet-analyzer, mas também utilizáveis à mão.
import { define } from './define.js';
import { INF, bool, num, pct, resilience, sel } from './params.js';

const code = { capacity: INF, cost: 0, avail: 100 };
const executions = num('executions', 'Execuções por chamada', 1, '×', (v, c) => ({ passR: v, passW: v, repeat: c.parallelRuns ? 1 : v }),
  { min: 1, max: 100000, hint: 'Mais de 1 = chamada dentro de laço (N+1).' });
const parallelRuns = bool('parallelRuns', 'Em paralelo', false, {}, { when: c => c.executions > 1, hint: 'Task.WhenAll: o destino recebe a mesma carga, mas a latência não se soma.' });

// Bloqueio de threads e locks: valem para o use case e para o endpoint que faz tudo sozinho.
const concurrency = [
  bool('blocking', 'Bloqueia threads', false, { cap: 1, conc: 200, tail: 2 }, { hint: '.Result, .Wait() ou I/O síncrono: o thread pool vira o limite.' }),
  sel('lock', 'Lock', 'none', [['none', 'Nenhum'], ['process', 'No processo'], ['distributed', 'Distribuído (Redis)'], ['db', 'No banco']],
    { fx: (v, c) => (v === 'none' ? {} : { capMax: 1000 / Math.max(c.lockMs, 0.01) * c.lockKeys * (v === 'process' ? c.lockPods : 1), addLat: v === 'distributed' ? 2 : v === 'db' ? 1 : 0 }), hint: 'Trechos com lock executam um por vez para cada chave.' }),
  num('lockMs', 'Tempo com o lock', 20, 'ms', null, { min: 0.01, when: c => c.lock !== 'none' }),
  num('lockKeys', 'Chaves simultâneas', 1, '', null, { min: 1, when: c => c.lock !== 'none', hint: '1 = lock global. Travar por id do registro aumenta este número.' }),
  num('lockPods', 'Pods', 1, '', null, { min: 1, when: c => c.lock === 'process', hint: 'O lock em memória vale para cada pod separadamente.' }),
];

// Estimativa didática do tempo de banco, em ms, para uma execução.
export function queryCost(c) {
  const seek = Math.log2(Math.max(c.rows, 2)) * 0.02;
  const scanned = { seek: c.returned, partial: Math.max(c.returned, c.rows * 0.1), scan: c.rows }[c.access];
  const produced = c.returned * c.cartesian;
  const io = seek + scanned * 0.0005 * (1 + c.joins * 0.3) + c.joins * (0.1 + produced * 0.001);
  const write = c.op === 'write' ? 1 + c.writeIndexes * 0.2 : 0;
  const db = c.dbMs > 0 ? c.dbMs : (io + write) * { none: 1, nolock: 0.95, update: 1.3, table: 3 }[c.lockHint];
  const client = produced * c.rowKB * 0.004 * (c.tracking && c.op === 'read' ? 1.6 : 1); // rede + materialização
  return { db, client };
}

export default [
  define('dotnet', 'endpoint', '🎯', 'Endpoint HTTP', 'Controller / Minimal API', { ...code, latency: 1 }, [
    sel('verb', 'Verbo', 'GET', [['GET', 'GET', { emit: 'r' }], ['POST', 'POST', { emit: 'w' }], ['PUT', 'PUT', { emit: 'w' }], ['PATCH', 'PATCH', { emit: 'w' }], ['DELETE', 'DELETE', { emit: 'w' }], ['EVENT', 'Evento / Job', { emit: 'w' }]],
      { hint: 'GET gera leituras; os demais, escritas.' }),
    pct('outputCache', 'Output cache (tela)', 0, (v, c) => (c.verb === 'GET' ? { passR: 1 - v / 100, hit: v } : {}), { hint: 'OutputCache/ResponseCache: só vale para GET.' }),
    num('payloadKB', 'Resposta', 5, 'KB', v => ({ addLat: v * 0.01 }), { step: 0.1, hint: 'Serialização e envio.' }),
    ...concurrency,
    ...resilience(30000),
  ]),
  define('dotnet', 'usecase', '⚡', 'Use Case / Handler', 'Vertical slice, MediatR', { ...code, latency: 1 }, [
    ...concurrency,
    ...resilience(0),
  ]),
  define('dotnet', 'dbquery', '🧾', 'Repositório / Query', 'EF Core, Dapper, ADO.NET', { ...code, latency: 0 }, [
    sel('op', 'Operação', 'read', [['read', 'Leitura', { emit: 'r' }], ['write', 'Escrita', { emit: 'w' }]]),
    num('rows', 'Registros na tabela', 100000, '', (v, c) => {
      const q = queryCost(c), runs = c.parallelRuns ? 1 : c.executions;
      return { addLat: (q.db + q.client) * runs, work: Math.max(1, q.db / 0.5) };
    }, { min: 1, max: 1e12, hint: 'Troque pelo volume real: é o que mais muda o resultado.' }),
    num('returned', 'Registros retornados', 1, '', null, { min: 0, max: 1e9 }),
    sel('access', 'Acesso', 'seek', [['seek', 'Índice (seek)'], ['partial', 'Índice parcial'], ['scan', 'Varredura (scan)']]),
    num('dbMs', 'Tempo medido no banco', 0, 'ms', null, { step: 0.1, hint: '0 = estimar. Vem do plano de execução real ou do Query Store.' }),
    num('joins', 'Joins / Includes', 0, '', null, { max: 50 }),
    num('cartesian', 'Multiplicação de linhas', 1, '×', null, { min: 1, max: 1e6, hint: 'Vários Includes de coleção na mesma query multiplicam as linhas.' }),
    num('rowKB', 'Tamanho da linha', 0.5, 'KB', null, { min: 0.01, step: 0.1 }),
    bool('tracking', 'Change tracking', false, {}, { when: c => c.op === 'read', hint: 'Desligado = AsNoTracking ou projeção.' }),
    num('writeIndexes', 'Índices atualizados', 2, '', null, { max: 100, when: c => c.op === 'write' }),
    sel('lockHint', 'Lock no banco', 'none', [['none', 'Padrão'], ['nolock', 'NOLOCK'], ['update', 'UPDLOCK / Serializable'], ['table', 'TABLOCK']]),
    executions, parallelRuns,
  ]),
  define('dotnet', 'httpcall', '🔗', 'Cliente de integração', 'HttpClient, Refit, gRPC', { ...code, latency: 1 }, [
    executions, parallelRuns, ...resilience(100000),
  ]),
];
