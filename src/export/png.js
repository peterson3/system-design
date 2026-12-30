import { $, download } from '../ui/dom.js';
import { renderDiagram } from './diagram.js';

const render = () => renderDiagram({
  scale: +$('png-scale').value, bg: $('png-bg').value, region: $('png-region').value, requests: $('png-requests').value === 'yes',
});
function status(text, cls = '') { $('png-status').textContent = text; $('png-status').className = 'export-status ' + cls; }

export function pngPreview() {
  const cvs = render(), img = document.createElement('img'), label = document.createElement('span');
  img.src = cvs.toDataURL('image/png');
  label.className = 'export-preview-label';
  label.textContent = `${cvs.width}×${cvs.height}px`;
  $('png-preview').replaceChildren(img, label);
  status('✓ Preview gerado', 'ok');
}

export function pngDownload() {
  const cvs = render();
  cvs.toBlob(blob => {
    if (!blob) return status('✗ A imagem ficou grande demais. Reduza a escala.', 'err');
    download(`sysdesign-${Date.now()}.png`, blob);
    status(`✓ PNG baixado (${cvs.width}×${cvs.height}px)`, 'ok');
  });
}
