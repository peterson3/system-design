// Externos
import { define } from './define.js';
import { bool, cacheHit, num, randomness, resilience, sel } from './params.js';

export default [
  define('ext', 'payment', '💳', 'Gateway de Pagamento', 'Stripe, Adyen, Pix', { capacity: 2000, latency: 300, cost: 0, tail: 4, avail: 99.95 }, [
    num('fee', 'Tarifa', 0, 'US$/tx', v => ({ perM: v * 1e6 }), { step: 0.01, hint: 'Preencha para incluir a tarifa por transação no custo.' }),
    bool('fraud', 'Antifraude', false, { addLat: 150, addCost: 200 }), ...resilience(10000), ...randomness(),
  ]),
  define('ext', 'notification', '🔔', 'E-mail / SMS / Push', 'SES, Twilio, FCM', { capacity: 5000, latency: 100, cost: 0, tail: 4 }, [
    sel('channel', 'Canal', 'push', [['push', 'Push'], ['email', 'E-mail', { lat: 2, perM: 100 }], ['sms', 'SMS', { lat: 5, cap: 0.1, perM: 8000 }]]),
    num('quota', 'Cota do provedor', 0, 'req/s', v => ({ limit: v || Infinity }), { hint: '0 = sem cota.' }), ...randomness(),
  ]),
  define('ext', 'thirdparty', '🌍', 'API de terceiros', 'Mapas, ERP, legado', { capacity: 500, latency: 200, cost: 0, tail: 5, avail: 99.5 }, [
    num('quota', 'Cota contratada', 0, 'req/s', v => ({ limit: v || Infinity }), { hint: '0 = sem cota.' }),
    num('price', 'Preço', 0, 'US$/M', v => ({ perM: v })), cacheHit(0, 'Cache de resposta'), ...randomness(),
  ]),
];
