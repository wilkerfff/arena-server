// Arena de Elementos — servidor dedicado de pareamento + relay
// © 2026 Wilker
//
// Fila "Encontrar Partida" por rank (0=Bronze .. 8=LENDÁRIO):
// pareia rank igual ou vizinho; a faixa expande com o tempo de espera.
// Relay: mensagens da partida são repassadas só ao oponente da mesma sala.
'use strict';

const http = require('http');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 8080;
const MAX_PAYLOAD = 64 * 1024;          // 64 KB por mensagem
const RATE_LIMIT = 120;                 // mensagens por segundo por cliente
const HEARTBEAT_MS = 30000;             // ping a cada 30s
const QUEUE_TICK_MS = 1000;             // tentativa de pareamento a cada 1s
const EXPAND_EVERY_MS = 15000;          // expande a faixa de rank a cada 15s de espera
const MAX_RANGE = 8;

const RANKS = ['Bronze', 'Prata', 'Ouro', 'Platina', 'Esmeralda', 'Diamante', 'Mestre', 'Grão-Mestre', 'LENDÁRIO'];

let nextId = 1;
const queue = [];        // clientes esperando partida
const rooms = new Map(); // roomId -> { a, b }

const server = http.createServer((req, res) => {
  if (req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      ok: true,
      game: 'Arena de Elementos',
      queue: queue.length,
      rooms: rooms.size,
      uptimeSec: Math.floor(process.uptime()),
    }));
    return;
  }
  res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Arena de Elementos — servidor online. Conecte via WebSocket.');
});

const wss = new WebSocketServer({ server, maxPayload: MAX_PAYLOAD });

function send(ws, obj) {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(obj));
}

function allowedRange(client) {
  const waited = Date.now() - client.queuedAt;
  return Math.min(MAX_RANGE, 1 + Math.floor(waited / EXPAND_EVERY_MS));
}

function tryMatch() {
  // Ordena por tempo de espera: quem espera há mais tempo pareia primeiro.
  queue.sort((x, y) => x.queuedAt - y.queuedAt);
  let matched = true;
  while (matched) {
    matched = false;
    outer:
    for (let i = 0; i < queue.length; i++) {
      for (let j = i + 1; j < queue.length; j++) {
        const a = queue[i], b = queue[j];
        const range = Math.max(allowedRange(a), allowedRange(b));
        if (Math.abs(a.rank - b.rank) <= range) {
          queue.splice(j, 1);
          queue.splice(i, 1);
          startRoom(a, b);
          matched = true;
          break outer;
        }
      }
    }
  }
}

function startRoom(a, b) {
  const roomId = 'sala-' + (nextId++);
  rooms.set(roomId, { a, b });
  a.roomId = roomId; b.roomId = roomId;
  a.opponent = b;    b.opponent = a;
  a.state = 'playing'; b.state = 'playing';
  // "a" é o host (autoridade do estado), "b" é o convidado.
  send(a.ws, { type: 'matched', roomId, host: true,  opponent: { name: b.name, rank: b.rank, rankName: RANKS[b.rank], element: b.element } });
  send(b.ws, { type: 'matched', roomId, host: false, opponent: { name: a.name, rank: a.rank, rankName: RANKS[a.rank], element: a.element } });
  console.log(`[match] ${roomId}: ${a.name}(${RANKS[a.rank]}) x ${b.name}(${RANKS[b.rank]})`);
}

function leaveQueue(client) {
  const i = queue.indexOf(client);
  if (i >= 0) queue.splice(i, 1);
}

function endRoom(client, reason) {
  const roomId = client.roomId;
  if (!roomId) return;
  rooms.delete(roomId);
  const opp = client.opponent;
  client.roomId = null; client.opponent = null; client.state = 'idle';
  if (opp) {
    opp.roomId = null; opp.opponent = null; opp.state = 'idle';
    // Oponente vence por W.O. se o outro saiu/desconectou no meio da partida.
    send(opp.ws, { type: 'opponent_left', reason, wo: true });
  }
  console.log(`[room] ${roomId} encerrada (${reason})`);
}

wss.on('connection', (ws) => {
  const client = {
    id: nextId++, ws, name: 'Jogador', rank: 0, element: null,
    state: 'idle', queuedAt: 0, roomId: null, opponent: null,
    alive: true, msgCount: 0, msgWindowStart: Date.now(),
  };
  send(ws, { type: 'welcome', ranks: RANKS });

  ws.on('pong', () => { client.alive = true; });

  ws.on('message', (data) => {
    // Rate limit básico: janela de 1s.
    const now = Date.now();
    if (now - client.msgWindowStart >= 1000) { client.msgWindowStart = now; client.msgCount = 0; }
    if (++client.msgCount > RATE_LIMIT) {
      send(ws, { type: 'error', message: 'rate_limit' });
      return;
    }

    let msg;
    try { msg = JSON.parse(data.toString()); } catch { return; }
    if (!msg || typeof msg.type !== 'string') return;

    switch (msg.type) {
      case 'queue': {
        if (client.state !== 'idle') return;
        client.name = String(msg.name || 'Jogador').slice(0, 24);
        client.rank = Math.max(0, Math.min(8, parseInt(msg.rank, 10) || 0));
        client.element = typeof msg.element === 'string' ? msg.element.slice(0, 32) : null;
        client.state = 'queued';
        client.queuedAt = Date.now();
        queue.push(client);
        send(ws, { type: 'queued', rank: client.rank, rankName: RANKS[client.rank], position: queue.length });
        tryMatch();
        break;
      }
      case 'cancel_queue': {
        if (client.state === 'queued') {
          leaveQueue(client);
          client.state = 'idle';
          send(ws, { type: 'queue_cancelled' });
        }
        break;
      }
      case 'relay': {
        // Repassa o payload da partida (input/estado) só ao oponente da sala.
        if (client.state === 'playing' && client.opponent) {
          send(client.opponent.ws, { type: 'relay', data: msg.data });
        }
        break;
      }
      case 'leave': {
        if (client.state === 'queued') { leaveQueue(client); client.state = 'idle'; }
        else if (client.state === 'playing') endRoom(client, 'left');
        break;
      }
      case 'ping': {
        send(ws, { type: 'pong' });
        break;
      }
    }
  });

  ws.on('close', () => {
    leaveQueue(client);
    if (client.state === 'playing') endRoom(client, 'disconnected');
  });
  ws.on('error', () => { /* close trata a limpeza */ });
});

// Pareamento periódico (a faixa de rank expande com a espera).
setInterval(tryMatch, QUEUE_TICK_MS);

// Heartbeat: derruba conexão morta.
setInterval(() => {
  wss.clients.forEach((ws) => {
    if (ws.isAlive === false) return ws.terminate();
    ws.isAlive = false;
    ws.ping();
  });
}, HEARTBEAT_MS);
wss.on('connection', (ws) => {
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
});

server.listen(PORT, () => {
  console.log(`Arena de Elementos server ouvindo na porta ${PORT} (health: /health)`);
});
