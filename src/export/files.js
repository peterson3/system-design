// Aba "Diagrama" da janela de exportação: PlantUML e draw.io.
import { serialize } from '../design.js';
import { FORMATS, exportDiagram } from '../lab/diagram.js';
import { state } from '../state.js';
import { $, download, toast } from '../ui/dom.js';
import { slug } from '../ui/library.js';

const format = () => $('diagram-format').value;
const build = () => (state.components.length ? exportDiagram(serialize(), format(), { expand: $('diagram-expand').value === 'all' }) : null);
export function diagramPreview() {
  const text = build(), f = FORMATS[format()];
  $('diagram-expand').disabled = !state.collapsed.length;
  $('diagram-code').textContent = text ?? 'Não há nada no canvas para exportar.';
  $('diagram-help').textContent = format() === 'drawio' ? 'Abra em app.diagrams.net, no programa ou na extensão do VS Code. As posições são as do canvas e cada serviço vira uma camada.' : 'Abra na extensão PlantUML do VS Code ou no seu wiki. O PlantUML escolhe as posições. O site público recebe os nomes do diagrama: para sistemas internos, prefira um servidor da empresa ou local.';
  $('diagram-download').textContent = `⬇ Baixar ${f.ext}`;
}
export function diagramDownload() {
  const text = build(), f = FORMATS[format()]; if (!text) return toast('Não há nada no canvas para exportar.');
  download(slug() + f.ext, text, f.type); toast(`${slug()}${f.ext} baixado.`);
}
export async function diagramCopy() {
  const text = build(); if (!text) return toast('Não há nada no canvas para exportar.');
  try { await navigator.clipboard.writeText(text); toast('Copiado.'); } catch { toast('O navegador não deixou copiar: use Baixar.'); }
}
export const initDiagram = () => ['diagram-format', 'diagram-expand'].forEach(id => $(id).addEventListener('change', diagramPreview));
