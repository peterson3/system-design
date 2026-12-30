// Processamento
import { define } from './define.js';
import { autoscaling, bool, cores, instances, num, pct, resilience, sel } from './params.js';

const lang = sel('runtime', 'Runtime', 'jvm', [
  ['go', 'Go / Rust', { cap: 1.6, tail: 0.75 }], ['jvm', 'Java / .NET'], ['node', 'Node.js', { cap: 0.9 }], ['python', 'Python / Ruby', { cap: 0.45, lat: 1.2 }]]);
const threads = (def = 200) => num('threads', 'Concorrência', def, '', v => ({ conc: v }), { min: 1, max: 100000, hint: 'Requisições simultâneas por instância: capacidade ≤ concorrência ÷ latência.' });

export default [
  define('compute', 'apiserver', '⚙️', 'API Server', 'REST / gRPC', { capacity: 1000, latency: 50, cost: 70 }, [
    instances(), cores(4), lang, threads(),
    sel('protocol', 'Protocolo', 'rest', [['rest', 'REST / JSON'], ['grpc', 'gRPC', { cap: 1.4, lat: 0.85 }], ['soap', 'SOAP / XML', { cap: 0.6, lat: 1.3 }]]),
    ...autoscaling(), ...resilience(),
  ]),
  define('compute', 'microservice', '🧩', 'Microsserviço', 'Domínio isolado', { capacity: 2000, latency: 20, cost: 50 }, [
    instances(), cores(2), lang, threads(), ...autoscaling(), ...resilience(1000),
  ]),
  define('compute', 'k8s', '☸️', 'Cluster Kubernetes', 'Pods + HPA', { capacity: 800, latency: 25, cost: 20 }, [
    num('instances', 'Pods', 3, '', v => ({ n: v, red: v }), { min: 1, max: 5000 }),
    num('podsPerNode', 'Pods por node', 10, '', v => ({ cap: v > 15 ? 15 / v : 1, cost: 10 / v }), { min: 1, max: 250, hint: 'Mais pods por node é mais barato, mas acima de 15 eles disputam CPU.' }),
    num('cpuLimit', 'Limite de CPU', 500, 'mCPU', v => ({ cap: (v / 500) ** 0.9 }), { min: 50, max: 64000 }),
    num('control', 'Plano de controle', 73, 'US$/mês', v => ({ addCost: v })),
    ...autoscaling(30), ...resilience(1000),
  ]),
  define('compute', 'worker', '🔧', 'Worker', 'Processamento assíncrono', { capacity: 500, latency: 200, cost: 50 }, [
    instances(), threads(500),
    num('batch', 'Tamanho do lote', 1, '', v => ({ passR: 1 / v, passW: 1 / v, cap: v ** 0.3, addLat: v * 0.5 }), { min: 1, max: 10000, hint: 'Lotes reduzem chamadas ao próximo componente.' }),
    ...autoscaling(), ...resilience(30000),
  ]),
  define('compute', 'serverless', 'λ', 'Serverless Fn', 'Lambda, Azure Functions', { capacity: 100000, latency: 80, cost: 0, avail: 99.95 }, [
    num('concurrency', 'Concorrência máx.', 1000, '', v => ({ conc: v }), { min: 1, max: 100000, hint: 'Capacidade ≤ concorrência ÷ latência.' }),
    num('memoryMB', 'Memória', 512, 'MB', (v, c) => ({ lat: (512 / v) ** 0.5, perM: 0.2 + v / 1024 * c.latency / 1000 * 16.67 }), { min: 128, max: 10240, step: 64, hint: 'Mais memória traz mais CPU, e custa mais por ms.' }),
    pct('coldPct', 'Cold starts', 1, (v, c) => ({ coldPct: v, coldMs: c.coldMs }), { step: 0.1 }),
    num('coldMs', 'Tempo de cold start', 400, 'ms', null),
    num('provisioned', 'Provisionada', 0, 'inst.', v => ({ addCost: v * 5.5, coldCut: v }), { hint: 'Cada instância pré-aquecida elimina 1% dos cold starts.', max: 10000 }),
    ...resilience(15000),
  ]),
  define('compute', 'websocket', '🔌', 'WebSocket Server', 'Conexões persistentes', { capacity: 10000, latency: 5, cost: 80 }, [
    instances(),
    num('connections', 'Conexões por nó', 50000, '', (v, c) => ({ capMax: v * c.msgRate }), { min: 1, max: 5000000 }),
    num('msgRate', 'Msgs/s por conexão', 0.5, '', null, { min: 0.001, step: 0.1 }),
    num('heartbeat', 'Heartbeat', 30, 's', (v, c) => ({ cap: Math.max(0.2, 1 - c.connections / Math.max(v, 1) / 50000) }), { min: 1, max: 600, hint: 'Heartbeats frequentes consomem capacidade.' }),
    ...autoscaling(), ...resilience(),
  ]),
  define('compute', 'graphql', '◈', 'GraphQL / BFF', 'Agregação de APIs', { capacity: 1500, latency: 15, cost: 70 }, [
    instances(),
    num('depth', 'Profundidade média', 3, 'níveis', v => ({ cap: 3 / v, lat: v / 3 }), { min: 1, max: 20 }),
    bool('dataloader', 'DataLoader', true, {}, { off: { passR: 3, addLat: 20 }, hint: 'Sem ele, o problema N+1 triplica as leituras downstream.' }),
    bool('persisted', 'Queries persistidas', false, { cap: 1.25, lat: 0.9 }),
    ...autoscaling(), ...resilience(),
  ]),
  define('compute', 'scheduler', '⏰', 'Scheduler / Cron', 'Airflow, Quartz, jobs', { capacity: 200, latency: 500, cost: 40 }, [
    instances(),
    num('jobs', 'Jobs paralelos', 200, '', v => ({ conc: v }), { min: 1, max: 100000 }),
    bool('leader', 'Eleição de líder', true, { red: 2, addLat: 5 }),
    ...resilience(60000),
  ]),
  define('compute', 'controlm', '🗓️', 'Control-M', 'Orquestração de jobs batch (BMC)', { capacity: 100, latency: 1000, cost: 800, avail: 99.9 }, [
    num('instances', 'Agentes', 2, '', v => ({ n: v, red: v }), { min: 1, max: 1000 }),
    num('jobs', 'Jobs simultâneos por agente', 50, '', v => ({ conc: v }), { min: 1, max: 10000, hint: 'Capacidade ≤ jobs simultâneos ÷ duração.' }),
    num('polling', 'Intervalo de verificação', 0, 's', v => ({ addLat: v * 500 }), { max: 3600, hint: 'O job espera, em média, metade do intervalo para iniciar.' }),
    num('chain', 'Jobs encadeados', 1, '', v => ({ lat: v, cap: 1 / v }), { min: 1, max: 1000, hint: 'Predecessores no mesmo folder: as durações se somam.' }),
    num('resource', 'Recurso quantitativo', 0, 'vagas', (v, c) => (v ? { capMax: v * 1000 / Math.max(c.latency * c.chain, 0.001) / c.instances } : {}), { hint: '0 = sem limite. Limita quantos jobs usam o mesmo recurso ao mesmo tempo.' }),
    num('records', 'Registros por execução', 1, '', v => ({ passR: v, passW: v }), { min: 1, max: 1000000, hint: 'Cada job gera este número de chamadas ao próximo componente.' }),
    bool('ha', 'Servidor em alta disponibilidade', true, { red: 2, cost: 1.4 }),
    ...resilience(0),
  ]),
  define('compute', 'transcoder', '🎞️', 'Media Transcoder', 'FFmpeg, MediaConvert', { capacity: 5, latency: 30000, cost: 400 }, [
    instances(), threads(1000),
    bool('gpu', 'Aceleração GPU', false, { cap: 6, lat: 0.2, cost: 3 }),
    num('renditions', 'Resoluções', 4, '', v => ({ cap: 4 / v, lat: v / 4 }), { min: 1, max: 20 }),
    sel('codec', 'Codec', 'h264', [['h264', 'H.264'], ['h265', 'H.265', { cap: 0.4, lat: 2.5 }], ['av1', 'AV1', { cap: 0.15, lat: 6 }]]),
    ...autoscaling(20), ...resilience(0),
  ]),
];
