// O desenho em formatos que outras ferramentas editam: PlantUML e draw.io. Não leva código, SQL nem configuração.
import { layout } from '../analysis/index.js';
import { CATEGORIES } from '../components/categories.js';
import { COMP_DEFS } from '../components/index.js';
import { calls, external, isAsync, isDb, services } from './document.js';
import { hiddenBy, visibleEdges } from './groups.js';

export const FORMATS = { plantuml: { label: 'PlantUML', ext: '.puml', type: 'text/plain' }, drawio: { label: 'draw.io', ext: '.drawio', type: 'application/xml' } };
const colors = new Map(CATEGORIES.map(c => [c.id, c.border]));
// mistura com branco: os dois formatos usam fundo claro
const tint = (hex, part) => '#' + [1, 3, 5].map(i => Math.round(255 - (255 - parseInt(hex.slice(i, i + 2), 16)) * part).toString(16).padStart(2, '0')).join('');
const paint = n => { const c = colors.get(COMP_DEFS[n.type].cat); return { fill: tint(c, 0.14), line: tint(c, 0.75) }; };

// Igual ao canvas (com os grupos recolhidos), ou tudo aberto e reorganizado.
function shown(given, expand) {
  const open = expand && given.collapsed?.length, design = open ? structuredClone(given) : given, hidden = hiddenBy(design.nodes, design.edges, open ? [] : design.collapsed || []), inside = new Map();
  if (open) try { design.entry = layout(design.nodes, design.edges); } catch { /* conexões em ciclo: ficam as posições atuais */ }
  hidden.forEach(root => inside.set(root, (inside.get(root) || 0) + 1));
  return { nodes: design.nodes.filter(n => !hidden.has(n.id)), links: visibleEdges(design.edges, hidden), inside, entry: design.entry || { x: 40, y: 260 }, title: design.title || 'Arquitetura', byId: new Map(design.nodes.map(n => [n.id, n])) };
}
const more = (inside, n) => (inside.has(n.id) ? ` (+${inside.get(n.id)})` : '');

// Sinais viram código Unicode: nenhum nome fecha as aspas nem aplica formatação (**, //, <b>, \n). Só ficam os isolados entre letras (GET:/a-b) e o % final.
const uml = (s, max = 80) => [...String(s).replace(/\s+/g, ' ').trim()].slice(0, max).join('').replace(/(?<=[\p{L}\p{N}])[/_:-](?=[\p{L}\p{N}])|(?<=\d)%$|([^\p{L}\p{M}\p{N}\p{Extended_Pictographic} .,()])/gu, (c, unsafe) => (unsafe ? `<U+${c.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}>` : c));
export function plantuml(given, { expand = false } = {}) {
  const { nodes, links, inside, title, byId } = shown(given, expand), many = services(nodes), out = ['@startuml', `title ${uml(title)}`, 'left to right direction', 'skinparam shadowing false', 'skinparam defaultTextAlignment center', '', 'cloud "Internet" as n0'];
  const kind = n => (isDb(n) ? 'database' : COMP_DEFS[n.type].buffer ? 'queue' : external(n) ? 'cloud' : 'rectangle');
  many.forEach((s, i) => {
    const pad = s ? '  ' : ''; if (s) out.push(`package "${uml(s)}" as s${i} {`);
    nodes.filter(n => many.length === 1 || (n.repo || '') === s).forEach(n => { const { fill, line } = paint(n); out.push(`${pad}${kind(n)} "${uml(n.name)}${more(inside, n)}\\n<size:10>${uml(COMP_DEFS[n.type].label)}</size>" as n${n.id} ${fill};line:${line.slice(1)}`); });
    if (s) out.push('}');
  });
  out.push('');
  for (const l of links) { const c = calls(l); out.push(`n${l.from} ${isAsync(l, byId) ? '..>' : '-->'} n${l.to}${c ? ` : ${uml(c)}` : ''}`); }
  return [...out, '@enduml', ''].join('\n');
}

const W = 160, H = 64;
const xml = s => String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '').replace(/[&<>"\n\r\t]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] || ' ');
export function drawio(given, { expand = false } = {}) {
  const { nodes, links, inside, entry, title, byId } = shown(given, expand), many = services(nodes), split = many.length > 1, layer = n => (split ? `s${many.indexOf(n.repo || '')}` : '1'), at = new Map([[0, entry], ...nodes.map(n => [n.id, n])]);
  const base = 'whiteSpace=wrap;html=1;fontSize=11;', shape = n => (isDb(n) ? 'shape=cylinder3;boundedLbl=1;backgroundOutline=1;size=8;' : COMP_DEFS[n.type].buffer ? 'shape=process;size=0.05;' : external(n) ? 'shape=hexagon;perimeter=hexagonPerimeter2;fixedSize=1;size=12;' : 'rounded=1;arcSize=12;');
  const box = (id, n, h = H) => `<mxCell style="${id}" vertex="1" parent="${n.parent}"><mxGeometry x="${Math.round(n.x)}" y="${Math.round(n.y)}" width="${W}" height="${h}" as="geometry"/></mxCell>`;
  const out = [`<mxfile host="sysdesign-simulator"><diagram id="sysdesign" name="${xml(title)}"><mxGraphModel grid="1" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" page="0"><root>`, '<mxCell id="0"/>', '<mxCell id="links" value="Conexões" parent="0"/>', '<mxCell id="1" value="Componentes" parent="0"/>'];
  // uma camada por serviço: dá para mostrar e esconder cada um em Exibir > Camadas
  if (split) many.forEach((s, i) => out.push(`<mxCell id="s${i}" value="${xml(s || 'Compartilhado')}" parent="0"/>`));
  out.push(`<object id="n0" label="🌍 Internet">${box(`ellipse;${base}fillColor=#f5f5f5;strokeColor=#666666;fontColor=#1a1a1a;`, { ...entry, parent: '1' })}</object>`);
  for (const n of nodes) {
    const def = COMP_DEFS[n.type], { fill, line } = paint(n), small = [def.label, split && n.repo].filter(Boolean).join(' · ');
    // o rótulo é HTML dentro de um atributo XML: escapa duas vezes
    const label = `${xml(def.icon)} <b>${xml(n.name).replace(/([.:\/_])(?=\w)/g, '$1<wbr>')}${more(inside, n)}</b><br><font style="font-size:9px">${xml(small)}</font>`;
    out.push(`<object id="n${n.id}" label="${xml(label)}" tipo="${xml(def.label)}"${n.repo ? ` servico="${xml(n.repo)}"` : ''}>${box(`${shape(n)}${base}fillColor=${fill};strokeColor=${line};fontColor=#1a1a1a;`, { x: n.x, y: n.y, parent: layer(n) })}</object>`);
  }
  for (const l of links) {
    const a = at.get(l.from), b = at.get(l.to), side = b.x >= a.x + W ? 'exitX=1;exitY=0.5;exitDx=0;exitDy=0;entryX=0;entryY=0.5;entryDx=0;entryDy=0;' : '';
    out.push(`<mxCell id="e${links.indexOf(l)}" value="${xml(calls(l))}" style="edgeStyle=orthogonalEdgeStyle;rounded=1;html=1;fontSize=10;strokeColor=#64748b;endArrow=block;endFill=1;${isAsync(l, byId) ? 'dashed=1;' : ''}${side}" edge="1" parent="links" source="n${l.from}" target="n${l.to}"><mxGeometry relative="1" as="geometry"/></mxCell>`);
  }
  return [...out, '</root></mxGraphModel></diagram></mxfile>', ''].join('\n');
}
export const exportDiagram = (design, format, options) => ({ plantuml, drawio })[format](design, options);
