import { bounds } from '../ui/canvas.js';
import { $, download } from '../ui/dom.js';
import { renderDiagram } from './diagram.js';
import { GIFEncoder } from './gif-encoder.js';

let blob = null, recording = false;
const tick = () => new Promise(r => setTimeout(r, 0));

export function resetGIF() {
  if (recording) return;
  blob = null;
  $('gif-prog').style.width = '0%';
  $('gif-status').textContent = 'Configure e clique em "Gravar GIF"';
  $('gif-status').className = 'export-status';
  $('btn-gif-dl').disabled = true;
  $('btn-gif-dl').style.opacity = '0.4';
  $('gif-preview').innerHTML =
    '<span style="font-size:11px;color:var(--text2)">O GIF aparecerá aqui após a gravação</span>';
}

export async function gifRecord() {
  if (recording) return;
  const duration = +$('gif-duration').value;
  const fps      = +$('gif-fps').value;
  recording = true; blob = null;
  const frames = [], scale = Math.min(1, 640 / bounds(40).w);

  const totalFrames = duration * fps;
  const frameDelay  = Math.round(1000 / fps);

  $('btn-gif-rec').disabled = true;
  $('btn-gif-rec').textContent = '⏳ Gravando…';
  $('rec-ring').classList.add('visible');

  const status = $('gif-status');
  const prog   = $('gif-prog');
  const recLbl = $('rec-label');
  const t0 = Date.now();

  for (let f = 0; f < totalFrames; f++) {
    const elapsed = ((Date.now()-t0)/1000).toFixed(1);
    recLbl.textContent = `Gravando… ${elapsed}s / ${duration}s`;
    prog.style.width = (f/totalFrames*60).toFixed(0)+'%';
    status.textContent = `Frame ${f+1}/${totalFrames}`;

    // Render frame via native canvas — instant, no DOM capture
    const frame = renderDiagram({ scale, requests: true });
    frames.push(frame);

    await new Promise(r => setTimeout(r, frameDelay));
  }

  $('rec-ring').classList.remove('visible');
  $('btn-gif-rec').textContent = '⏳ Codificando…';

  try { await encodeGIFFrames(frames, fps); } finally { recording = false; }
}

async function encodeGIFFrames(frames, fps) {
  const status = $('gif-status');
  const prog   = $('gif-prog');

  if (!frames.length) {
    status.textContent = '✗ Nenhum frame.'; status.className='export-status err';
    $('btn-gif-rec').disabled=false;
    $('btn-gif-rec').textContent='⏺ Gravar GIF'; return;
  }

  const W = frames[0].width, H = frames[0].height;
  status.textContent = 'Construindo paleta…'; prog.style.width='65%'; await tick();

  const ctx0  = frames[0].getContext('2d');
  const id0   = ctx0.getImageData(0,0,W,H);
  const pal   = GIFEncoder.quantize(id0, 256);

  const indexed = [];
  for (let i=0;i<frames.length;i++) {
    const ctx = frames[i].getContext('2d');
    indexed.push(GIFEncoder.mapPixels(ctx.getImageData(0,0,W,H), pal));
    if (i%4===0) {
      prog.style.width=(65+i/frames.length*25).toFixed(0)+'%';
      status.textContent=`Quantizando ${i+1}/${frames.length}…`;
      await tick();
    }
  }

  status.textContent='Comprimindo GIF…'; prog.style.width='92%'; await tick();
  const delay = Math.round(1000/fps);
  const bytes = GIFEncoder.encode(indexed, frames.map(()=>delay), W, H, pal);
  blob = new Blob([bytes], {type:'image/gif'});
  const url = URL.createObjectURL(blob);

  const prev = $('gif-preview');
  prev.innerHTML='';
  const img = document.createElement('img');
  img.src=url; img.style.cssText='max-width:100%;max-height:100%;border-radius:4px;';
  prev.appendChild(img);
  const lbl=document.createElement('span'); lbl.className='export-preview-label';
  lbl.textContent=`${W}×${H}px · ${frames.length}f · ${(blob.size/1024).toFixed(0)}KB`;
  prev.appendChild(lbl);

  prog.style.width='100%';
  status.textContent=`✓ Pronto! ${frames.length} frames · ${(blob.size/1024).toFixed(0)}KB`;
  status.className='export-status ok';
  const dl=$('btn-gif-dl');
  dl.disabled=false; dl.style.opacity='1';
  $('btn-gif-rec').disabled=false;
  $('btn-gif-rec').textContent='⏺ Gravar GIF';
}

export function gifDownload() {
  if (blob) download(`sysdesign-${Date.now()}.gif`, blob);
}
