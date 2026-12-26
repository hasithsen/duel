const base = process.argv[2] || "http://127.0.0.1:8787";
const wsBase = base.replace(/^http/, "ws");

const page = await fetch(base);
const html = await page.text();
if (!page.ok || !html.includes("KNOCKOUT")) throw new Error(`page ${page.status}`);
const health = await fetch(`${base}/health`).then((res) => res.json());
if (!health.ok) throw new Error("health");

const info = await queue("spar", "SMOKE");
const room = await connect(info);
const seen = new Set();
let hp = 100;
const started = Date.now();
while (Date.now() - started < 8000) {
  if (room.phase === "fight" || room.phase === "ko" || room.phase === "end") {
    room.send({ type: "input", right: true, jab: room.phase === "fight" && room.tick % 15 === 0 });
  }
  await new Promise((resolve) => setTimeout(resolve, 50));
  if (room.phase) seen.add(room.phase);
  const foe = room.fighters?.find((fighter) => fighter.slot === 1);
  if (foe) hp = Math.min(hp, foe.hp);
  if (seen.has("fight") && (seen.has("ko") || seen.has("end") || hp < 100)) break;
}
room.ws.close();
if (!seen.has("countdown") || !seen.has("fight")) {
  throw new Error(`phases ${[...seen].join(",")}`);
}
console.log(`ok phases=${[...seen].join(",")} foeHp=${hp}`);
process.exit(0);

function queue(mode, name) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${wsBase}/ws/lobby`);
    const timer = setTimeout(() => reject(new Error("lobby timeout")), 8000);
    ws.onmessage = (event) => {
      const msg = JSON.parse(event.data);
      if (msg.type === "matched") {
        clearTimeout(timer);
        ws.close();
        resolve(msg);
      }
      if (msg.type === "error") reject(new Error(msg.message));
    };
    ws.onopen = () => ws.send(JSON.stringify({ type: mode, name }));
    ws.onerror = () => reject(new Error("lobby socket"));
  });
}

function connect(info) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${wsBase}/ws/room/${info.roomId}?token=${encodeURIComponent(info.token)}`);
    const state = { ws, phase: "", tick: 0, fighters: [], send(msg) { ws.send(JSON.stringify(msg)); } };
    const timer = setTimeout(() => reject(new Error("room timeout")), 8000);
    ws.onopen = () => {
      clearTimeout(timer);
      resolve(state);
    };
    ws.onmessage = (event) => {
      const msg = JSON.parse(event.data);
      if (msg.type === "state" && msg.phase) {
        state.phase = msg.phase;
        state.tick = msg.tick || 0;
        state.fighters = msg.fighters || [];
      }
    };
    ws.onerror = () => reject(new Error("room socket"));
  });
}
