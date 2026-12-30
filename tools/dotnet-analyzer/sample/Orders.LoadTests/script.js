import http from 'k6/http';
export const options = { scenarios: { main: { executor: 'constant-arrival-rate', rate: 120, duration: '5m', preAllocatedVUs: 50 } } };
export default function () {
  for (let i = 0; i < 1; i++) http.get(`${__ENV.BASE}/orders/${i}`);
  http.get(`${__ENV.BASE}/orders/42`);
  http.get(`${__ENV.BASE}/orders?term=abc`);
  http.post(`${__ENV.BASE}/orders`, '{}');
}
