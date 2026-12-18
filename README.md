# Arena de Elementos — Servidor Dedicado

© 2026 Wilker

Servidor de pareamento ("Encontrar Partida") e relay das partidas PvP.
Fila por rank: pareia patente igual ou vizinha (Bronze → LENDÁRIO) e
expande a faixa a cada 15s de espera.

## Deploy no Render (grátis)

1. Crie uma conta em https://render.com (dá pra entrar com o GitHub).
2. Suba esta pasta (`arena-server`) para um repositório no GitHub.
3. No Render: **New +** → **Blueprint** → conecte o repositório.
   O `render.yaml` já configura tudo (plano free, `npm install`, `npm start`).
   - Alternativa manual: **New +** → **Web Service** → runtime **Node**,
     Build Command `npm install`, Start Command `npm start`, plano **Free**.
4. Aguarde o deploy ficar **Live**.
5. A URL do serviço aparece no topo, algo como
   `https://arena-de-elementos-server.onrender.com`.
6. A URL WebSocket do jogo é a mesma trocando `https` por `wss`:
   `wss://arena-de-elementos-server.onrender.com`
7. Confira se está no ar abrindo `https://arena-de-elementos-server.onrender.com/health`
   — deve responder `{"ok":true,...}`.

> Plano free do Render: o servidor "dorme" após ~15 min sem uso e a
> primeira conexão pode demorar ~30–60s para acordar. Para não dormir,
> é preciso um plano pago ou um ping externo periódico no `/health`.

## Rodar local

```bash
npm install
npm start          # porta 8080 (ou $PORT)
npm test           # simula 3 clientes: pareamento, relay e W.O.
```

## Protocolo (JSON via WebSocket)

Cliente → servidor:

| Mensagem | Quando |
|---|---|
| `{"type":"queue","name":"Ana","rank":2,"element":"Fogo"}` | Entrar na fila. `rank` 0–8 (0 Bronze … 8 LENDÁRIO) |
| `{"type":"cancel_queue"}` | Sair da fila |
| `{"type":"relay","data":{...}}` | Enviar input/estado da partida ao oponente |
| `{"type":"leave"}` | Sair da partida (oponente vence por W.O.) |
| `{"type":"ping"}` | Manter conexão viva |

Servidor → cliente:

| Mensagem | Significado |
|---|---|
| `{"type":"welcome","ranks":[...]}` | Conexão aceita |
| `{"type":"queued","rank":2,"rankName":"Ouro","position":1}` | Na fila, aguardando |
| `{"type":"matched","roomId":"sala-1","host":true,"opponent":{"name":"Beto","rank":3,"rankName":"Platina","element":"Gelo"}}` | Partida encontrada. `host:true` = autoridade do estado |
| `{"type":"relay","data":{...}}` | Mensagem do oponente |
| `{"type":"opponent_left","reason":"disconnected","wo":true}` | Oponente saiu/caiu — vitória por W.O. |
| `{"type":"queue_cancelled"}` | Saiu da fila |
| `{"type":"pong"}` | Resposta ao ping |
| `{"type":"error","message":"rate_limit"}` | Muitas mensagens por segundo |

Limites: mensagem máx. 64 KB, 120 mensagens/s por cliente, heartbeat de 30s.
