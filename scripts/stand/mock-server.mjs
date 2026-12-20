// Local stand backend: answers the evsys-back REST endpoints and WebSocket
// commands the client path uses, with fixed stations that cover each case.
// Firebase login stays real; the token is accepted without checking.
//
// MOCK_USER=card|twocards|nocard|failedcard  (default card)
// MOCK_PORT=8787

import http from 'node:http';
import { WebSocketServer } from 'ws';

const PORT = Number(process.env.MOCK_PORT || 8787);
const USER = process.env.MOCK_USER || 'card';

const now = () => new Date().toISOString();

function connector(cpId, id, type, power, status, extra = {}) {
  return {
    connector_id: id,
    connector_id_name: String(id),
    charge_point_id: cpId,
    type,
    status,
    status_time: now(),
    state: '',
    info: status === 'Available' ? 'Available for new transaction' : '',
    vendor_id: '',
    error_code: status === 'Faulted' ? 'GroundFailure' : 'NoError',
    power,
    current_transaction_id: 0,
    ...extra,
  };
}

function station(id, title, address, lat, lng, online, connectors) {
  return {
    charge_point_id: id,
    is_enabled: true,
    title,
    model: 'AC Wallbox',
    serial_number: `SN-${id}`,
    vendor: 'Mock',
    firmware_version: '1.0',
    status: 'Available',
    error_code: 'NoError',
    info: '',
    last_seen: now(),
    event_time: now(),
    is_online: online,
    status_time: now(),
    address,
    access_type: 'public',
    access_level: 0,
    location: { latitude: lat, longitude: lng },
    connectors: connectors.map(c => connector(id, ...c)),
  };
}

// start: how StartTransaction ends on this station
const stations = [
  {
    start: 'ok',
    cp: station('WB-PLAZA', 'Plaza Mayor', 'Plaza Mayor 1, Valencia', 39.4699, -0.3763, true, [
      [1, 'Type 2', 22, 'Available'],
      [2, 'Type 2', 22, 'Charging'],
    ]),
  },
  {
    start: 'ok',
    cp: station('WB-PUERTO', 'Puerto deportivo', 'Muelle de la Aduana, Valencia', 39.4561, -0.3268, true, [
      [1, 'CCS', 50, 'Available'],
      [2, 'Type 2', 22, 'Available'],
      [3, 'CHAdeMO', 50, 'Faulted'],
    ]),
  },
  {
    start: 'ok',
    cp: station('WB-HOTEL', 'Hotel Las Arenas', 'Carrer d\'Eugènia Viñes 22, Valencia', 39.4672, -0.3243, true, [
      [1, 'Type 2', 11, 'Charging'],
      [2, 'Type 2', 11, 'Occupied'],
    ]),
  },
  {
    start: 'ok',
    cp: station('WB-MERCADO', 'Mercado Central', 'Plaça de la Ciutat de Bruges, Valencia', 39.4736, -0.3789, false, [
      [1, 'Type 2', 22, 'Unavailable'],
    ]),
  },
  {
    start: 'refuse',
    cp: station('WB-NORTE', 'Parking Norte (rechaza)', 'Av. de Catalunya 5, Valencia', 39.4826, -0.3601, true, [
      [1, 'Type 2', 22, 'Available'],
    ]),
  },
  {
    start: 'timeout',
    cp: station('WB-SUR', 'Garaje Sur (no arranca)', 'Av. del Port 200, Valencia', 39.4594, -0.3402, true, [
      [1, 'Type 2', 7, 'Available'],
    ]),
  },
];

const card = (identifier, brand, isDefault, failCount = 0) => ({
  description: '',
  identifier,
  card_brand: brand,
  card_country: '724',
  expiry_date: '2812',
  is_default: isDefault,
  user_id: 'mock',
  user_name: 'mock',
  fail_count: failCount,
  merchant_cof_txnid: '',
});

const cardsByUser = {
  card: [card('tok_0000000000004242', '1', true)],
  twocards: [card('tok_0000000000004242', '1', true), card('tok_0000000000005454', '2', false)],
  nocard: [],
  failedcard: [card('tok_0000000000000001', '1', true, 2)],
};

const userInfo = () => ({
  username: 'mock',
  name: 'Stand user',
  role: '',
  access_level: 0,
  email: '',
  date_registered: now(),
  last_seen: now(),
  user_tags: [],
  payment_methods: cardsByUser[USER] ?? cardsByUser.card,
  payment_plans: [
    {
      plan_id: 'default',
      description: 'Tarifa estándar',
      is_default: true,
      is_active: true,
      price_per_kwh: 35,
      price_per_hour: 0,
      start_time: '',
      end_time: '',
    },
  ],
});

const active = new Map();
let nextTransactionId = 9001;

function transactionDetail(t) {
  const minutes = Math.max(1, Math.round((Date.now() - t.started) / 60000));
  return {
    transaction_id: t.id,
    connector_id: t.connector.connector_id,
    connector: t.connector,
    charge_point_id: t.cp.charge_point_id,
    charge_point_title: t.cp.title,
    charge_point_address: t.cp.address,
    charge_point_location: t.cp.location,
    time_started: new Date(t.started).toISOString(),
    meter_start: 0,
    duration: minutes * 60,
    consumed: minutes * 300,
    power_rate: 7200,
    price: Math.round(minutes * 0.3 * 35),
    status: 'Charging',
    is_charging: true,
    can_stop: true,
    meter_values: [],
  };
}

function send(res, code, body) {
  res.writeHead(code, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': '*',
    'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
  });
  res.end(body === undefined ? '' : JSON.stringify(body));
}

const server = http.createServer((req, res) => {
  if (req.method === 'OPTIONS') return send(res, 204);
  const path = new URL(req.url, 'http://x').pathname.replace(/^\/api\/v1/, '');
  let m;

  if (path === '/chp') return send(res, 200, stations.map(s => s.cp));
  if ((m = path.match(/^\/(?:point|chp)\/([^/]+)$/))) {
    const s = stations.find(x => x.cp.charge_point_id === m[1]);
    return s ? send(res, 200, s.cp) : send(res, 404, { error: 'not found' });
  }
  if (path.startsWith('/users/info/')) return send(res, 200, userInfo());
  if (path === '/transactions/active') return send(res, 200, [...active.values()].map(transactionDetail));
  if ((m = path.match(/^\/transactions\/info\/(\d+)$/))) {
    const t = active.get(Number(m[1]));
    return t ? send(res, 200, transactionDetail(t)) : send(res, 404, { error: 'not found' });
  }
  if (path === '/transactions/recent') return send(res, 200, stations.slice(0, 3).map(s => s.cp));
  if (path.startsWith('/transactions/')) return send(res, 200, []);

  console.log(`[mock] no route: ${req.method} ${path}`);
  send(res, 404, { error: `mock has no route for ${path}` });
});

const wss = new WebSocketServer({ server, path: '/ws' });

function broadcast(msg) {
  const data = JSON.stringify(msg);
  for (const c of wss.clients) if (c.readyState === 1) c.send(data);
}

function setConnectorStatus(cp, connectorId, status, transactionId = 0) {
  const c = cp.connectors.find(x => x.connector_id === connectorId);
  if (!c) return;
  c.status = status;
  c.status_time = now();
  c.current_transaction_id = transactionId;
  broadcast({
    status: 'event',
    stage: 'charge-point-event',
    data: cp.charge_point_id,
    connector_id: connectorId,
    connector_status: status,
    info: status,
  });
}

function startTransaction(ws, req) {
  const reply = msg => ws.readyState === 1 && ws.send(JSON.stringify(msg));
  const s = stations.find(x => x.cp.charge_point_id === req.charge_point_id);
  const connectorId = Number(req.connector_id);
  console.log(`[mock] StartTransaction ${req.charge_point_id}/${connectorId} card=${req.payment_method_id ?? '-'}`);

  if (!s) return reply({ status: 'error', stage: 'start', info: 'The charging station is unavailable or did not accept the command. Try again later.' });
  if (s.start === 'refuse') {
    return setTimeout(() => reply({ status: 'error', stage: 'start', info: 'The selected card failed on a previous payment. Choose another card.' }), 1200);
  }

  const steps = s.start === 'timeout' ? 8 : 4;
  for (let i = 1; i <= steps; i++) {
    setTimeout(() => reply({ status: 'waiting', stage: 'start', id: -1, progress: Math.round((i * 100) / 10), info: `waiting ${i}s` }), i * 1000);
  }
  setTimeout(() => {
    if (s.start === 'timeout') return reply({ status: 'error', stage: 'start', info: 'timeout' });
    const id = nextTransactionId++;
    const c = s.cp.connectors.find(x => x.connector_id === connectorId);
    active.set(id, { id, cp: s.cp, connector: c, started: Date.now() });
    setConnectorStatus(s.cp, connectorId, 'Charging', id);
    reply({ status: 'success', stage: 'start', id, info: `transaction started: ${id}` });
  }, (steps + 1) * 1000);
}

function stopTransaction(ws, req) {
  const reply = msg => ws.readyState === 1 && ws.send(JSON.stringify(msg));
  const t = active.get(Number(req.transaction_id));
  setTimeout(() => {
    if (!t) return reply({ status: 'error', stage: 'stop', info: 'transaction not found' });
    active.delete(t.id);
    setConnectorStatus(t.cp, t.connector.connector_id, 'Available');
    reply({ status: 'success', stage: 'stop', id: t.id, info: `transaction stopped: ${t.id}` });
  }, 1500);
}

wss.on('connection', ws => {
  ws.on('message', raw => {
    let req;
    try {
      req = JSON.parse(raw.toString());
    } catch {
      return;
    }
    switch (req.command) {
      case 'PingConnection':
        return ws.send(JSON.stringify({ status: 'ping', stage: 'info', info: 'pong' }));
      case 'StartTransaction':
        return startTransaction(ws, req);
      case 'StopTransaction':
        return stopTransaction(ws, req);
      default:
        return;
    }
  });
});

server.listen(PORT, () => {
  console.log(`[mock] evsys-back stand on http://localhost:${PORT}/api/v1  ws://localhost:${PORT}/ws  user=${USER}`);
});
