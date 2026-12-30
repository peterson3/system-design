import { $ } from '../ui/dom.js';
import { diagramCopy, diagramDownload, diagramPreview, initDiagram } from './files.js';
import { gifDownload, gifRecord, resetGIF } from './gif.js';
import { manimCopy, manimDownload, manimGenerate } from './manim.js';
import { pngDownload, pngPreview } from './png.js';

let ready = false;
function openExport() { if (!ready) { ready = true; initDiagram(); } diagramPreview(); $('export-overlay').style.display = 'flex'; resetGIF(); }
export const closeExport = () => { $('export-overlay').style.display = 'none'; };

function exportTab(btn) {
  document.querySelectorAll('.export-tab').forEach(t => t.classList.toggle('active', t === btn));
  document.querySelectorAll('.export-section').forEach(s => s.classList.toggle('active', s.id === 'tab-' + btn.dataset.tab));
}

export const exportActions = { openExport, closeExport, exportTab, pngPreview, pngDownload, gifRecord, gifDownload, manimGenerate, manimCopy, manimDownload, diagramCopy, diagramDownload };
