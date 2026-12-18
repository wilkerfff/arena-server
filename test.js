// Teste local: sobe o servidor numa porta livre e simula 3 clientes.
// A (Ouro=2) e B (Platina=3) são vizinhos -> pareiam e trocam relay.
// C (LENDÁRIO=8) está distante -> não pareia de imediato.
'use strict';
const { spawn } = require('child_process');
const WebSocket = require('ws');

const PORT = 18099;
const URL = `ws://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function client(name, rank) {
  const ws = new WebSocket(URL);
  const log = [];
  ws.on('message', (d) => { try { log.push(JSON.parse(d.toString())); } catch {} });
  return { name, rank, ws, log,
    open: () => new Promise((res) => ws.on('open', res)),
    send: (o) => ws.send(JSON.stringify(o)),
    find: (t) => log.find((m) => m.type === t),
  };
}

(async () => {
  const srv = spawn('node', ['server.js'], { env: { ...process.env, PORT }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  srv.stdout.on('data', (d) => { out += d; });
  await sleep(800);

  const health = await fetch(`http://127.0.0.1:${PORT}/health`).then((r) => r.json());
  console.log('health:', JSON.stringify(health));

  const A = client('Ana', 2), B = client('Beto', 3), C = client('Cris', 8);
  await Promise.all([A.open(), B.open(), C.open()]);

  A.send({ type: 'queue', name: 'Ana', rank: 2, element: 'Fogo' });
  await sleep(300);
  B.send({ type: 'queue', name: 'Beto', rank: 3, element: 'Gelo' });
  await sleep(500);

  const mA = A.find('matched'), mB = B.find('matched');
  console.log('A matched:', JSON.stringify(mA));
  console.log('B matched:', JSON.stringify(mB));

  A.send({ type: 'relay', data: { input: 'attack', t: 1 } });
  B.send({ type: 'relay', data: { input: 'dash', t: 2 } });
  await sleep(400);
  console.log('B recebeu relay:', JSON.stringify(B.find('relay')));
  console.log('A recebeu relay:', JSON.stringify(A.find('relay')));

  C.send({ type: 'queue', name: 'Cris', rank: 8, element: 'Tempo' });
  await sleep(1500);
  console.log('C queued:', JSON.stringify(C.find('queued')), '| C matched (esperado undefined):', C.find('matched'));

  // Desconexão no meio da partida -> oponente avisado com W.O.
  B.ws.close();
  await sleep(500);
  console.log('A opponent_left:', JSON.stringify(A.find('opponent_left')));

  const ok = health.ok && mA && mB && mA.roomId === mB.roomId && mA.host !== mB.host
    && B.find('relay')?.data?.input === 'attack'
    && A.find('relay')?.data?.input === 'dash'
    && !C.find('matched')
    && A.find('opponent_left')?.wo === true;
  console.log(ok ? '\nTESTE PASSOU' : '\nTESTE FALHOU');
  console.log('--- log do servidor ---\n' + out.trim());
  A.ws.close(); C.ws.close(); srv.kill();
  process.exit(ok ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
