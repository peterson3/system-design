// Documento de arquitetura em Markdown, com o diagrama em Mermaid (fluxo ou C4). Não leva código nem SQL.
import { isOpen } from '../analysis/index.js';
import { COMP_DEFS } from '../components/index.js';
import { capacityReport, capacitySentence } from './capacity.js';
import { confidence, confidenceSentence, span, amount } from './confidence.js';
import { AUTO_GROUP, groupRoots, hiddenBy, visibleEdges } from './groups.js';
import { lockMap, lockNodes } from './locks.js';
import { run } from './run.js';
import { failureReport } from './scenarios.js';
import { bare, compareScenarios, versusMarkdown } from './versus.js';

const num = v => (v === null ? 'sem limite' : v < 10 ? (+(+v).toPrecision(2)).toLocaleString('pt-BR') : Math.round(v).toLocaleString('pt-BR')), pct = v => `${v.toFixed(1).replace('.', ',')}%`;
const cell = s => String(s ?? '').replace(/\|/g, '\\|').replace(/</g, '&lt;').replace(/\s+/g, ' ').trim(), table = (head, rows) => [`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`, ...rows.map(r => `| ${r.map(cell).join(' | ')} |`), ''];
// Mermaid: aspas, sinais e quebras viram entidades, para nenhum nome mudar o diagrama
const text = (s, max = 60) => String(s).replace(/\s+/g, ' ').slice(0, max).replace(/[&"<>#;`|{}[\]()\\]/g, c => `#${c.charCodeAt(0)};`);
// o C4 do Mermaid não decodifica entidades: troca por sinais parecidos
const plain = (s, max = 60) => String(s).replace(/\s+/g, ' ').slice(0, max).replace(/"/g, "'").replace(/</g, '‹').replace(/>/g, '›').replace(/[#;`\\]/g, ' ');
export const isDb = n => ['sql', 'nosql'].includes(COMP_DEFS[n.type].cat), external = n => COMP_DEFS[n.type].cat === 'ext';

// O que aparece: respeita o que está recolhido; se ainda for grande, recolhe por use case ou endpoint.
function view(design) {
  const roots = design.collapsed?.length ? design.collapsed : design.nodes.length > AUTO_GROUP ? groupRoots(design.nodes, design.edges) : [], hidden = hiddenBy(design.nodes, design.edges, roots), inside = new Map();
  hidden.forEach(root => inside.set(root, (inside.get(root) || 0) + 1));
  return { nodes: design.nodes.filter(n => !hidden.has(n.id)), links: visibleEdges(design.edges, hidden), inside };
}
export const services = nodes => { const names = [...new Set(nodes.map(n => n.repo || ''))]; return names.filter(Boolean).length > 1 ? names : ['']; };
// assíncrono: publicado sem esperar resposta, ou lido de uma fila
export const isAsync = (l, byId) => l.merged.every(e => e.async) || !!COMP_DEFS[byId.get(l.from)?.type]?.buffer;
export const calls = ({ edge: e, merged }) => (merged.length > 1 ? '' : e.ratio === 100 ? '' : e.ratio > 100 ? `${num(e.ratio / 100)}x` : `${num(e.ratio)}%`);

export function flowchart(design) {
  const { nodes, links, inside } = view(design), shape = n => { const t = `"${text(COMP_DEFS[n.type].icon, 8)} ${text(n.name)}${inside.has(n.id) ? ` (+${inside.get(n.id)})` : ''}"`; return isDb(n) ? `[(${t})]` : COMP_DEFS[n.type].buffer ? `[/${t}/]` : n.type === 'endpoint' ? `([${t}])` : external(n) ? `{{${t}}}` : `[${t}]`; };
  const many = services(nodes), out = ['flowchart LR', '  n0(("Internet"))'];
  for (const s of many) { const mine = many.length > 1 ? nodes.filter(n => (n.repo || '') === s) : nodes, pad = s ? '    ' : '  '; if (s) out.push(`  subgraph s${many.indexOf(s)}["${text(s)}"]`); mine.forEach(n => out.push(`${pad}n${n.id}${shape(n)}`)); if (s) out.push('  end'); }
  const byId = new Map(design.nodes.map(n => [n.id, n]));
  for (const l of links) { const c = calls(l), dashed = isAsync(l, byId); out.push(`  n${l.from} ${dashed ? '-.->' : '-->'}${c ? `|"${c}"|` : ''} n${l.to}`); }
  return out.join('\n');
}
export function c4(design) {
  const { nodes, links } = view(design), out = ['C4Container', `  title ${plain(design.title || 'Arquitetura')}`, '  Person_Ext(n0, "Usuários", "Internet")'], many = services(nodes.filter(n => !external(n))), byId = new Map(design.nodes.map(n => [n.id, n]));
  const line = n => `${isDb(n) ? 'ContainerDb' : COMP_DEFS[n.type].buffer ? 'ContainerQueue' : 'Container'}(n${n.id}, "${plain(n.name)}", "${plain(COMP_DEFS[n.type].label)}")`;
  for (const s of many) { const mine = nodes.filter(n => !external(n) && (many.length === 1 || (n.repo || '') === s)); out.push(`  System_Boundary(b${many.indexOf(s)}, "${plain(s || (many.length === 1 ? design.title || 'Sistema' : 'Compartilhado'))}") {`, ...mine.map(n => `    ${line(n)}`), '  }'); }
  nodes.filter(external).forEach(n => out.push(`  System_Ext(n${n.id}, "${plain(n.name)}")`));
  for (const l of links) out.push(`  Rel(n${l.from}, n${l.to}, "${isAsync(l, byId) ? 'assíncrono' : l.merged.length > 1 ? 'usa' : calls(l) || 'usa'}")`);
  return out.join('\n');
}

export function architectureDoc(given, { diagram = 'flowchart', fixes, date = new Date().toLocaleDateString('pt-BR') } = {}) {
  const design = bare(given), title = design.title || 'Arquitetura', out = [`# ${title}`, '', `_Gerado pelo SysDesign Simulator em ${date}. Os tempos, custos e limites são simulados, salvo onde está escrito “medido”._`, ''];
  const add = (heading, lines) => { if (lines.length) out.push(`## ${heading}`, '', ...lines, ''); };
  add('Visão geral', [design.desc, ...(design.repos || []).map(r => `- **${r.name}**: ${r.config ? `configuração em ${r.config.name}${r.env ? ` (${r.env})` : ''}` : 'sem repositório de configuração'}; ${r.loadTests ? `testes de carga em ${r.loadTests.name}` : 'sem testes de carga'}`)].filter(Boolean).flatMap((x, i, a) => (i === 0 && design.desc && a.length > 1 ? [x, ''] : [x])));
  add('Diagrama', ['```mermaid', diagram === 'c4' ? c4(design) : flowchart(design), '```', '', ...(diagram === 'c4' ? ['_O C4 do Mermaid ainda é experimental: confira se o seu wiki o desenha._'] : ['_Linha tracejada: chamada assíncrona. “(+N)”: componentes recolhidos._'])]);

  const r = run(design, design.load, { seconds: 20 }), cap = capacityReport(design, { fixes, levels: 2 }), conf = confidence(design), L = design.load;
  add('Metas e capacidade', [...table(['Item', 'Meta', 'Simulado'], [['Carga', `${num(L.rps)} req/s`, cap.max === null ? 'sem limite encontrado' : `aguenta ${num(cap.max)} req/s`], ['P99', `${num(L.p99)} ms`, `${num(r.p99)} ms`], ['Erro', pct(L.maxErr), pct(r.errorRate)], ['Custo', '—', `US$ ${num(r.cost)}/mês`]]), cell(capacitySentence(cap))]);
  const heavy = conf.endpoints.slice(0, 25);
  add('Entradas', heavy.length ? [...table(['Entrada', 'Carga', 'Média', 'P99'], heavy.map(e => [e.name, `${num(e.rps)}/s`, `${num(e.avg)} ms`, `${num(e.p99)} ms`])), ...(conf.rps < conf.asked ? [`_Valores com ${num(conf.rps)} req/s, porque o sistema não aguenta a carga pedida._`] : []), ...(conf.endpoints.length > heavy.length ? [`_E mais ${conf.endpoints.length - heavy.length} entradas._`] : [])] : []);
  const kinds = new Map(); design.nodes.forEach(n => { const k = COMP_DEFS[n.type].label; kinds.set(k, [...(kinds.get(k) || []), n.name]); });
  add('Componentes', table(['Tipo', 'Quantos', 'Quais'], [...kinds].map(([k, names]) => [k, names.length, `${names.slice(0, 8).join(', ')}${names.length > 8 ? '…' : ''}`])));
  add('Premissas', [cell(confidenceSentence(conf)), '', ...(conf.assumptions.length ? table(['Suposição', 'Valor usado', 'Faixa testada', 'Peso na incerteza', 'Como confirmar'], conf.assumptions.slice(0, 10).map(a => [a.label, amount(a, a.value), span(a), `${Math.round(a.share)}%`, a.how])) : []), ...(design.notes || []).map(x => `- ${cell(x)}`)]);

  const seen = new Map(); design.nodes.forEach(n => (n.findings || []).forEach(f => { const k = `${n.repo}|${f.rule}|${f.file}|${f.line}`; if (!seen.has(k)) seen.set(k, { ...f, node: n.name }); }));
  const all = [...seen.values()], open = all.filter(isOpen), severe = open.filter(f => f.severity === 'alta'), where = f => (f.file ? `${f.file}${f.line ? `:${f.line}` : ''}` : f.node), fails = failureReport(design, { limit: 20 }).rows.filter(x => x.verdict === 'cai'), locks = lockMap(lockNodes(design)).risks.filter(x => x.severity === 'alta');
  const risks = [...severe.slice(0, 20).map(f => [f.review?.verdict === 'confirmado' ? 'Código (confirmado)' : 'Código (a confirmar)', f.message, f.fix, where(f)]), ...locks.slice(0, 10).map(x => ['Deadlock (a confirmar)', x.message, x.fix, [...new Set(x.at)].slice(0, 2).join(', ')]), ...fails.slice(0, 10).map(x => ['Falha', `${x.label}: o sistema cai`, x.advice || '—', '—'])];
  add('Riscos', risks.length ? [...table(['Origem', 'Risco', 'O que fazer', 'Onde'], risks), ...(open.length > severe.slice(0, 20).length ? [`_Há outros ${open.length - severe.slice(0, 20).length} achados de menor gravidade ou fora desta lista._`] : [])] : ['Nenhum risco grave encontrado nesta análise.']);
  const accepted = all.filter(f => f.review?.verdict === 'aceito');
  add('Decisões', [...(given.decisions || []).flatMap(d => [`### ${cell(d.title)}`, '', ...(d.date ? [`_${cell(d.date)}_`, ''] : []), String(d.why || 'Sem justificativa registrada.').replace(/</g, '&lt;'), '']), ...(accepted.length ? ['### Riscos aceitos', '', ...table(['Risco', 'Motivo', 'Onde'], accepted.map(f => [f.message, f.review.reason || 'não informado', where(f)]))] : []), ...(!given.decisions?.length && !accepted.length ? ['Nenhuma decisão registrada.'] : [])]);
  if (given.scenarios?.length > 1) add('Alternativas avaliadas', versusMarkdown('', compareScenarios(given.scenarios)).split('\n').slice(2));
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}
