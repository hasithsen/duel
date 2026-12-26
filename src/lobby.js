import { pickBot } from "./bots.js";
import { cleanName } from "./names.js";

const BOT_WAIT_MS = 2800;

export class Lobby {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.clients = new Set();
  }

  async fetch(request) {
    if (request.headers.get("Upgrade") !== "websocket") {
      return new Response("KNOCKOUT lobby", { status: 426 });
    }
    const pair = new WebSocketPair();
    const server = pair[1];
    server.accept();
    server.mode = "idle";
    server.name = "ROOKIE";
    this.clients.add(server);
    server.addEventListener("message", (event) => {
      this.onMessage(server, event.data);
    });
    server.addEventListener("close", () => this.drop(server));
    server.addEventListener("error", () => {
      try {
        server.close();
      } catch {
        /* already gone */
      }
    });
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  onMessage(ws, message) {
    const msg = parse(message);
    if (!msg) return;
    if (msg.type === "queue" || msg.type === "spar") {
      if (ws.mode === "queue" || ws.mode === "matching" || ws.mode === "spar") return;
      ws.name = cleanName(msg.name);
      ws.mode = msg.type === "spar" ? "spar" : "queue";
      if (msg.type === "spar") {
        this.startSpar(ws);
        return;
      }
      send(ws, { type: "queued" });
      this.tryMatch();
      clearTimeout(ws.fillTimer);
      ws.fillTimer = setTimeout(() => {
        if (ws.mode === "queue") this.startSpar(ws);
      }, BOT_WAIT_MS);
    } else if (msg.type === "cancel") {
      clearTimeout(ws.fillTimer);
      ws.mode = "idle";
      send(ws, { type: "cancelled" });
    }
  }

  drop(ws) {
    clearTimeout(ws.fillTimer);
    this.clients.delete(ws);
  }

  tryMatch() {
    const waiting = [...this.clients].filter((ws) => ws.mode === "queue");
    while (waiting.length >= 2) {
      const a = waiting.shift();
      const b = waiting.shift();
      a.mode = "matching";
      b.mode = "matching";
      clearTimeout(a.fillTimer);
      clearTimeout(b.fillTimer);
      this.pair(a, b).catch(() => {
        a.mode = "queue";
        b.mode = "queue";
        send(a, { type: "error", message: "The gym is jammed. Try again." });
        send(b, { type: "error", message: "The gym is jammed. Try again." });
      });
    }
  }

  async pair(wsA, wsB) {
    const players = [
      { slot: 0, name: wsA.name, token: crypto.randomUUID(), bot: false },
      { slot: 1, name: wsB.name, token: crypto.randomUUID(), bot: false },
    ];
    const roomId = crypto.randomUUID();
    await this.initRoom(roomId, { players, bot: null });
    send(wsA, {
      type: "matched",
      roomId,
      token: players[0].token,
      slot: 0,
      opponent: players[1].name,
      bot: false,
    });
    send(wsB, {
      type: "matched",
      roomId,
      token: players[1].token,
      slot: 1,
      opponent: players[0].name,
      bot: false,
    });
    wsA.mode = "done";
    wsB.mode = "done";
  }

  async startSpar(ws) {
    if (ws.mode === "done" || ws.mode === "matching") return;
    const name = ws.name || "ROOKIE";
    ws.mode = "matching";
    clearTimeout(ws.fillTimer);
    const bot = pickBot();
    const seed = crypto.getRandomValues(new Uint32Array(1))[0];
    const players = [
      { slot: 0, name, token: crypto.randomUUID(), bot: false },
      { slot: 1, name: bot.name, token: null, bot: true },
    ];
    const roomId = crypto.randomUUID();
    try {
      await this.initRoom(roomId, {
        players,
        bot: { slot: 1, profileKey: bot.key, seed, quote: bot.quote },
      });
      send(ws, {
        type: "matched",
        roomId,
        token: players[0].token,
        slot: 0,
        opponent: bot.name,
        bot: true,
        quote: bot.quote,
      });
      ws.mode = "done";
    } catch {
      ws.mode = "idle";
      send(ws, { type: "error", message: "No ring free. Try again." });
    }
  }

  async initRoom(roomId, payload) {
    const id = this.env.ROOMS.idFromName(roomId);
    const res = await this.env.ROOMS.get(id).fetch("https://room.internal/init", {
      method: "POST",
      body: JSON.stringify({ roomId, ...payload }),
    });
    if (!res.ok) throw new Error(await res.text());
  }
}

function parse(message) {
  try {
    const text = typeof message === "string" ? message : new TextDecoder().decode(message);
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function send(ws, payload) {
  try {
    ws.send(JSON.stringify(payload));
  } catch {
    /* socket closing */
  }
}
