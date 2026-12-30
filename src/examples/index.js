// ─── BIBLIOTECA DE SYSTEM DESIGNS ────────────────────────────────────────────
// Cada arquivo descreve um design:
//   nodes: [chave, tipo, coluna, linha, nome?, config?]
//   services: { nome: [chaves] } e collapsed: [chaves]   — opcionais: serviços e quais abrem recolhidos
//   day: { curve, jobs: [[chave, 'HH:MM', minutos, registros]] }              — opcional: agenda dos jobs
//   edges: [de, para, { ratio, traffic, async }?]   — 'in' é a Internet
import { COMP_DEFS, makeConfig } from '../components/index.js';
import { minutesOf } from '../lab/day.js';
import { arrange } from '../lab/groups.js';
import threeTier from './three-tier.js';
import urlShortener from './url-shortener.js';
import serverlessApi from './serverless-api.js';
import typeahead from './typeahead.js';
import erpSqlserver from './erp-sqlserver.js';
import batchWindow from './batch-window.js';
import servicesHttp from './services-http.js';
import servicesRabbitmq from './services-rabbitmq.js';
import cqrs from './cqrs.js';
import socialFeed from './social-feed.js';
import videoStreaming from './video-streaming.js';
import fileSync from './file-sync.js';
import ecommerce from './ecommerce.js';
import payments from './payments.js';
import ticketing from './ticketing.js';
import chat from './chat.js';
import rideSharing from './ride-sharing.js';
import notifications from './notifications.js';
import iot from './iot.js';
import analytics from './analytics.js';
import rag from './rag.js';

export const EXAMPLE_CATS = ['Fundamentos', 'Corporativo', 'Social & Mídia', 'Comércio & Finanças', 'Tempo real & IoT', 'Dados & IA'];

export const EXAMPLES = [
  threeTier,
  urlShortener,
  serverlessApi,
  typeahead,
  erpSqlserver,
  batchWindow,
  servicesHttp,
  servicesRabbitmq,
  cqrs,
  socialFeed,
  videoStreaming,
  fileSync,
  ecommerce,
  payments,
  ticketing,
  chat,
  rideSharing,
  notifications,
  iot,
  analytics,
  rag,
];

// Converte um exemplo no mesmo formato usado para salvar/importar designs.
export function buildExample(ex) {
  const COL = 200, ROW = 135, ids = { in: 0 };
  const serviceOf = key => Object.keys(ex.services || {}).find(s => ex.services[s].includes(key)) || '';
  const rows = ex.nodes.map(n => n[3]);
  const nodes = ex.nodes.map(([key, type, col, row, name, config], i) => {
    ids[key] = i + 1;
    return { id: i + 1, type, name: name || COMP_DEFS[type].label, x: 40 + col * COL, y: 60 + row * ROW, config: makeConfig(type, config), repo: serviceOf(key) };
  });
  return {
    version: 1, title: ex.title, desc: ex.desc, notes: ex.notes, tries: ex.tries, load: { ...ex.load },
    ...(ex.day ? { day: { curve: ex.day.curve, jobs: ex.day.jobs.map(([key, start, minutes, records]) => ({ node: ids[key], start: minutesOf(start), minutes, records })) } } : {}),
    entry: { x: 60, y: 60 + (Math.min(...rows) + Math.max(...rows)) / 2 * ROW },
    nodes,
    edges: ex.edges.map(([from, to, o]) => ({ from: ids[from], to: ids[to], ratio: 100, traffic: 'all', async: false, ...o })),
  };
}
// Como abre no canvas: com os serviços recolhidos, se o exemplo pedir.
export function openingDesign(ex) {
  const d = buildExample(ex), idOf = key => ex.nodes.findIndex(n => n[0] === key) + 1;
  return ex.collapsed ? arrange(d, ex.collapsed.map(idOf)) : d;
}
