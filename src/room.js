import { botInput, pickBot } from "./bots.js";
import { blankInput, createMatch, forfeit, step } from "./sim.js";

const TICK_MS = 33;
const DISCONNECT_MS = 5000;
const WAIT_MS = 12000;

export class GameRoom {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.meta = null;
    this.match = null;
    this.level = [blankInput(), blankInput()];
    this.press = [blankInput(), blankInput()];
    this.rematch = new Set();
    this.sockets = new Map();
    this.joinedAt = 0;
    this.dcAt = [0, 0];
    this.msgWindow = 0;
    this.msgCount = 0;
    this.timer = null;
    this.ticking = false;
    this.lastSave = 0;
    this.ctx.blockConcurrencyWhile(async () => {
      this.meta = (await this.ctx.storage.get("meta")) || null;
      this.match = (await this.ctx.storage.get("match")) || null;
    });
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (request.method === "POST" && url.pathname === "/init") {
      if (this.meta) return new Response("exists", { status: 409 });
      const body = await request.json();
      this.meta = {
        roomId: body.roomId,
        players: body.players,
        bot: body.bot || null,
      };
      await this.ctx.storage.put("meta", this.meta);
      return new Response("ok");
    }

    if (request.headers.get("Upgrade") !== "websocket") {
      return new Response("expected websocket", { status: 426 });
    }
    if (!this.meta) this.meta = (await this.ctx.storage.get("meta")) || null;
    if (!this.meta) return new Response("unknown room", { status: 404 });

    const token = url.searchParams.get("token");
    const player = this.meta.players.find((entry) => entry.token && entry.token === token);
    if (!player || player.bot) return new Response("bad token", { status: 401 });

    const previous = this.sockets.get(player.slot);
    if (previous) {
      this.sockets.delete(player.slot);
      try {
        previous.close(4000, "replaced");
      } catch {
        /* already closed */
      }
    }

    const pair = new WebSocketPair();
    const server = pair[1];
    server.accept();
    server.slot = player.slot;
    this.sockets.set(player.slot, server);
    this.dcAt[player.slot] = 0;
    if (!this.joinedAt) this.joinedAt = Date.now();
    server.addEventListener("message", (event) => this.onMessage(server, event.data));
    server.addEventListener("close", () => this.onClose(server));
    server.addEventListener("error", () => {
      try {
        server.close();
      } catch {
        /* already gone */
      }
    });
    this.send(server, this.welcome(player.slot));
    if (this.match) this.send(server, this.snapshot());
    this.kick();
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  onMessage(ws, message) {
    const slot = ws.slot;
    if (slot == null) return;
    const msg = parse(message);
    if (!msg) return;

    const now = Date.now();
    if (now - this.msgWindow > 1000) {
      this.msgWindow = now;
      this.msgCount = 0;
    }
    this.msgCount += 1;
    if (this.msgCount > 90 && msg.type === "input") return;

    if (msg.type === "ping") {
      this.send(ws, { type: "pong", t: msg.t });
      return;
    }

    if (msg.type === "input") {
      const level = this.level[slot];
      const press = this.press[slot];
      level.left = !!msg.left;
      level.right = !!msg.right;
      level.block = !!msg.block;
      if (msg.jab) press.jab = true;
      if (msg.cross) press.cross = true;
      if (msg.dodge) press.dodge = true;
      return;
    }

    if (msg.type === "rematch") {
      if (!this.match || this.match.phase !== "end") return;
      this.rematch.add(slot);
      const humans = this.meta.players.filter((entry) => !entry.bot);
      if (humans.every((entry) => this.rematch.has(entry.slot))) {
        this.startMatch();
        this.kick();
      } else {
        this.broadcast({ type: "rematch", ready: [...this.rematch] });
      }
      return;
    }

    if (msg.type === "leave") {
      if (this.match) {
        forfeit(this.match, slot);
        this.broadcast(this.snapshot());
        this.persistMatch();
      }
      try {
        ws.close(1000, "leave");
      } catch {
        /* already closed */
      }
    }
  }

  onClose(ws) {
    if (this.sockets.get(ws.slot) === ws) this.sockets.delete(ws.slot);
    if (ws.slot == null) return;
    this.dcAt[ws.slot] = Date.now();
    this.rematch.delete(ws.slot);
    this.kick();
  }

  kick() {
    if (this.timer) return;
    this.timer = setInterval(() => this.tick(), TICK_MS);
  }

  stop() {
    if (!this.timer) return;
    clearInterval(this.timer);
    this.timer = null;
  }

  async tick() {
    if (this.ticking || !this.meta) return;
    this.ticking = true;
    try {
      if (!this.match) {
        if (this.sockets.size === 0) {
          this.stop();
          return;
        }
        await this.maybeBotFill();
        if (this.humansReady()) this.startMatch();
        if (!this.match) return;
      }
      if (this.match.phase === "end") {
        this.stop();
        this.persistMatch();
        return;
      }
      this.checkDisconnects();
      this.simulate();
      this.broadcast(this.snapshot());
      const now = Date.now();
      if (now - this.lastSave > 800 || this.match.phase === "ko" || this.match.phase === "decision") {
        this.lastSave = now;
        this.persistMatch();
      }
    } catch (err) {
      console.log("tick failed", err);
    } finally {
      this.ticking = false;
    }
  }

  simulate() {
    const inputs = [0, 1].map((slot) => {
      const player = this.meta.players[slot];
      if (player?.bot) return this.match.bot ? botInput(this.match, this.match.bot) : blankInput();
      const level = this.level[slot];
      const press = this.press[slot];
      return {
        left: !!level.left,
        right: !!level.right,
        block: !!level.block,
        jab: !!press.jab,
        cross: !!press.cross,
        dodge: !!press.dodge,
      };
    });
    const result = step(this.match, inputs);
    if (result.consumedInputs) this.press = [blankInput(), blankInput()];
  }

  humansReady() {
    return this.meta.players.filter((player) => !player.bot).every((player) => this.socketFor(player.slot));
  }

  async maybeBotFill() {
    if (!this.joinedAt || Date.now() - this.joinedAt < WAIT_MS) return;
    const humans = this.meta.players.filter((player) => !player.bot);
    const missing = humans.filter((player) => !this.socketFor(player.slot));
    if (missing.length !== 1 || humans.length < 2) return;
    const bot = pickBot();
    const seat = missing[0];
    seat.bot = true;
    seat.name = bot.name;
    seat.token = null;
    this.meta.bot = {
      slot: seat.slot,
      profileKey: bot.key,
      seed: (Date.now() ^ (seat.slot + 1) * 997) >>> 0,
      quote: bot.quote,
    };
    await this.ctx.storage.put("meta", this.meta);
  }

  startMatch() {
    this.match = createMatch({
      names: this.meta.players.map((player) => player.name),
      bot: this.meta.bot,
    });
    this.rematch = new Set();
    this.press = [blankInput(), blankInput()];
    console.log(`bout ${this.meta.players.map((player) => player.name).join(" vs ")}`);
    this.broadcast(this.snapshot());
  }

  checkDisconnects() {
    if (!this.match || (this.match.phase !== "fight" && this.match.phase !== "countdown")) return;
    const now = Date.now();
    for (const player of this.meta.players) {
      if (player.bot) continue;
      if (this.socketFor(player.slot)) {
        this.dcAt[player.slot] = 0;
        continue;
      }
      if (!this.dcAt[player.slot]) this.dcAt[player.slot] = now;
      if (now - this.dcAt[player.slot] > DISCONNECT_MS) {
        forfeit(this.match, player.slot);
        this.dcAt[player.slot] = 0;
      }
    }
  }

  welcome(slot) {
    const me = this.meta.players[slot];
    const them = this.meta.players[1 - slot];
    return {
      type: "welcome",
      slot,
      you: me.name,
      opponent: them.name,
      bot: !!them.bot,
      quote: this.meta.bot?.quote || "",
      players: this.meta.players.map((player) => ({
        slot: player.slot,
        name: player.name,
        bot: !!player.bot,
      })),
    };
  }

  snapshot() {
    const match = this.match;
    if (!match) return { type: "state", phase: "waiting" };
    return {
      type: "state",
      tick: match.tick,
      phase: match.phase,
      phaseTime: match.phaseTime,
      timeLeft: match.timeLeft,
      hitstop: match.hitstop,
      swing: match.swing,
      winner: match.winner,
      reason: match.reason,
      events: match.events,
      stats: match.stats,
      fighters: match.fighters.map((fighter) => ({
        slot: fighter.slot,
        name: fighter.name,
        x: Math.round(fighter.x * 10) / 10,
        hp: Math.round(fighter.hp),
        stamina: Math.round(fighter.stamina),
        state: fighter.state,
        stateTime: fighter.stateTime,
        facing: fighter.facing,
        combo: fighter.combo,
        ko: fighter.ko,
      })),
    };
  }

  socketFor(slot) {
    return this.sockets.get(slot) || null;
  }

  broadcast(payload) {
    const text = JSON.stringify(payload);
    for (const ws of this.sockets.values()) {
      try {
        ws.send(text);
      } catch {
        /* skip a closing socket */
      }
    }
  }

  send(ws, payload) {
    try {
      ws.send(JSON.stringify(payload));
    } catch {
      /* socket closing */
    }
  }

  persistMatch() {
    if (!this.match) return;
    const copy = structuredClone(this.match);
    copy.events = [];
    this.ctx.waitUntil(this.ctx.storage.put("match", copy));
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
