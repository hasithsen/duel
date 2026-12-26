const RING_LEFT = 160;
const RING_RIGHT = 1120;
const CENTER = (RING_LEFT + RING_RIGHT) / 2;
const WORLD_W = 1280;
const WORLD_H = 720;
const GROUND = 575;

const RED = {
  shorts: "#d23a2e",
  trim: "#f0d48a",
  glove: "#ff4a3a",
  gloveDark: "#9d241c",
  skin: "#e0ac78",
  skinShade: "#c48458",
  hair: "#241910",
  boot: "#1b1411",
  wrap: "#f4ead7",
};
const BLUE = {
  shorts: "#2454d6",
  trim: "#f0d48a",
  glove: "#4d7dff",
  gloveDark: "#1a3c9c",
  skin: "#c68745",
  skinShade: "#a56c34",
  hair: "#1a120e",
  boot: "#141414",
  wrap: "#f4ead7",
};

const canvas = document.getElementById("view");
const ctx = canvas.getContext("2d");
const menu = document.getElementById("menu");
const hud = document.getElementById("hud");
const result = document.getElementById("result");
const pad = document.getElementById("pad");
const nameInput = document.getElementById("name");
const statusEl = document.getElementById("status");
const recordEl = document.getElementById("record");
const findBtn = document.getElementById("find");
const sparBtn = document.getElementById("spar");
const cancelBtn = document.getElementById("cancel");

const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
const touchPreferred = matchMedia("(pointer: coarse)").matches;

let view = { w: 1280, h: 720, scale: 1, ox: 0, oy: 0 };
let mySlot = 0;
let quote = "";
let latest = null;
let stateAt = 0;
let lastEventTick = -1;
let room = null;
let lobby = null;
let playing = false;
let leftOnPurpose = false;
let sawFight = false;
let recorded = false;
let fightBanner = 0;
let trauma = 0;
let flash = 0;
let pingMs = 0;
let pred = null;
let boutCombo = 0;
let shownCombo = 0;
let camSnap = true;
const viewCam = { ox: 0, oy: 0, scale: 1, ready: false };
const grain = makeGrain();
const shownHp = [100, 100];
const ghostHp = [100, 100];
const visualX = [null, null];
const notes = [];
const sparks = [];
const keys = { left: false, right: false, block: false };
let edges = { jab: false, cross: false, dodge: false };
let padLeft = false;
let padRight = false;
let padBlock = false;

const audio = createAudio();
const floorTex = makeFloor();
const crowd = makeCrowd();
nameInput.value = localStorage.getItem("ko-name") || "";
paintRecord();
syncMute();

findBtn.addEventListener("click", () => play("queue"));
sparBtn.addEventListener("click", () => play("spar"));
cancelBtn.addEventListener("click", cancelSearch);
nameInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter") play("queue");
});
document.getElementById("rematch").addEventListener("click", requestRematch);
document.getElementById("corner").addEventListener("click", leaveBout);
document.getElementById("leave").addEventListener("click", leaveBout);
document.getElementById("mute").addEventListener("click", () => {
  audio.toggle();
  syncMute();
});

window.addEventListener("pointerdown", (event) => {
  if (event.pointerType !== "touch") return;
  document.body.classList.add("touching");
  if (playing) pad.hidden = false;
});
window.addEventListener("keydown", onKeyDown);
window.addEventListener("keyup", onKeyUp);
window.addEventListener("blur", clearKeys);
window.addEventListener("resize", () => {
  fit();
  if (playing) pad.hidden = !wantsTouch();
});
document.getElementById("stick").addEventListener("pointerdown", stickDown);
document.getElementById("stick").addEventListener("pointermove", stickMove);
document.getElementById("stick").addEventListener("pointerup", stickUp);
document.getElementById("stick").addEventListener("pointercancel", stickUp);
pad.addEventListener("contextmenu", (event) => event.preventDefault());
for (const button of document.querySelectorAll(".pad-actions button")) {
  button.addEventListener("pointerdown", (event) => {
    event.preventDefault();
    button.setPointerCapture(event.pointerId);
    button.classList.add("down");
    if (button.dataset.act === "block") button.setAttribute("aria-pressed", "true");
    buzz(12);
    const act = button.dataset.act;
    if (act === "block") padBlock = true;
    else edges[act] = true;
    sendInput();
  });
  const release = () => {
    button.classList.remove("down");
    if (button.dataset.act === "block") {
      padBlock = false;
      button.setAttribute("aria-pressed", "false");
    }
  };
  button.addEventListener("pointerup", release);
  button.addEventListener("pointercancel", release);
}

fit();
requestAnimationFrame(frame);
setInterval(sendInput, 40);
setInterval(sendPing, 1000);

function play(mode) {
  audio.unlock();
  if (lobby || playing) return;
  rememberName();
  setBusy(true);
  statusEl.textContent = mode === "spar" ? "A sparring partner is climbing through the ropes…" : "Looking for a fight…";
  const socket = new WebSocket(`${wsOrigin()}/ws/lobby`);
  lobby = socket;
  const timer = setTimeout(() => failSearch("The gym stayed empty. Try again."), 12000);
  socket.onopen = () => {
    socket.send(JSON.stringify({ type: mode, name: currentName() }));
  };
  socket.onmessage = (event) => {
    const msg = JSON.parse(event.data);
    if (msg.type === "queued") statusEl.textContent = "Looking for a fight…";
    if (msg.type === "matched") {
      clearTimeout(timer);
      socket.close();
      lobby = null;
      connectRoom(msg).catch((err) => {
        playing = false;
        room = null;
        failSearch(err.message);
      });
    }
    if (msg.type === "error") {
      clearTimeout(timer);
      failSearch(msg.message);
    }
  };
  socket.onerror = () => {
    clearTimeout(timer);
    failSearch("Can't reach the gym. Start it with npm run dev.");
  };
}

function failSearch(message) {
  if (lobby) {
    try { lobby.close(); } catch { /* already closed */ }
  }
  lobby = null;
  statusEl.textContent = message;
  setBusy(false);
}

function cancelSearch() {
  if (!lobby) return;
  try { lobby.send(JSON.stringify({ type: "cancel" })); } catch { /* ignore */ }
  try { lobby.close(); } catch { /* ignore */ }
  lobby = null;
  statusEl.textContent = "Search cancelled.";
  setBusy(false);
}

function connectRoom(info) {
  mySlot = info.slot;
  quote = info.quote || "";
  leftOnPurpose = false;
  recorded = false;
  sawFight = false;
  latest = null;
  pred = null;
  visualX[0] = visualX[1] = null;
  shownHp[0] = shownHp[1] = 100;
  ghostHp[0] = ghostHp[1] = 100;
  boutCombo = 0;
  shownCombo = 0;
  notes.length = 0;
  document.getElementById("name-me").textContent = currentName();
  document.getElementById("name-foe").textContent = info.opponent;
  document.getElementById("foe-tag").textContent = info.bot ? "SPAR" : "FOE";
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(`${wsOrigin()}/ws/room/${info.roomId}?token=${encodeURIComponent(info.token)}`);
    room = socket;
    let opened = false;
    socket.onopen = () => {
      opened = true;
      resolve();
    };
    socket.onmessage = onRoomMessage;
    socket.onerror = () => {
      if (!opened) reject(new Error("The ring didn't open."));
    };
    socket.onclose = () => {
      if (!leftOnPurpose && playing) {
        playing = false;
        statusEl.textContent = "Connection dropped.";
        showMenu();
      }
    };
  });
}

function onRoomMessage(event) {
  const msg = JSON.parse(event.data);
  if (msg.type === "welcome") {
    mySlot = msg.slot;
    quote = msg.quote || quote;
    document.getElementById("name-me").textContent = msg.you;
    document.getElementById("name-foe").textContent = msg.opponent;
    document.getElementById("foe-tag").textContent = msg.bot ? "SPAR" : "FOE";
    showBout();
    return;
  }
  if (msg.type === "pong" && msg.t) {
    pingMs = Math.max(0, Date.now() - msg.t);
    document.getElementById("ping").textContent = `${pingMs} MS`;
    return;
  }
  if (msg.type === "rematch") {
    const otherReady = (msg.ready || []).some((slot) => slot !== mySlot);
    if (!otherReady) document.getElementById("result-copy").textContent = "Waiting for the other corner…";
    return;
  }
  if (msg.type !== "state") return;
  latest = msg;
  stateAt = performance.now();
  if (msg.phase === "fight") sawFight = true;
  if (msg.tick !== lastEventTick) {
    lastEventTick = msg.tick;
    handleEvents(msg.events || []);
  }
  if (msg.phase === "countdown") {
    recorded = false;
    if (msg.phaseTime > 80) visualX[0] = visualX[1] = null;
    result.hidden = true;
    document.getElementById("rematch").disabled = false;
  }
  if (msg.phase === "end") showResult(msg);
  updateHud(msg);
}

function showBout() {
  playing = true;
  menu.hidden = true;
  hud.hidden = false;
  result.hidden = true;
  pad.hidden = !wantsTouch();
  camSnap = true;
  document.body.classList.add("in-bout");
  setBusy(false);
  statusEl.textContent = "";
}

function showMenu() {
  playing = false;
  menu.hidden = false;
  hud.hidden = true;
  result.hidden = true;
  pad.hidden = true;
  document.body.classList.remove("in-bout", "danger", "swing-round");
  camSnap = true;
  releasePad();
  setBusy(false);
  paintRecord();
}

function wantsTouch() {
  return touchPreferred || window.innerWidth < 960 || document.body.classList.contains("touching");
}

function showResult(msg) {
  const prevStreak = Number(localStorage.getItem("ko-streak") || 0);
  const prevBest = Number(localStorage.getItem("ko-best") || 0);
  const prevCombo = Number(localStorage.getItem("ko-combo") || 0);
  if (sawFight && !recorded) {
    recorded = true;
    sawFight = false;
    const outcome = msg.winner === "draw" ? "draw" : msg.winner === mySlot ? "win" : "loss";
    saveRecord(outcome, msg.reason === "ko" && outcome === "win");
  }
  const me = fighterBySlot(mySlot);
  const foe = fighterBySlot(1 - mySlot);
  const mine = msg.stats?.[mySlot] || { landed: 0, thrown: 0 };
  const won = msg.winner === mySlot;
  const draw = msg.winner === "draw";
  const streak = Number(localStorage.getItem("ko-streak") || 0);
  let kicker = "Decision";
  let title = draw ? "DRAW" : won ? "YOU WIN" : "YOU LOSE";
  let copy = draw ? "Even on the cards." : won ? `You took the round from ${foe?.name || "them"}.` : `${foe?.name || "They"} took the round.`;
  if (msg.reason === "ko") {
    kicker = "Knockout";
    copy = draw ? "You both went down." : won ? `You dropped ${foe?.name || "them"}.` : `${foe?.name || "They"} dropped you.`;
  } else if (msg.reason === "double") {
    kicker = "Double knockdown";
    title = "DRAW";
    copy = "You both went down.";
  } else if (msg.reason === "quit") {
    kicker = "Walkover";
    copy = won ? "The other corner left the ring." : "You left the ring.";
  }
  let heat = "";
  if (won && streak >= 2) heat = streak > prevBest ? `NEW BEST · STREAK ${streak}` : `STREAK ${streak}`;
  else if (!won && !draw && prevStreak >= 2) heat = `STREAK ${prevStreak} SNAPPED`;
  else if (boutCombo >= 3 && boutCombo >= prevCombo) heat = `BEST COMBO · ${boutCombo}`;
  else if (boutCombo >= 3) heat = `${boutCombo} HIT COMBO`;
  const heatEl = document.getElementById("result-heat");
  heatEl.hidden = !heat;
  heatEl.textContent = heat;
  document.getElementById("result-kicker").textContent = kicker;
  document.getElementById("result-title").textContent = title;
  document.getElementById("result-copy").textContent = copy;
  const accuracy = mine.thrown ? Math.round((mine.landed / mine.thrown) * 100) : 0;
  document.getElementById("result-stats").textContent =
    `${mine.landed} landed · ${accuracy}% · ${me ? me.hp : 0} hp left`;
  const again = document.getElementById("rematch");
  if (won && streak >= 3) again.textContent = "Protect the streak";
  else if (!won && !draw && prevStreak >= 2) again.textContent = "Get it back";
  else again.textContent = "Run it back";
  result.hidden = false;
}

function requestRematch() {
  if (!room || room.readyState !== WebSocket.OPEN) return;
  room.send(JSON.stringify({ type: "rematch" }));
  document.getElementById("rematch").disabled = true;
  document.getElementById("result-copy").textContent = "Waiting for the other corner…";
}

function leaveBout() {
  leftOnPurpose = true;
  if (room && room.readyState === WebSocket.OPEN) {
    try { room.send(JSON.stringify({ type: "leave" })); } catch { /* ignore */ }
  }
  if (room) {
    try { room.close(); } catch { /* ignore */ }
  }
  room = null;
  showMenu();
}

function updateHud(msg) {
  const me = fighterBySlot(mySlot);
  const foe = fighterBySlot(1 - mySlot);
  if (!me || !foe) return;
  easeBar(mySlot, me.hp, "hp-me", "ghost-me");
  easeBar(1 - mySlot, foe.hp, "hp-foe", "ghost-foe");
  document.getElementById("st-me").style.width = `${me.stamina}%`;
  document.getElementById("st-foe").style.width = `${foe.stamina}%`;
  document.getElementById("st-me").parentElement.classList.toggle("low", me.stamina <= 24);
  document.getElementById("st-foe").parentElement.classList.toggle("low", foe.stamina <= 24);
  const secs = Math.max(0, msg.timeLeft ?? 45);
  document.getElementById("clock").textContent = `0:${String(secs).padStart(2, "0")}`;
  const liveSwing = !!msg.swing && msg.phase === "fight";
  document.getElementById("clock").classList.toggle("swing", liveSwing);
  document.body.classList.toggle("swing-round", liveSwing);
  document.body.classList.toggle("danger", msg.phase === "fight" && me.hp > 0 && me.hp <= 28);
  const comboEl = document.getElementById("combo");
  const combo = me.combo || 0;
  if (combo > boutCombo) boutCombo = combo;
  if (combo >= 2 && (msg.phase === "fight" || msg.phase === "ko")) {
    comboEl.hidden = false;
    comboEl.textContent = combo === 2 ? "2 HIT" : `${combo} HITS`;
    if (combo !== shownCombo) {
      comboEl.classList.remove("pop");
      void comboEl.offsetWidth;
      comboEl.classList.add("pop");
    }
  } else {
    comboEl.hidden = true;
  }
  shownCombo = combo;
  const tag = document.getElementById("round-tag");
  if (msg.phase === "countdown") tag.textContent = "HANDS UP";
  else if (msg.phase === "ko") tag.textContent = "DOWN";
  else if (msg.swing) tag.textContent = secs <= 10 ? `SWING ${secs}` : "SWING";
  else if (msg.phase === "fight") tag.textContent = "LIVE";
  else tag.textContent = "BOUT";
}

function easeBar(slot, hp, valId, ghostId) {
  shownHp[slot] += (hp - shownHp[slot]) * 0.22;
  if (hp > ghostHp[slot]) ghostHp[slot] = hp;
  ghostHp[slot] += (hp - ghostHp[slot]) * 0.045;
  document.getElementById(valId).style.width = `${Math.max(0, shownHp[slot])}%`;
  document.getElementById(ghostId).style.width = `${Math.max(0, ghostHp[slot])}%`;
}

function handleEvents(events) {
  for (const event of events) {
    if (event.type === "bell") {
      audio.bell();
      fightBanner = 28;
    } else if (event.type === "count") {
      audio.beep();
    } else if (event.type === "hit") {
      if (event.damage >= 12) audio.cross();
      else audio.jab();
      addTrauma(event.counter ? 0.75 : event.blocked ? 0.2 : 0.45);
      flash = Math.max(flash, event.counter ? 0.7 : 0.35);
      burst(event.x, event.counter ? "#ffe08a" : "#fff4e4");
      rumble(event.damage >= 12 ? 0.7 : 0.35);
      if (event.attacker === mySlot && event.combo > boutCombo) boutCombo = event.combo;
      if (event.defender === mySlot) buzz(event.damage >= 12 ? [18, 24, 28] : 16);
      else if (event.attacker === mySlot && !event.blocked) buzz(event.combo >= 3 ? 22 : 10);
      if (event.perfect) note("PERFECT", event.x, "#fff");
      else if (event.counter) note("COUNTER", event.x, "#ffe08a");
      else if (event.blocked) note("CHIP", event.x, "#f4ead7");
      else note(String(event.damage), event.x, "#fff6ea");
      if (event.rocked) note("ROCKED", event.x, "#ff5a3c", 36);
    } else if (event.type === "perfect") {
      audio.perfect();
      addTrauma(0.35);
      note("PERFECT", event.x, "#fff");
    } else if (event.type === "whiff" && event.slot === mySlot) {
      audio.whiff();
    } else if (event.type === "break") {
      audio.break();
      note("GUARD BREAK", event.x, "#ff5a3c");
    } else if (event.type === "swing") {
      audio.beep();
      note("SWING ROUND", CENTER, "#e23b2b", 0);
    } else if (event.type === "ko") {
      audio.ko();
      addTrauma(1);
      flash = 1;
      buzz([24, 30, 50, 40, 80]);
      note(event.winner === "draw" ? "BOTH DOWN" : "KNOCKOUT", event.x || CENTER, "#f4ead7", 0);
    } else if (event.type === "decision") {
      audio.bell();
    }
  }
}

function note(text, x, color, lift = 0) {
  notes.push({ text, x, y: 300 - lift, life: 1, color });
}

function burst(x, color) {
  const origin = viewX(x);
  for (let i = 0; i < 10; i += 1) {
    sparks.push({
      x: origin,
      y: GROUND - 150,
      vx: (Math.random() - 0.5) * 9,
      vy: -2 - Math.random() * 5,
      life: 1,
      color,
    });
  }
}

function addTrauma(amount) {
  trauma = Math.min(1, trauma + (reduceMotion ? amount * 0.15 : amount));
}

function frame(now) {
  fit();
  const cam = cameraRig(now);
  const jump = Math.hypot(cam.ox - viewCam.ox, cam.oy - viewCam.oy);
  if (!viewCam.ready || camSnap || reduceMotion || jump > 280) {
    viewCam.ox = cam.ox;
    viewCam.oy = cam.oy;
    viewCam.scale = cam.scale;
    viewCam.ready = true;
    camSnap = false;
  } else {
    const follow = playing ? 0.14 : 0.06;
    viewCam.ox += (cam.ox - viewCam.ox) * follow;
    viewCam.oy += (cam.oy - viewCam.oy) * follow;
    viewCam.scale += (cam.scale - viewCam.scale) * follow;
  }
  view.scale = viewCam.scale;
  view.ox = viewCam.ox;
  view.oy = viewCam.oy;
  trauma *= 0.9;
  flash *= 0.86;
  const shake = trauma * trauma * (reduceMotion ? 2 : 12);
  const sx = (Math.random() - 0.5) * shake;
  const sy = (Math.random() - 0.5) * shake;
  const punch = 1 + trauma * (reduceMotion ? 0 : 0.045);
  ctx.clearRect(0, 0, view.w, view.h);
  drawBackdrop(now);
  ctx.save();
  ctx.translate(view.w / 2, view.h * 0.46);
  ctx.scale(punch, punch);
  ctx.translate(-view.w / 2, -view.h * 0.46);
  ctx.translate(view.ox + sx, view.oy + sy);
  ctx.scale(view.scale, view.scale);
  drawWorld(now);
  ctx.restore();
  drawGrade(now);
  if (flash > 0.02) {
    ctx.fillStyle = `rgba(255,244,228,${flash * 0.28})`;
    ctx.fillRect(0, 0, view.w, view.h);
  }
  stepJuice();
  requestAnimationFrame(frame);
}

function cameraRig(now) {
  const w = view.w;
  const h = view.h;
  const portrait = h > w * 1.05;
  const wide = w >= 960 && !portrait;
  let fx = 640;
  let fy = 400;
  let fw = 1280;
  let fh = 720;

  if (playing && latest?.fighters?.length === 2) {
    const ax = viewX(latest.fighters[0].x);
    const bx = viewX(latest.fighters[1].x);
    const mid = (ax + bx) / 2;
    const span = Math.abs(ax - bx);
    if (portrait) {
      fw = Math.max(680, Math.min(1180, span + 340));
      fh = 700;
      fx = clamp(mid, 460, 820);
      fy = 455;
    } else if (!wide) {
      fw = Math.max(980, Math.min(1280, span + 420));
      fh = 700;
      fx = clamp(mid, 520, 760);
      fy = 430;
    } else {
      fw = 1320;
      fh = 760;
      fx = 640 + (mid - 640) * 0.18;
      fy = 400;
    }
  } else if (portrait) {
    fx = 860;
    fy = 400;
    fw = 860;
    fh = 720;
  } else if (!wide) {
    fx = 760;
    fy = 410;
    fw = 1180;
    fh = 740;
  } else {
    fx = 700;
    fy = 400;
    fw = 1380;
    fh = 780;
  }

  if (!playing && !reduceMotion) fx += Math.sin(now / 1700) * 16;
  const scale = Math.min(w / fw, h / fh);
  const hudH = playing ? 78 : 0;
  const padH = playing && wantsTouch() ? Math.min(portrait ? 230 : 170, h * (portrait ? 0.3 : 0.26)) : 0;
  const band = playing ? (hudH - padH) / 2 : (portrait ? -h * 0.14 : h * 0.02);
  return {
    scale,
    ox: w / 2 - fx * scale,
    oy: h / 2 - fy * scale + band,
  };
}

function drawBackdrop(now) {
  const sky = ctx.createLinearGradient(0, 0, 0, view.h);
  sky.addColorStop(0, "#050302");
  sky.addColorStop(0.28, "#140a08");
  sky.addColorStop(0.62, "#3a1812");
  sky.addColorStop(1, "#070504");
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, view.w, view.h);
  const lamps = [[0.18, 0.16], [0.5, 0.08], [0.82, 0.18]];
  for (const [lx, ly] of lamps) {
    const lamp = ctx.createRadialGradient(view.w * lx, view.h * ly, 2, view.w * lx, view.h * ly, view.w * 0.16);
    lamp.addColorStop(0, "rgba(255, 196, 130, 0.16)");
    lamp.addColorStop(1, "rgba(255, 196, 130, 0)");
    ctx.fillStyle = lamp;
    ctx.fillRect(0, 0, view.w, view.h);
  }
  void now;
}

function drawGrade(now) {
  const vignette = ctx.createRadialGradient(view.w * 0.5, view.h * 0.45, view.w * 0.18, view.w * 0.5, view.h * 0.5, view.w * 0.72);
  vignette.addColorStop(0, "rgba(0,0,0,0)");
  vignette.addColorStop(1, "rgba(0,0,0,0.48)");
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, view.w, view.h);
  if (document.body.classList.contains("danger")) {
    const beat = reduceMotion ? 0.28 : 0.18 + (Math.sin(now / 140) * 0.5 + 0.5) * 0.22;
    const wash = ctx.createRadialGradient(view.w * 0.5, view.h * 0.55, view.w * 0.1, view.w * 0.5, view.h * 0.5, view.w * 0.7);
    wash.addColorStop(0, "rgba(180, 16, 8, 0)");
    wash.addColorStop(1, `rgba(180, 16, 8, ${beat})`);
    ctx.fillStyle = wash;
    ctx.fillRect(0, 0, view.w, view.h);
  } else if (document.body.classList.contains("swing-round")) {
    ctx.fillStyle = "rgba(226, 59, 43, 0.08)";
    ctx.fillRect(0, 0, view.w, view.h);
  }
  ctx.save();
  ctx.globalAlpha = 0.028;
  ctx.fillStyle = grainPattern;
  ctx.fillRect(0, 0, view.w, view.h);
  ctx.restore();
}

function drawWorld(now) {
  drawSpotlight();
  drawCrowd(now);
  drawRing(false);
  if (!playing || !latest?.fighters) drawGymGhost(now);
  else drawFighters(now);
  drawRing(true);
  drawNotes();
  drawBanner();
  if (playing && latest?.phase === "fight" && latest.tick < 160 && pad.hidden) drawHelp();
}

let nextCrowd = 0;
function drawSpotlight() {
  const glow = ctx.createRadialGradient(640, 250, 30, 640, 460, 560);
  glow.addColorStop(0, "rgba(255, 214, 160, 0.28)");
  glow.addColorStop(0.45, "rgba(255, 170, 90, 0.08)");
  glow.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 80, WORLD_W, 620);
}

function drawCrowd(now) {
  const low = Math.min(latest?.fighters?.[0]?.hp ?? 100, latest?.fighters?.[1]?.hp ?? 100);
  const energy = latest ? Math.max(0.08, (100 - low) / 100) : 0.12;
  const mine = fighterBySlot(mySlot);
  const roar = Math.min(1, energy + ((mine?.combo || 0) >= 2 ? 0.2 : 0));
  if (now > nextCrowd) {
    nextCrowd = now + 250;
    audio.crowd(0.014 + roar * 0.06);
  }
  ctx.fillStyle = "rgba(6, 3, 2, 0.55)";
  ctx.fillRect(40, 128, 1200, 210);
  for (const head of crowd) {
    const bob = Math.sin(now / 280 + head.x * 0.02) * (2 + roar * 6);
    const y = head.y + bob;
    ctx.fillStyle = head.shirt;
    ctx.fillRect(head.x - head.r - 1, y + head.r * 0.45, head.r * 2 + 2, head.r * 1.35);
    ctx.fillStyle = head.skin;
    ctx.beginPath();
    ctx.arc(head.x, y, head.r, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#140e0b";
    ctx.beginPath();
    ctx.arc(head.x, y - 1, head.r, Math.PI * 1.05, Math.PI * 1.95);
    ctx.fill();
    if (roar > 0.28 && head.arm) {
      const up = Math.sin(now / 160 + head.x) * (4 + roar * 8);
      ctx.strokeStyle = head.skin;
      ctx.lineWidth = 3;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(head.x + head.r * 0.6, y + 4);
      ctx.lineTo(head.x + head.r * 1.5, y - 8 - up);
      ctx.stroke();
    }
  }
}

function drawRing(front) {
  if (!front) {
    ctx.fillStyle = "#3a2016";
    ctx.beginPath();
    ctx.moveTo(70, 500);
    ctx.lineTo(1210, 500);
    ctx.lineTo(1280, 700);
    ctx.lineTo(0, 700);
    ctx.fill();
    ctx.fillStyle = "#24140f";
    ctx.fillRect(0, 655, WORLD_W, 70);
    ctx.drawImage(floorTex, 150, 448, 980, 185);
    ctx.strokeStyle = "rgba(255,255,255,0.28)";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(640, 545, 78, 0, Math.PI * 2);
    ctx.stroke();
    ctx.font = "400 28px Anton, Impact, sans-serif";
    ctx.fillStyle = "rgba(255,255,255,0.2)";
    ctx.textAlign = "center";
    ctx.fillText("KO", 640, 556);
    rope(392, "#8d1f1c", 10);
    rope(452, "#f4ead7", 12);
    rope(508, "#1f3f9a", 14);
    post(128, "#e23b2b");
    post(1136, "#2c5fe0");
  } else {
    rope(392, "rgba(160,40,36,0.35)", 18);
    rope(470, "rgba(244,234,215,0.55)", 22);
    rope(530, "rgba(44,95,224,0.4)", 26);
  }
}

function rope(y, color, sag) {
  ctx.strokeStyle = color;
  ctx.lineWidth = 7;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(140, y);
  ctx.quadraticCurveTo(640, y + sag, 1140, y);
  ctx.stroke();
}

function post(x, color) {
  ctx.fillStyle = "#120c0a";
  ctx.fillRect(x, 268, 22, 390);
  ctx.fillStyle = color;
  for (const y of [292, 400, 508]) ctx.fillRect(x - 10, y, 42, 26);
  ctx.fillStyle = "#f0d48a";
  ctx.fillRect(x - 10, 292, 42, 5);
}

function drawFighters(now) {
  const extra = latest.hitstop ? 0 : Math.min(1.4, (performance.now() - stateAt) / 33);
  for (const fighter of [...latest.fighters].sort((a, b) => a.slot - b.slot)) {
    const visual = presentFighter(fighter, extra);
    const palette = fighter.slot === mySlot ? RED : BLUE;
    drawBoxer(visual, palette, now);
  }
}

function presentFighter(fighter, extra) {
  const target = viewX(fighter.x);
  const index = fighter.slot;
  if (visualX[index] == null) visualX[index] = target;
  const follow = fighter.slot === mySlot ? 0.5 : 0.32;
  visualX[index] += (target - visualX[index]) * follow;
  let state = fighter.state;
  let stateTime = fighter.stateTime + extra;
  if (fighter.slot === mySlot && pred && (state === "idle" || state === "walk" || state === "block")) {
    const age = (performance.now() - pred.at) / 33;
    if (age < 8) {
      state = pred.state;
      stateTime = age;
    } else pred = null;
  } else if (pred && fighter.state === pred.state) {
    pred = null;
  }
  return {
    ...fighter,
    x: visualX[index],
    facing: mySlot === 1 ? -fighter.facing : fighter.facing,
    state,
    stateTime,
  };
}

function drawGymGhost(now) {
  const cycle = (now / 1000) % 3.2;
  let state = "idle";
  let stateTime = (now / 40) % 40;
  if (cycle > 0.35 && cycle < 1.05) {
    state = "jab";
    stateTime = ((cycle - 0.35) / 0.7) * 14;
  } else if (cycle > 1.45 && cycle < 2.7) {
    state = "cross";
    stateTime = ((cycle - 1.45) / 1.25) * 26;
  }
  drawBoxer({ x: 760, facing: 1, state, stateTime, slot: 0 }, RED, now);
  const struck = (state === "jab" && stateTime > 4 && stateTime < 7) || (state === "cross" && stateTime > 10 && stateTime < 15);
  drawBag(980, struck ? 16 : Math.sin(now / 400) * 3);
}

function drawBag(x, lean) {
  ctx.save();
  ctx.translate(x, GROUND);
  ctx.rotate(lean * 0.012);
  ctx.fillStyle = "#5a4032";
  ctx.fillRect(-6, -250, 12, 40);
  ctx.fillStyle = "#8a2a24";
  roundRect(-38, -210, 76, 200, 24);
  ctx.fill();
  ctx.fillStyle = "#f4ead7";
  ctx.fillRect(-38, -150, 76, 8);
  ctx.fillRect(-38, -90, 76, 8);
  ctx.restore();
}

function drawBoxer(fighter, palette, now) {
  const pose = getPose(fighter, now);
  const lift = fighter.state === "dodge" ? Math.sin(Math.min(1, fighter.stateTime / 7) * Math.PI) * 16 : 0;
  ctx.save();
  ctx.translate(fighter.x, GROUND);
  if ((fighter.combo || 0) >= 3 && fighter.slot === mySlot) {
    ctx.fillStyle = fighter.combo >= 5 ? "rgba(255, 176, 32, 0.34)" : "rgba(255, 236, 200, 0.22)";
    ctx.beginPath();
    ctx.ellipse(0, -120, 50, 96, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = "rgba(0,0,0,0.28)";
  ctx.beginPath();
  ctx.ellipse(0, 6, 34 - lift * 0.4, 10, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.translate(0, -lift);
  ctx.scale(fighter.facing || 1, 1);
  if (fighter.state === "ko") ctx.rotate(-Math.min(1.15, fighter.stateTime / 16));

  leg(-16, pose, palette, false);
  leg(12, pose, palette, true);
  ctx.translate(0, -92);
  ctx.rotate(pose.lean);

  ctx.fillStyle = palette.shorts;
  roundRect(-28, -8, 56, 42, 8);
  ctx.fill();
  ctx.fillStyle = palette.trim;
  ctx.fillRect(-28, 8, 56, 5);

  ctx.fillStyle = palette.skin;
  roundRect(-24, -78, 48, 74, 12);
  ctx.fill();
  ctx.fillStyle = palette.skinShade;
  ctx.fillRect(-8, -78, 10, 74);

  arm(palette, -1, pose.rear, pose.guard, pose.rearWind);
  head(palette, pose, fighter.state);
  arm(palette, 1, pose.lead, pose.guard, pose.leadWind);
  if ((fighter.state === "cross" && fighter.stateTime < 10) || (fighter.state === "jab" && fighter.stateTime < 4)) {
    telegraph(fighter.state === "cross");
  }
  ctx.restore();
}

function leg(x, pose, palette, front) {
  ctx.save();
  ctx.translate(x, -8);
  ctx.rotate(front ? pose.lean * 0.4 : -pose.lean * 0.2);
  ctx.fillStyle = palette.skinShade;
  roundRect(-7, -78, 14, 62, 6);
  ctx.fill();
  ctx.fillStyle = palette.boot;
  roundRect(-9, -22, 22, 16, 4);
  ctx.fill();
  ctx.restore();
}

function head(palette, pose, state) {
  ctx.save();
  ctx.translate(pose.headX, -96 + pose.headY);
  ctx.fillStyle = palette.skin;
  ctx.beginPath();
  ctx.arc(4, 0, 26, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = palette.hair;
  ctx.beginPath();
  ctx.arc(2, -6, 24, Math.PI, 0);
  ctx.fill();
  ctx.fillStyle = palette.skinShade;
  ctx.beginPath();
  ctx.arc(-16, 2, 7, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "#2a1c16";
  ctx.lineWidth = 3;
  ctx.beginPath();
  if (state === "ko") {
    ctx.moveTo(8, -4);
    ctx.lineTo(16, 4);
    ctx.moveTo(16, -4);
    ctx.lineTo(8, 4);
  } else {
    ctx.moveTo(10, -2);
    ctx.lineTo(20, state === "hit" ? 2 : -4);
  }
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(6, 12);
  ctx.lineTo(16, state === "hit" ? 16 : 13);
  ctx.stroke();
  ctx.restore();
}

function arm(palette, side, extend, guard, wind) {
  const amount = Math.max(0, extend - wind * 0.35);
  const shoulderX = side * 18;
  const shoulderY = -62;
  const handX = shoulderX + (side === 1 ? 18 : 4) + amount * 78;
  const handY = shoulderY - guard * 42 + amount * 10 + (side < 0 ? 8 : 0);
  const elbowX = (shoulderX + handX) / 2 - (1 - amount) * 16 * side;
  const elbowY = shoulderY + 28 - guard * 16;
  ctx.strokeStyle = palette.skinShade;
  ctx.lineWidth = 12;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(shoulderX, shoulderY);
  ctx.lineTo(elbowX, elbowY);
  ctx.lineTo(handX, handY);
  ctx.stroke();
  ctx.fillStyle = palette.gloveDark;
  ctx.beginPath();
  ctx.arc(handX, handY, 15, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = palette.glove;
  ctx.beginPath();
  ctx.arc(handX - 2, handY - 2, 13, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "rgba(255,255,255,0.35)";
  ctx.beginPath();
  ctx.arc(handX - 6, handY - 6, 4, 0, Math.PI * 2);
  ctx.fill();
}

function telegraph(heavy) {
  ctx.save();
  ctx.translate(6, -156);
  ctx.fillStyle = heavy ? "#ffb020" : "#fff6ea";
  ctx.strokeStyle = "#140c09";
  ctx.lineWidth = heavy ? 3 : 2;
  ctx.beginPath();
  ctx.moveTo(0, heavy ? -11 : -7);
  ctx.lineTo(heavy ? 9 : 6, 0);
  ctx.lineTo(0, heavy ? 11 : 7);
  ctx.lineTo(heavy ? -9 : -6, 0);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

function getPose(fighter, now) {
  const t = fighter.stateTime || 0;
  const pose = {
    lean: 0.05,
    lead: 0.12,
    rear: 0.08,
    guard: 0.35,
    headX: 0,
    headY: Math.sin(now / 260 + fighter.slot) * 1.5,
    leadWind: 0,
    rearWind: 0,
  };
  if (fighter.state === "walk") {
    pose.lean = 0.14;
    pose.headY = Math.abs(Math.sin(now / 90)) * -4;
    pose.lead = 0.2;
  } else if (fighter.state === "block") {
    pose.lean = -0.2;
    pose.guard = 1;
    pose.lead = 0.25;
    pose.rear = 0.25;
    pose.headY = 4;
  } else if (fighter.state === "dodge") {
    const slip = Math.sin(Math.min(1, t / 6) * Math.PI);
    pose.lean = -0.4 * slip;
    pose.headX = -20 * slip;
    pose.guard = 0.45;
  } else if (fighter.state === "jab") {
    if (t < 4) {
      pose.leadWind = (4 - t) / 4;
      pose.lean = -0.12;
    } else if (t < 7) {
      pose.lead = 1;
      pose.lean = 0.3;
      pose.headX = 8;
    } else {
      const recover = Math.min(1, (t - 7) / 8);
      pose.lead = 1 - recover;
      pose.lean = 0.3 * (1 - recover);
    }
  } else if (fighter.state === "cross") {
    if (t < 10) {
      pose.rearWind = 1;
      pose.lean = -0.38 * (1 - t / 10);
      pose.headX = -8;
    } else if (t < 14) {
      pose.rear = 1;
      pose.lean = 0.48;
      pose.headX = 12;
      pose.lead = 0.35;
    } else {
      const recover = Math.min(1, (t - 14) / 12);
      pose.rear = 1 - recover;
      pose.lean = 0.48 * (1 - recover);
    }
  } else if (fighter.state === "hit") {
    const mag = Math.max(0.25, Math.min(1, t / 8));
    pose.headX = -18 * mag;
    pose.lean = -0.34 * mag;
    pose.guard = 0.15;
  } else if (fighter.state === "ko") {
    pose.lean = 0.2;
    pose.guard = 0;
    pose.lead = 0.3;
  }
  return pose;
}

function drawNotes() {
  for (const item of notes) {
    ctx.save();
    ctx.globalAlpha = Math.max(0, item.life);
    ctx.translate(viewX(item.x), item.y);
    const pop = item.life > 0.86 ? 1 + (item.life - 0.86) * 1.4 : 1;
    ctx.scale(pop, pop);
    paintLabel(item.text, 0, 0, item.color, 40);
    ctx.restore();
  }
  for (const spark of sparks) {
    ctx.save();
    ctx.globalAlpha = Math.max(0, spark.life);
    ctx.fillStyle = spark.color;
    ctx.beginPath();
    ctx.arc(spark.x, spark.y, 2.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

function paintLabel(text, x, y, fill, size) {
  ctx.font = `400 ${size}px Anton, Impact, sans-serif`;
  ctx.textAlign = "center";
  ctx.lineJoin = "round";
  ctx.lineWidth = Math.max(4, size * 0.1);
  ctx.strokeStyle = "rgba(8, 4, 3, 0.92)";
  ctx.strokeText(text, x, y);
  ctx.fillStyle = fill;
  ctx.fillText(text, x, y);
}

function drawBanner() {
  if (!latest) return;
  let text = "";
  if (latest.phase === "countdown") {
    text = latest.phaseTime > 60 ? "3" : latest.phaseTime > 30 ? "2" : "1";
  } else if (fightBanner > 0) text = "FIGHT";
  if (!text) return;
  paintLabel(text, 640, 292, "#f4ead7", text === "FIGHT" ? 92 : 108);
  if (quote && latest.phase === "countdown") {
    ctx.font = "700 16px Outfit, sans-serif";
    ctx.textAlign = "center";
    ctx.lineWidth = 4;
    ctx.strokeStyle = "rgba(8, 4, 3, 0.9)";
    ctx.strokeText(quote, 640, 336);
    ctx.fillStyle = "#e4c27a";
    ctx.fillText(quote, 640, 336);
  }
}

function drawHelp() {
  const text = "J JAB     K CROSS     W SLIP     SPACE BLOCK";
  ctx.font = "700 15px Outfit, sans-serif";
  ctx.textAlign = "center";
  const width = ctx.measureText(text).width + 28;
  ctx.fillStyle = "rgba(7, 5, 4, 0.78)";
  ctx.fillRect(640 - width / 2, 652, width, 28);
  ctx.fillStyle = "#f4ead7";
  ctx.fillText(text, 640, 671);
}

function stepJuice() {
  for (const item of notes) {
    item.y -= 0.7;
    item.life -= 0.012;
  }
  for (let i = notes.length - 1; i >= 0; i -= 1) if (notes[i].life <= 0) notes.splice(i, 1);
  for (const spark of sparks) {
    spark.x += spark.vx;
    spark.y += spark.vy;
    spark.vy += 0.25;
    spark.life -= 0.03;
  }
  for (let i = sparks.length - 1; i >= 0; i -= 1) if (sparks[i].life <= 0) sparks.splice(i, 1);
  if (fightBanner > 0) fightBanner -= 1;
}

function onKeyDown(event) {
  if (event.target === nameInput) return;
  if (["Space", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(event.code)) event.preventDefault();
  if (event.repeat) return;
  const hold = holdKey(event.code);
  if (hold) {
    keys[hold] = true;
    sendInput();
    return;
  }
  const tap = tapKey(event.code);
  if (tap) {
    edges[tap] = true;
    if (canPredict(tap)) pred = { state: tap, at: performance.now() };
    sendInput();
    return;
  }
  if (event.code === "Escape" && playing) leaveBout();
  if (event.code === "KeyM") {
    audio.toggle();
    syncMute();
  }
}

function onKeyUp(event) {
  const hold = holdKey(event.code);
  if (hold) keys[hold] = false;
}

function holdKey(code) {
  if (code === "KeyA" || code === "ArrowLeft") return "left";
  if (code === "KeyD" || code === "ArrowRight") return "right";
  if (code === "KeyL" || code === "Space" || code === "ArrowDown") return "block";
  return "";
}

function tapKey(code) {
  if (code === "KeyJ" || code === "KeyZ") return "jab";
  if (code === "KeyK" || code === "KeyX") return "cross";
  if (code === "KeyW" || code === "ArrowUp" || code === "ShiftLeft" || code === "ShiftRight") return "dodge";
  return "";
}

function canPredict(action) {
  const me = fighterBySlot(mySlot);
  if (!me) return false;
  return me.state === "idle" || me.state === "walk" || me.state === "block";
}

function clearKeys() {
  keys.left = keys.right = keys.block = false;
  releasePad();
}

function releasePad() {
  padLeft = padRight = padBlock = false;
  const stick = document.getElementById("stick");
  const nub = document.getElementById("nub");
  stick.classList.remove("dragging");
  nub.style.transform = "translate(0px, 0px)";
  for (const button of document.querySelectorAll(".pad-actions button")) {
    button.classList.remove("down");
    if (button.dataset.act === "block") button.setAttribute("aria-pressed", "false");
  }
}

function sendInput() {
  if (!room || room.readyState !== WebSocket.OPEN || !playing) return;
  const pad = readPad();
  let input = {
    left: keys.left || padLeft || pad.left,
    right: keys.right || padRight || pad.right,
    block: keys.block || padBlock || pad.block,
    jab: edges.jab || pad.jab,
    cross: edges.cross || pad.cross,
    dodge: edges.dodge || pad.dodge,
  };
  edges = { jab: false, cross: false, dodge: false };
  if (mySlot === 1) input = { ...input, left: input.right, right: input.left };
  room.send(JSON.stringify({ type: "input", ...input }));
}

function sendPing() {
  if (!room || room.readyState !== WebSocket.OPEN) return;
  room.send(JSON.stringify({ type: "ping", t: Date.now() }));
}

function readPad() {
  const pads = navigator.getGamepads?.() || [];
  const pad = pads[0];
  if (!pad) return { left: false, right: false, block: false, jab: false, cross: false, dodge: false };
  const buttons = pad.buttons.map((button) => button.pressed);
  const jab = consumePad(0, buttons[0]);
  const dodge = consumePad(1, buttons[1]);
  const block = buttons[2] || buttons[4] || buttons[6];
  const cross = consumePad(3, buttons[3]);
  return {
    left: pad.axes[0] < -0.35 || buttons[14],
    right: pad.axes[0] > 0.35 || buttons[15],
    block,
    jab,
    cross,
    dodge,
  };
}

const padWas = {};
function consumePad(index, pressed) {
  const fired = pressed && !padWas[index];
  padWas[index] = pressed;
  return fired;
}

function rumble(strength) {
  const pad = navigator.getGamepads?.()[0];
  pad?.vibrationActuator?.playEffect?.("dual-rumble", {
    duration: 70,
    strongMagnitude: strength,
    weakMagnitude: strength * 0.6,
  }).catch(() => {});
}

function stickDown(event) {
  event.currentTarget.setPointerCapture(event.pointerId);
  event.currentTarget.classList.add("dragging");
  stickMove(event);
}
function stickMove(event) {
  if (!event.currentTarget.hasPointerCapture?.(event.pointerId) && event.buttons === 0) return;
  const rect = event.currentTarget.getBoundingClientRect();
  const dx = event.clientX - (rect.left + rect.width / 2);
  const dy = event.clientY - (rect.top + rect.height / 2);
  const max = rect.width * 0.32;
  const nub = document.getElementById("nub");
  nub.style.transform = `translate(${clamp(dx, -max, max)}px, ${clamp(dy, -max, max)}px)`;
  padLeft = dx < -16;
  padRight = dx > 16;
}
function stickUp() {
  padLeft = false;
  padRight = false;
  const stick = document.getElementById("stick");
  stick.classList.remove("dragging");
  document.getElementById("nub").style.transform = "translate(0px, 0px)";
}

function fighterBySlot(slot) {
  return latest?.fighters?.find((fighter) => fighter.slot === slot) || null;
}

function viewX(x) {
  return mySlot === 1 ? CENTER * 2 - x : x;
}

function currentName() {
  const value = nameInput.value.replace(/[^a-zA-Z0-9 '\-]/g, "").trim().replace(/\s+/g, " ").slice(0, 14);
  return value || "ROOKIE";
}

function rememberName() {
  localStorage.setItem("ko-name", currentName() === "ROOKIE" ? "" : currentName());
}

function setBusy(busy) {
  findBtn.disabled = busy;
  sparBtn.disabled = busy;
  nameInput.disabled = busy;
  cancelBtn.hidden = !busy || playing;
}

function paintRecord() {
  const wins = Number(localStorage.getItem("ko-wins") || 0);
  const losses = Number(localStorage.getItem("ko-losses") || 0);
  const streak = Number(localStorage.getItem("ko-streak") || 0);
  const best = Number(localStorage.getItem("ko-best") || 0);
  const kos = Number(localStorage.getItem("ko-kos") || 0);
  const parts = [`${wins}W`, `${losses}L`];
  if (streak >= 2) parts.push(`STREAK ${streak}`);
  else if (best >= 2) parts.push(`BEST ${best}`);
  if (kos > 0) parts.push(`${kos} KO${kos === 1 ? "" : "S"}`);
  recordEl.textContent = wins + losses + kos > 0 ? parts.join("  ·  ") : "FIRST BELL";
}

function saveRecord(outcome, knockedOut) {
  const wins = Number(localStorage.getItem("ko-wins") || 0);
  const losses = Number(localStorage.getItem("ko-losses") || 0);
  let streak = Number(localStorage.getItem("ko-streak") || 0);
  let best = Number(localStorage.getItem("ko-best") || 0);
  if (outcome === "win") {
    localStorage.setItem("ko-wins", String(wins + 1));
    streak += 1;
    if (streak > best) best = streak;
  } else if (outcome === "loss") {
    localStorage.setItem("ko-losses", String(losses + 1));
    streak = 0;
  }
  localStorage.setItem("ko-streak", String(streak));
  localStorage.setItem("ko-best", String(best));
  if (knockedOut) localStorage.setItem("ko-kos", String(Number(localStorage.getItem("ko-kos") || 0) + 1));
  if (boutCombo > Number(localStorage.getItem("ko-combo") || 0)) {
    localStorage.setItem("ko-combo", String(boutCombo));
  }
  paintRecord();
}

function syncMute() {
  const button = document.getElementById("mute");
  button.textContent = audio.muted ? "Sound off" : "Sound";
  button.setAttribute("aria-pressed", audio.muted ? "true" : "false");
}

function wsOrigin() {
  return `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}`;
}

function clamp(n, a, b) {
  return Math.max(a, Math.min(b, n));
}

function buzz(pattern) {
  if (reduceMotion) return;
  try { navigator.vibrate?.(pattern); } catch { /* some browsers reject */ }
}

function fit() {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const width = window.innerWidth;
  const height = window.innerHeight;
  if (canvas.width !== Math.floor(width * dpr) || canvas.height !== Math.floor(height * dpr)) {
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
  }
  const scale = Math.min(width / WORLD_W, height / WORLD_H);
  view = {
    w: width,
    h: height,
    scale,
    ox: (width - WORLD_W * scale) / 2,
    oy: (height - WORLD_H * scale) / 2,
  };
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

function roundRect(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function makeFloor() {
  const tex = document.createElement("canvas");
  tex.width = 512;
  tex.height = 256;
  const g = tex.getContext("2d");
  g.fillStyle = "#d7b07a";
  g.fillRect(0, 0, 512, 256);
  for (let i = 0; i < 1600; i += 1) {
    g.fillStyle = `rgba(80, 48, 22, ${Math.random() * 0.18})`;
    g.fillRect(Math.random() * 512, Math.random() * 256, 3, 1);
  }
  return tex;
}

function makeCrowd() {
  const shirts = ["#6e2430", "#1d3268", "#8a6230", "#3d342c", "#7a1f1c", "#c4a574", "#243044"];
  const skins = ["#e0ac78", "#c68658", "#8d5a3c", "#f0c9a0", "#6b422c", "#a56c45"];
  const people = [];
  for (let row = 0; row < 5; row += 1) {
    for (let i = 0; i < 22; i += 1) {
      people.push({
        x: 80 + i * 54 + (row % 2) * 22,
        y: 150 + row * 32,
        r: 9 + (i + row) % 4,
        shirt: shirts[(i * 3 + row) % shirts.length],
        skin: skins[(i + row * 2) % skins.length],
        arm: (i + row) % 3 === 0,
      });
    }
  }
  return people;
}

function makeGrain() {
  const tex = document.createElement("canvas");
  tex.width = 128;
  tex.height = 128;
  const g = tex.getContext("2d");
  const image = g.createImageData(128, 128);
  for (let i = 0; i < image.data.length; i += 4) {
    const n = 180 + Math.random() * 75;
    image.data[i] = n;
    image.data[i + 1] = n;
    image.data[i + 2] = n;
    image.data[i + 3] = Math.random() * 90;
  }
  g.putImageData(image, 0, 0);
  return tex;
}

const grainPattern = ctx.createPattern(grain, "repeat");

function createAudio() {
  let context = null;
  let muted = localStorage.getItem("ko-mute") === "1";
  let unlocked = false;
  let crowdGain = null;

  function ac() {
    if (!context) context = new AudioContext();
    if (context.state === "suspended") context.resume();
    return context;
  }

  function tone(freq, dur, type, peak, slide) {
    if (muted) return;
    const audioCtx = ac();
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, audioCtx.currentTime);
    if (slide) osc.frequency.exponentialRampToValueAtTime(Math.max(1, slide), audioCtx.currentTime + dur);
    gain.gain.setValueAtTime(peak, audioCtx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + dur);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start();
    osc.stop(audioCtx.currentTime + dur + 0.02);
  }

  function noise(dur, peak, freq) {
    if (muted) return;
    const audioCtx = ac();
    const length = Math.max(1, Math.floor(audioCtx.sampleRate * dur));
    const buffer = audioCtx.createBuffer(1, length, audioCtx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i += 1) data[i] = (Math.random() * 2 - 1) * (1 - i / length);
    const source = audioCtx.createBufferSource();
    source.buffer = buffer;
    const filter = audioCtx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = freq;
    const gain = audioCtx.createGain();
    gain.gain.value = peak;
    source.connect(filter);
    filter.connect(gain);
    gain.connect(audioCtx.destination);
    source.start();
  }

  return {
    get muted() { return muted; },
    unlock() {
      unlocked = true;
      if (!muted) ac();
    },
    toggle() {
      muted = !muted;
      localStorage.setItem("ko-mute", muted ? "1" : "0");
      if (muted && crowdGain) crowdGain.gain.value = 0;
      return muted;
    },
    bell() {
      tone(740, 0.35, "sine", 0.08, 520);
      setTimeout(() => tone(560, 0.45, "sine", 0.06, 380), 160);
    },
    beep() { tone(680, 0.09, "square", 0.03, 680); },
    jab() { noise(0.07, 0.16, 980); tone(160, 0.08, "sine", 0.06, 60); },
    cross() { noise(0.12, 0.26, 480); tone(110, 0.14, "sine", 0.1, 40); },
    whiff() { noise(0.04, 0.04, 2200); },
    perfect() { tone(880, 0.1, "triangle", 0.07, 1400); },
    break() { noise(0.18, 0.18, 280); },
    ko() { noise(0.35, 0.3, 180); tone(80, 0.45, "sine", 0.16, 32); },
    crowd(level) {
      if (!unlocked || muted) return;
      const audioCtx = ac();
      if (!crowdGain) {
        const length = audioCtx.sampleRate * 2;
        const buffer = audioCtx.createBuffer(1, length, audioCtx.sampleRate);
        const data = buffer.getChannelData(0);
        for (let i = 0; i < length; i += 1) data[i] = Math.random() * 2 - 1;
        const source = audioCtx.createBufferSource();
        source.buffer = buffer;
        source.loop = true;
        const filter = audioCtx.createBiquadFilter();
        filter.type = "bandpass";
        filter.frequency.value = 700;
        filter.Q.value = 0.35;
        crowdGain = audioCtx.createGain();
        crowdGain.gain.value = 0;
        source.connect(filter);
        filter.connect(crowdGain);
        crowdGain.connect(audioCtx.destination);
        source.start();
      }
      crowdGain.gain.linearRampToValueAtTime(level, audioCtx.currentTime + 0.25);
    },
  };
}
