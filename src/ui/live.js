// Quando a página é aberta pelo servidor MCP (#live=token), mantém o canvas igual ao design do agente.
import { loadDesign, serialize } from '../design.js';
import { state } from '../state.js';
import { fit } from './canvas.js';
import { $, toast } from './dom.js';

const token = new URLSearchParams(location.hash.slice(1)).get('live'), me = Math.random().toString(36).slice(2);
let version = 0, last = '', pushing = false;

export const isLive = () => !!token && location.protocol.startsWith('http');
export const liveFetch = (path, init = {}) => fetch(path, { ...init, headers: { 'x-sysdesign': token, 'content-type': 'application/json' } });
const api = (query = '', init) => liveFetch('/api/design' + query, init);
const now = () => JSON.stringify(serialize());
function status(text) { $('live-status').hidden = false; $('live-text').textContent = text; }

function receive({ version: v, by, message, design }) {
  version = v;
  if (!design) { last = state.components.length ? '' : now(); return; } // servidor reiniciado: push() manda o nosso
  if (by === me) return;
  const before = state.components.length ? serialize() : null, ids = () => state.components.map(c => c.id).join();
  const old = ids();
  loadDesign(design);
  last = now();
  if (ids() !== old) fit();
  if (message) toast(`🤖 ${message}`, before && { label: 'Desfazer', run: () => { loadDesign(before); fit(); } });
}
async function push() {
  if (pushing || !version) return;
  const mine = now();
  if (mine === last) return;
  pushing = true;
  try {
    const res = await api('', { method: 'PUT', body: `{"base":${version},"by":"${me}","design":${mine}}` });
    if (res.status === 409) receive(await res.json());
    else if (res.ok) { version = (await res.json()).version; last = mine; }
  } catch { /* o laço de leitura avisa que caiu */ } finally { pushing = false; }
}
async function listen() {
  for (;;) {
    try {
      const res = await api(`?since=${version}`);
      if (res.status === 401) return status('🤖 Endereço expirado');
      if (!res.ok) throw new Error(res.status);
      const reply = await res.json();
      if (reply.version !== version) receive(reply);
      status('🤖 Ligado ao agente');
    } catch { status('🤖 Agente desconectado'); await new Promise(r => setTimeout(r, 3000)); }
  }
}
export function initLive() {
  if (!isLive()) return;
  last = now();
  setInterval(push, 600);
  listen();
}
