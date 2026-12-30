// Gera um teste de carga k6 com as rotas e os pesos do design. O resumo dele volta pela calibração.
import { COMP_DEFS } from '../components/index.js';
import { run } from './run.js';

const VERBS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];
// Endpoints que recebem tráfego de fora; os chamados por outro serviço não entram.
export function routes(design) {
  const by = new Map(design.nodes.map(n => [n.id, n])), seen = new Set([0]), stack = [0], found = [];
  while (stack.length) {
    const from = stack.pop();
    for (const e of design.edges.filter(x => x.from === from && !seen.has(x.to))) {
      seen.add(e.to); const n = by.get(e.to);
      if (n.type === 'endpoint') { if (VERBS.includes(n.config.verb)) found.push(n); } else if (['compute', 'edge'].includes(COMP_DEFS[n.type].cat)) stack.push(n.id);
    }
  }
  const flow = run(design, design.load, { seconds: 5 }).byId, total = found.reduce((s, n) => s + flow.get(n.id).rps, 0);
  return found.map(n => { const m = /^(GET|POST|PUT|PATCH|DELETE)\s+(\/\S*)/.exec(n.name); return { id: n.id, method: n.config.verb, name: n.name, path: m ? m[2] : null, weight: total ? flow.get(n.id).rps / total * 100 : 100 / found.length }; }).filter(r => r.weight > 0).sort((a, b) => b.weight - a.weight);
}

const quote = s => `'${String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/[\r\n\u2028\u2029]+/g, ' ')}'`;
const template = s => s.replace(/[\\`]/g, '\\$&').replace(/\$\{/g, '\\${');
// /orders/{id:int} → `/orders/${param('id')}`
const url = path => '`' + path.split(/(\{[^}]*\})/).map(p => (p.startsWith('{') ? `\${param(${quote(p.slice(1, -1).replace(/^\*+/, '').split(/[:?=]/)[0])})}` : template(p))).join('') + '`';

export function k6Script(design, { minutes = 5 } = {}) {
  const list = routes(design);
  if (!list.length) throw new Error('o design não tem endpoints HTTP ligados à entrada; abra um repositório ou adicione o componente Endpoint HTTP');
  const { rps, p99, maxErr, burst } = design.load, rate = Math.max(1, Math.round(rps)), writes = list.some(r => r.method !== 'GET'), params = [...new Set(list.flatMap(r => [...(r.path || '').matchAll(/\{\**([^}:?=]+)/g)].map(m => m[1])))];
  const w = v => +v.toFixed(3) || 0.001;
  return `// Gerado pelo SysDesign Simulator. sysdesign-k6 rps=${rate}
// ${(design.title || 'Design').replace(/[\r\n\u2028\u2029]+/g, ' ')}: ${list.length} rota${list.length > 1 ? 's' : ''}, com os pesos do diagrama.
//
//   k6 run -e BASE_URL=https://seu-ambiente-de-teste carga.js${writes ? '\n//\n// Só as rotas GET rodam assim. Para incluir as que gravam dados, acrescente -e ALLOW_WRITES=1.' : ''}
//
// Opcionais: -e RPS=${rate}  -e DURATION=${minutes}m  -e TOKEN=...  -e PROFILE=stress (sobe até ${burst}× a carga)
// No fim é gravado o arquivo resumo.json. Importe-o em 📏 Medições para calibrar o diagrama.
import http from 'k6/http';
import { check } from 'k6';

const BASE_URL = (__ENV.BASE_URL || '').replace(/\\/+$/, '');
if (!BASE_URL) throw new Error('Informe o ambiente: k6 run -e BASE_URL=https://... carga.js');
const RPS = Number(__ENV.RPS || ${rate}), DURATION = __ENV.DURATION || '${minutes}m';
${writes ? "const ALLOW_WRITES = __ENV.ALLOW_WRITES === '1'; // sem isso, só as rotas GET rodam\n" : ''}
// Valores usados nas rotas. Troque por ids que existem no ambiente testado: ids inexistentes medem só o caminho do 404.
const PARAMS = {${params.map(p => `\n  ${/^[A-Za-z_]\w*$/.test(p) ? p : quote(p)}: ['1', '2', '3'],`).join('')}${params.length ? '\n' : ''}};
const param = name => encodeURIComponent(PARAMS[name][Math.floor(Math.random() * PARAMS[name].length)]);

const ROUTES = [
${list.map(r => `  { weight: ${w(r.weight)}, name: ${quote(r.name)}, method: '${r.method}', url: () => ${r.path ? url(r.path) : "'/' /* TODO: caminho desta rota */"}${['POST', 'PUT', 'PATCH'].includes(r.method) ? ', body: () => ({ /* TODO: corpo válido */ })' : ''} },`).join('\n')}
]${writes ? ".filter(r => ALLOW_WRITES || r.method === 'GET');\nif (!ROUTES.length) throw new Error('Todas as rotas gravam dados: confirme com -e ALLOW_WRITES=1')" : ''};
const TOTAL = ROUTES.reduce((sum, r) => sum + r.weight, 0);
function pick() {
  let n = Math.random() * TOTAL;
  return ROUTES.find(r => (n -= r.weight) < 0) || ROUTES[0];
}

const vus = Math.max(10, Math.ceil(RPS * ${Math.max(0.1, +(p99 / 1000).toFixed(2))}));
const scenario = __ENV.PROFILE === 'stress'
  ? { executor: 'ramping-arrival-rate', startRate: Math.ceil(RPS / 2), timeUnit: '1s', stages: [{ target: RPS, duration: '1m' }, { target: RPS * ${burst}, duration: DURATION }, { target: 0, duration: '30s' }] }
  : { executor: 'constant-arrival-rate', rate: RPS, timeUnit: '1s', duration: DURATION };

export const options = {
  scenarios: { carga: { ...scenario, preAllocatedVUs: vus, maxVUs: vus * 10 } },
  summaryTrendStats: ['avg', 'min', 'med', 'p(95)', 'p(99)', 'max'],
  thresholds: {
    http_req_duration: ['p(99)<${p99}'],
    http_req_failed: ['rate<=${+(maxErr / 100).toPrecision(4)}'],
    // um limite por rota: é o que faz o k6 separar cada uma no resumo
    ...Object.fromEntries(ROUTES.flatMap(r => [[\`http_req_duration{name:\${r.name}}\`, ['max>=0']], [\`http_reqs{name:\${r.name}}\`, ['count>=0']], [\`http_req_failed{name:\${r.name}}\`, ['rate>=0']]])),
  },
};

export default function () {
  const r = pick(), headers = { 'Content-Type': 'application/json' };
  if (__ENV.TOKEN) headers.Authorization = \`Bearer \${__ENV.TOKEN}\`;
  const res = http.request(r.method, BASE_URL + r.url(), r.body ? JSON.stringify(r.body()) : null, { headers, tags: { name: r.name } });
  check(res, { 'respondeu sem erro': x => x.status > 0 && x.status < 400 });
}

export function handleSummary(data) {
  const m = data.metrics, line = (k, v) => \`  \${k}: avg \${v.avg.toFixed(0)}ms  p99 \${v['p(99)'].toFixed(0)}ms\\n\`;
  const rows = Object.keys(m).filter(k => k.startsWith('http_req_duration{name:') && m[k].values.max > 0).map(k => line(k.slice(23, -1), m[k].values));
  return { 'resumo.json': JSON.stringify(data, null, 2), stdout: \`\\n\${m.http_reqs.values.rate.toFixed(1)} req/s, \${(m.http_req_failed.values.rate * 100).toFixed(2)}% de erro\\n\${rows.join('')}\\nResumo gravado em resumo.json\\n\` };
}
`;
}
