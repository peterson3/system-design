// Clientes
import { define } from './define.js';
import { INF, num, pct, sel } from './params.js';

const local = pct('localCache', 'Cache local', 0, v => ({ passR: 1 - v / 100 }), { hint: 'Leituras resolvidas no próprio dispositivo.' });

export default [
  define('client', 'webclient', '🖥️', 'Cliente Web', 'Navegador / SPA', { capacity: INF, latency: 0, cost: 0, avail: 100 }, [
    local,
    sel('net', 'Rede', 'fibra', [['fibra', 'Fibra', { addLat: 10 }], ['4g', '4G', { addLat: 50 }], ['inter', 'Intercontinental', { addLat: 150 }]]),
    sel('proto', 'Protocolo', 'h2', [['h1', 'HTTP/1.1', { addLat: 15 }], ['h2', 'HTTP/2'], ['h3', 'HTTP/3', { addLat: -4 }]]),
  ]),
  define('client', 'mobileclient', '📱', 'App Mobile', 'iOS / Android', { capacity: INF, latency: 0, cost: 0, avail: 100 }, [
    local,
    sel('net', 'Rede', '4g', [['wifi', 'Wi-Fi', { addLat: 15 }], ['5g', '5G', { addLat: 20 }], ['4g', '4G', { addLat: 50 }], ['3g', '3G', { addLat: 200, err: 0.5 }]]),
  ]),
  define('client', 'iot', '📡', 'Dispositivos IoT', 'Sensores, MQTT', { capacity: INF, latency: 0, cost: 0, avail: 100 }, [
    num('batch', 'Leituras por envio', 1, '', v => ({ passR: 1 / v, passW: 1 / v }), { min: 1, max: 10000, hint: 'Agrupar leituras reduz a taxa de mensagens.' }),
    sel('qos', 'QoS MQTT', '1', [['0', '0 — no máx. uma', { err: 0.5 }], ['1', '1 — ao menos uma', { addLat: 20 }], ['2', '2 — exatamente uma', { addLat: 60 }]]),
  ]),
];
