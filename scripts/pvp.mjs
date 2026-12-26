const wsBase = "ws://127.0.0.1:8787";

const [a, b] = await Promise.all([queue("RED"), queue("BLUE")]);
if (a.bot || b.bot) throw new Error("paired with a bot");
if (a.roomId !== b.roomId) throw new Error("different rooms");
if (a.opponent !== "BLUE" || b.opponent !== "RED") throw new Error("names");
const red = await connect(a);
const blue = await connect(b);
const deadline = Date.now() + 5000;
while (Date.now() < deadline && (red.phase !== "fight" || blue.phase !== "fight")) {
  await new Promise((resolve) => setTimeout(resolve, 40));
}
red.ws.close();
blue.ws.close();
if (red.phase !== "fight" || blue.phase !== "fight") {
  throw new Error(`phases ${red.phase} ${blue.phase}`);
}
console.log("ok pvp", a.roomId);
process.exit(0);

function queue(name) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${wsBase}/ws/lobby`);
    const timer = setTimeout(() => reject(new Error(`timeout ${name}`)), 6000);
    ws.onopen = () => ws.send(JSON.stringify({ type: "queue", name }));
    ws.onmessage = (event) => {
      const msg = JSON.parse(event.data);
      if (msg.type === "matched") {
        clearTimeout(timer);
        ws.close();
        resolve(msg);
      }
      if (msg.type === "error") reject(new Error(msg.message));
    };
    ws.onerror = () => reject(new Error("lobby"));
  });
}

function connect(info) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${wsBase}/ws/room/${info.roomId}?token=${encodeURIComponent(info.token)}`);
    const state = { ws, phase: "" };
    ws.onopen = () => resolve(state);
    ws.onmessage = (event) => {
      const msg = JSON.parse(event.data);
      if (msg.type === "state" && msg.phase) state.phase = msg.phase;
    };
    ws.onerror = () => reject(new Error("room"));
  });
}
