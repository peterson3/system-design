// Planos de execução (.sqlplan) e Query Store do SQL Server → valores reais para os nós de query.
import { number, parseCSV, parseXML, plain, walk } from './text.js';

const clean = t => String(t || '').split('.').pop().replace(/[[\]"]/g, '');
const issue = (rule, severity, message, fix) => ({ rule, severity, message, fix, file: '', line: 0, tool: 'Plano de execução', link: '' });
const sqlTables = sql => [...new Set([...sql.matchAll(/\b(?:FROM|JOIN|INTO|UPDATE|MERGE)\s+([\w.[\]"]+)/gi)].map(m => clean(m[1])).filter(Boolean))];
const opOf = sql => (/^\s*(\(.*?\)\s*)?(INSERT|UPDATE|DELETE|MERGE)\b/is.test(sql) || /\b(INSERT\s+INTO|UPDATE\s+[\w.[\]]+\s+SET|DELETE\s+FROM|MERGE\s+)/i.test(sql) ? 'write' : 'read');

// Tudo o que pertence a este operador, sem entrar nos operadores filhos.
function* own(el) { for (const c of el.children) if (c.name !== 'RelOp') { yield c; yield* own(c); } }

function statement(st) {
  const plan = st.children.find(c => c.name === 'QueryPlan'), all = [...walk(plan)], ops = all.filter(e => e.name === 'RelOp').map(e => {
    const parts = [...own(e)], threads = parts.filter(p => p.name === 'RunTimeCountersPerThread'), sum = k => (threads.some(t => t.attrs[k] !== undefined) ? threads.reduce((s, t) => s + (+t.attrs[k] || 0), 0) : null);
    const access = parts.find(p => /^(IndexScan|TableScan)$/.test(p.name)), object = access && [...own(access)].find(p => p.name === 'Object');
    return { op: e.attrs.PhysicalOp || '', logical: e.attrs.LogicalOp || '', est: +e.attrs.EstimateRows || 0, estRead: +(e.attrs.EstimatedRowsRead ?? e.attrs.EstimateRows) || 0, card: +e.attrs.TableCardinality || 0, rows: sum('ActualRows'), read: sum('ActualRowsRead'), runs: sum('ActualExecutions'), reads: sum('ActualLogicalReads'), table: object && clean(object.attrs.Table), lookup: ['1', 'true'].includes(access?.attrs.Lookup), warnings: parts.filter(p => p.name === 'SpillToTempDb').length };
  });
  const touched = ops.filter(o => o.table && !o.table.startsWith('#') && !o.table.startsWith('@')), read = o => o.read ?? o.rows ?? o.estRead, main = [...touched].sort((a, b) => read(b) - read(a))[0];
  const lookups = ops.filter(o => o.lookup || /Lookup/.test(o.op)), joins = ops.filter(o => /Nested Loops|Merge Join|Adaptive Join/.test(o.op) || (o.op === 'Hash Match' && /Join/.test(o.logical))).length - lookups.length;
  const time = all.find(e => e.name === 'QueryTimeStats'), actual = ops.some(o => o.rows !== null), sql = (st.attrs.StatementText || '').trim(), issues = [];
  const scan = main && /Scan/.test(main.op), share = main?.card ? read(main) / main.card : 0;
  if (scan && main.card >= 1e4 && share > 0.2) issues.push(issue('plan-scan', 'alta', `O plano lê ${Math.round(share * 100)}% de ${main.table} (${main.op}, ${main.card.toLocaleString('pt-BR')} linhas).`, 'Crie um índice que atenda ao filtro ou torne o filtro pesquisável.'));
  for (const g of all.filter(e => e.name === 'MissingIndexGroup')) {
    const ix = g.children[0], cols = use => ix.children.filter(c => c.attrs.Usage === use).flatMap(c => c.children.map(x => clean(x.attrs.Name))), keys = [...cols('EQUALITY'), ...cols('INEQUALITY')], inc = cols('INCLUDE');
    issues.push(issue('plan-missing-index', +g.attrs.Impact >= 50 ? 'alta' : 'media', `O SQL Server sugere um índice em ${clean(ix.attrs.Table)} (${keys.join(', ')}), com ganho estimado de ${Math.round(+g.attrs.Impact)}%.`, `Avalie CREATE INDEX em ${clean(ix.attrs.Table)} (${keys.join(', ')})${inc.length ? ` INCLUDE (${inc.join(', ')})` : ''}, sem duplicar índices parecidos.`));
  }
  if (all.some(e => e.name === 'PlanAffectingConvert')) issues.push(issue('plan-convert', 'alta', 'Conversão implícita de tipo afeta o plano: a coluna e o parâmetro têm tipos diferentes.', 'Use no parâmetro o mesmo tipo da coluna (ex.: varchar em vez de nvarchar).'));
  if (ops.some(o => o.warnings)) issues.push(issue('plan-spill', 'media', 'A ordenação ou o hash não coube na memória e foi para o tempdb.', 'Atualize as estatísticas e reduza as linhas e colunas antes de ordenar.'));
  if (all.some(e => e.name === 'Warnings' && ['1', 'true'].includes(e.attrs.NoJoinPredicate))) issues.push(issue('plan-no-join', 'alta', 'Junção sem condição: produto cartesiano entre as tabelas.', 'Revise o ON do JOIN.'));
  if (lookups.some(o => (o.runs ?? o.est) > 1000)) issues.push(issue('plan-lookup', 'media', 'Key lookup em muitas linhas: o índice não cobre as colunas lidas.', 'Inclua no índice as colunas que faltam (INCLUDE).'));
  const off = actual && touched.find(o => o.rows > 1000 && o.est * Math.max(1, o.runs || 1) > 0 && Math.max(o.rows / (o.est * Math.max(1, o.runs || 1)), (o.est * Math.max(1, o.runs || 1)) / o.rows) > 10);
  if (off) issues.push(issue('plan-estimate', 'media', `A estimativa de linhas em ${off.table} erra por mais de 10×.`, 'Atualize as estatísticas e verifique parameter sniffing.'));
  return {
    sql, op: opOf(sql), tables: [...new Set(touched.map(o => o.table))], actual, dbMs: time ? Math.max(+time.attrs.ElapsedTime || 0, 0.1) : null, reads: actual ? ops.reduce((s, o) => s + (o.reads || 0), 0) : null, issues,
    config: { ...(main ? { access: scan ? 'scan' : share > 0.05 && read(main) > 1000 ? 'partial' : 'seek' } : {}), ...(main?.card ? { rows: main.card } : {}), returned: Math.round(ops[0]?.rows ?? (+st.attrs.StatementEstRows || 1)), joins: Math.max(0, joins) },
  };
}
export function parsePlan(xml) {
  const list = [...walk(parseXML(xml))].filter(e => /^Stmt/.test(e.name) && e.children.some(c => c.name === 'QueryPlan')).map(statement);
  if (!list.length) throw new Error('o plano não tem nenhuma query');
  return list;
}

const STORE = { sql: ['query_sql_text', 'query_text', 'sql_text', 'sql', 'query'], ms: ['avg_ms', 'avg_duration_ms', 'mean_ms'], us: ['avg_duration', 'avg_duration_us'], rows: ['avg_rows', 'avg_rowcount'], runs: ['executions', 'count_executions', 'execution_count'], reads: ['avg_reads', 'avg_logical_io_reads'] };
export function parseQueryStore(csv) {
  const { names, rows } = parseCSV(csv), keys = names.map(plain), at = Object.fromEntries(Object.entries(STORE).map(([k, l]) => [k, keys.findIndex(n => l.includes(n))]));
  if (at.sql < 0 || (at.ms < 0 && at.us < 0)) throw new Error('o CSV do Query Store precisa das colunas query_sql_text e avg_ms');
  const list = rows.map(r => ({ sql: (r[at.sql] || '').replace(/^\s*\((@[^)]*(?:\([^)]*\)[^)]*)*)\)\s*/, '').trim(), ms: at.ms >= 0 ? number(r[at.ms]) : number(r[at.us]) / 1000, rows: at.rows < 0 ? null : number(r[at.rows]), runs: at.runs < 0 ? null : number(r[at.runs]), reads: at.reads < 0 ? null : number(r[at.reads]) })).filter(q => q.sql && q.ms !== null);
  if (!list.length) throw new Error('nenhuma query com texto e tempo');
  return list.map(q => ({ sql: q.sql, op: opOf(q.sql), tables: sqlTables(q.sql), actual: true, dbMs: Math.max(q.ms, 0.01), reads: q.reads, runs: q.runs, issues: [], config: q.rows === null ? {} : { returned: Math.round(q.rows) } }));
}
export const isPlan = text => /<(\w+:)?ShowPlanXML/i.test(text.slice(0, 4000));
export const isQueryStore = text => { const head = plain(text.slice(0, text.indexOf('\n') + 1 || undefined)); return STORE.sql.slice(0, 3).some(k => head.includes(k)) && [...STORE.ms, ...STORE.us].some(k => head.includes(k)); };
export const parseStatements = text => (isPlan(text) ? parsePlan(text) : parseQueryStore(text));

// ── Qual nó de query é cada comando ──
const words = s => new Set(plain(s).replace(/@\w+|'[^']*'|\b\d+\b|[[\]"]|\bdbo\./g, ' ').match(/[a-z_]\w*/g) || []);
const jaccard = (a, b) => { const same = [...a].filter(x => b.has(x)).length; return same / Math.max(1, a.size + b.size - same); };
export function candidates(nodes, st) {
  const tables = new Set(st.tables.map(plain)), sql = words(st.sql);
  return nodes.filter(n => n.type === 'dbquery').map(n => {
    const text = /\b(SELECT|INSERT|UPDATE|DELETE|MERGE)\b/.test(n.detail || '') ? jaccard(words(n.detail), sql) : 0, mine = new Set((n.tables || []).map(plain));
    const byTable = mine.size && [...mine].every(t => tables.has(t)) && n.config.op === st.op ? 0.5 + 0.3 * jaccard(mine, tables) : 0;
    return { id: n.id, name: n.name, score: Math.max(text, byTable) };
  }).filter(c => c.score >= 0.5).sort((a, b) => b.score - a.score);
}
// Só decide sozinho quando um candidato se destaca.
export function matchQuery(nodes, st) { const [a, b] = candidates(nodes, st); return a && (!b || a.score - b.score > 0.05) ? a.id : null; }

// Aplica no nó: valores do plano e achados. O tempo medido vale mais que a estimativa.
export function applyStatement(node, st) {
  const values = { ...st.config, ...(st.dbMs !== null ? { dbMs: st.dbMs } : {}) };
  Object.assign(node.config, values);
  node.origin = { ...node.origin, ...Object.fromEntries(Object.keys(values).map(k => [k, 'medido'])) };
  if (st.issues.length) node.findings = [...(node.findings || []).filter(f => !f.rule.startsWith('plan-')), ...st.issues];
  return node;
}
