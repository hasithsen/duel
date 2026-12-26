/**
 * Authoritative boxing sim. One tick is 1/30 second.
 * Clients send buttons. Only this module decides who got hit.
 *
 * A jab is a quick lead. A cross is a long rear hand with a readable windup.
 * Block chips. A guard that just came up can perfect-block and stun the puncher.
 * Slip has a short startup, then a window where punches miss.
 * Hitstun punishes, then gives the fighter their turn back.
 */

export const TICK_RATE = 30;
export const RING_LEFT = 160;
export const RING_RIGHT = 1120;
export const MIN_DIST = 74;
export const MAX_HP = 100;
export const MAX_STAMINA = 100;
export const ROUND_SECONDS = 45;
export const COUNTDOWN_TICKS = 90;
export const KO_LINGER_TICKS = 75;
export const DECISION_LINGER_TICKS = 70;
export const SPEED = 5.6;
export const BLOCK_SPEED = 1.8;
export const STAMINA_REGEN = 0.7;
export const BLOCK_DRAIN = 0.5;
export const PERFECT_WINDOW = 4;
export const SWING_AT = 10;

export const MOVES = {
  jab: {
    startup: 4,
    active: 2,
    recovery: 8,
    range: 98,
    damage: 7,
    stun: 10,
    stamina: 12,
    push: 34,
  },
  cross: {
    startup: 10,
    active: 3,
    recovery: 13,
    range: 132,
    damage: 16,
    stun: 16,
    stamina: 26,
    push: 56,
  },
};

export const DODGE = {
  startup: 2,
  active: 8,
  recovery: 9,
  stamina: 16,
  hop: 46,
};

const HITSTOP = { hit: 3, counter: 6, perfect: 4, ko: 16 };
const COUNTER_BONUS_STUN = 8;
const GUARD_BREAK_STUN = 14;
const COMBO_WINDOW = 50;

export function blankInput() {
  return {
    left: false,
    right: false,
    block: false,
    jab: false,
    cross: false,
    dodge: false,
  };
}

export function createMatch({ names, bot = null }) {
  return {
    tick: 0,
    phase: "countdown",
    phaseTime: COUNTDOWN_TICKS,
    timeLeft: ROUND_SECONDS,
    secondAcc: 0,
    hitstop: 0,
    swing: false,
    winner: null,
    reason: null,
    events: [],
    fighters: [
      createFighter(0, names?.[0] || "RED", 400),
      createFighter(1, names?.[1] || "BLUE", 880),
    ],
    stats: [
      { thrown: 0, landed: 0 },
      { thrown: 0, landed: 0 },
    ],
    bot: bot
      ? {
          slot: bot.slot,
          profileKey: bot.profileKey,
          seed: bot.seed >>> 0,
          seen: null,
          cooldown: 0,
        }
      : null,
  };
}

function createFighter(slot, name, x) {
  return {
    slot,
    name: String(name).slice(0, 14),
    x,
    facing: slot === 0 ? 1 : -1,
    hp: MAX_HP,
    stamina: MAX_STAMINA,
    state: "idle",
    stateTime: 0,
    connected: false,
    combo: 0,
    comboTimer: 0,
    blockAge: 0,
    ko: false,
  };
}

export function step(match, rawInputs) {
  match.events = [];
  const inputs = [0, 1].map((i) => normalize(rawInputs?.[i]));

  if (match.phase === "end") return { consumedInputs: true };

  if (match.hitstop > 0) {
    match.hitstop -= 1;
    return { consumedInputs: false };
  }

  match.tick += 1;

  if (match.phase === "countdown") {
    match.phaseTime -= 1;
    if (match.phaseTime === 60 || match.phaseTime === 30) {
      match.events.push({ type: "count", n: match.phaseTime / 30 });
    }
    if (match.phaseTime <= 0) {
      match.phase = "fight";
      match.events.push({ type: "bell" });
    }
    return { consumedInputs: true };
  }

  if (match.phase === "ko" || match.phase === "decision") {
    for (const fighter of match.fighters) {
      if (fighter.state === "ko") fighter.stateTime += 1;
    }
    match.phaseTime -= 1;
    if (match.phaseTime <= 0) {
      match.phase = "end";
      match.events.push({
        type: "end",
        winner: match.winner,
        reason: match.reason,
      });
    }
    return { consumedInputs: true };
  }

  for (const fighter of match.fighters) {
    if (fighter.comboTimer > 0) {
      fighter.comboTimer -= 1;
      if (fighter.comboTimer <= 0) fighter.combo = 0;
    }
    advance(match, fighter);
  }

  resolveHits(match);

  for (const fighter of match.fighters) finishIfDone(fighter);

  if (match.phase === "fight") {
    for (let i = 0; i < 2; i += 1) act(match, match.fighters[i], inputs[i]);
    separate(match.fighters[0], match.fighters[1]);
    tickClock(match);
    checkKo(match);
  }

  return { consumedInputs: true };
}

export function forfeit(match, slot) {
  if (!match || match.phase === "end" || match.phase === "ko" || match.phase === "decision") {
    return;
  }
  match.winner = slot === 0 ? 1 : 0;
  match.reason = "quit";
  match.phase = "decision";
  match.phaseTime = 50;
  match.hitstop = 0;
  match.events = [{ type: "quit", slot, winner: match.winner }];
}

function normalize(input) {
  return {
    left: !!input?.left,
    right: !!input?.right,
    block: !!input?.block,
    jab: !!input?.jab,
    cross: !!input?.cross,
    dodge: !!input?.dodge,
  };
}

function advance(match, fighter) {
  if (fighter.state === "hit") {
    fighter.stateTime -= 1;
    return;
  }

  if (
    fighter.state === "jab" ||
    fighter.state === "cross" ||
    fighter.state === "dodge" ||
    fighter.state === "ko"
  ) {
    fighter.stateTime += 1;
  }

  if (fighter.state === "dodge") {
    const slip = DODGE.startup + DODGE.active;
    if (fighter.stateTime <= slip) {
      fighter.x = clampX(fighter.x - fighter.facing * (DODGE.hop / slip));
    }
  }

  if (fighter.state === "block") {
    fighter.stateTime += 1;
    fighter.blockAge += 1;
    fighter.stamina = Math.max(0, fighter.stamina - BLOCK_DRAIN);
    if (fighter.stamina <= 0) {
      fighter.stamina = 0;
      fighter.state = "hit";
      fighter.stateTime = GUARD_BREAK_STUN;
      fighter.connected = true;
      match.events.push({ type: "break", slot: fighter.slot, x: fighter.x });
    }
  }
}

function finishIfDone(fighter) {
  if (
    (fighter.state === "jab" || fighter.state === "cross") &&
    fighter.stateTime >= moveLength(fighter.state)
  ) {
    goIdle(fighter);
  } else if (
    fighter.state === "dodge" &&
    fighter.stateTime >= DODGE.startup + DODGE.active + DODGE.recovery
  ) {
    goIdle(fighter);
  } else if (fighter.state === "hit" && fighter.stateTime <= 0) {
    goIdle(fighter);
  }
}

function goIdle(fighter) {
  fighter.state = "idle";
  fighter.stateTime = 0;
  fighter.connected = false;
}

function moveLength(kind) {
  const move = MOVES[kind];
  return move.startup + move.active + move.recovery;
}

function act(match, fighter, input) {
  if (fighter.ko || fighter.state === "ko" || fighter.state === "hit") return;
  if (fighter.state === "jab" || fighter.state === "cross" || fighter.state === "dodge") return;

  if (fighter.state === "block") {
    if (!input.block) {
      goIdle(fighter);
    } else {
      tryMove(match, fighter, input, BLOCK_SPEED);
      return;
    }
  }

  if (fighter.state === "idle" || fighter.state === "walk") {
    fighter.stamina = Math.min(MAX_STAMINA, fighter.stamina + STAMINA_REGEN);
  }

  if (input.dodge && fighter.stamina >= DODGE.stamina) {
    fighter.state = "dodge";
    fighter.stateTime = 0;
    fighter.stamina -= DODGE.stamina;
    return;
  }
  if (input.jab && fighter.stamina >= MOVES.jab.stamina) {
    startMove(fighter, "jab");
    return;
  }
  if (input.cross && fighter.stamina >= MOVES.cross.stamina) {
    startMove(fighter, "cross");
    return;
  }
  if (input.block && fighter.stamina > 6) {
    fighter.state = "block";
    fighter.stateTime = 0;
    fighter.blockAge = 0;
    tryMove(match, fighter, input, BLOCK_SPEED);
    return;
  }

  if (input.left || input.right) {
    fighter.state = "walk";
    fighter.stateTime = (fighter.stateTime + 1) % 10000;
    tryMove(match, fighter, input, SPEED);
  } else {
    fighter.state = "idle";
    fighter.stateTime = (fighter.stateTime + 1) % 10000;
  }
}

function startMove(fighter, kind) {
  fighter.state = kind;
  fighter.stateTime = 0;
  fighter.connected = false;
  fighter.stamina -= MOVES[kind].stamina;
}

function tryMove(match, fighter, input, speed) {
  let dx = 0;
  if (input.left) dx -= speed;
  if (input.right) dx += speed;
  if (!dx) return;
  const other = match.fighters[1 - fighter.slot];
  let next = fighter.x + dx;
  if (fighter.slot === 0) next = Math.min(next, other.x - MIN_DIST);
  else next = Math.max(next, other.x + MIN_DIST);
  fighter.x = clampX(next);
}

function clampX(x) {
  return Math.max(RING_LEFT, Math.min(RING_RIGHT, x));
}

function separate(a, b) {
  if (b.x - a.x < MIN_DIST) {
    const mid = (a.x + b.x) / 2;
    a.x = mid - MIN_DIST / 2;
    b.x = mid + MIN_DIST / 2;
  }
  a.x = clampX(a.x);
  b.x = clampX(b.x);
  if (b.x - a.x < MIN_DIST) {
    if (a.x <= RING_LEFT + 0.1) b.x = clampX(a.x + MIN_DIST);
    else a.x = clampX(b.x - MIN_DIST);
  }
}

function resolveHits(match) {
  const pending = [];
  const dist = match.fighters[1].x - match.fighters[0].x;
  for (const fighter of match.fighters) {
    if (fighter.state !== "jab" && fighter.state !== "cross") continue;
    if (fighter.connected) continue;
    const move = MOVES[fighter.state];
    if (fighter.stateTime < move.startup || fighter.stateTime >= move.startup + move.active) continue;
    fighter.connected = true;
    match.stats[fighter.slot].thrown += 1;
    const opp = match.fighters[1 - fighter.slot];
    if (dist <= move.range && !invulnerable(opp) && !opp.ko) {
      const counter =
        (opp.state === "jab" || opp.state === "cross") &&
        opp.stateTime < MOVES[opp.state].startup;
      pending.push({ attacker: fighter, defender: opp, move, counter });
    } else {
      match.events.push({ type: "whiff", slot: fighter.slot, x: fighter.x });
    }
  }
  for (const hit of pending) applyHit(match, hit);
}

function invulnerable(fighter) {
  if (fighter.state !== "dodge") return false;
  return fighter.stateTime >= DODGE.startup && fighter.stateTime < DODGE.startup + DODGE.active;
}

function applyHit(match, { attacker, defender, move, counter }) {
  let damage = move.damage;
  let stun = move.stun;
  let push = move.push;
  let perfect = false;
  let blocked = false;

  if (defender.state === "block") {
    blocked = true;
    counter = false;
    if (defender.blockAge > 0 && defender.blockAge <= PERFECT_WINDOW) {
      perfect = true;
      damage = 0;
      stun = 0;
      push = 12;
      defender.stamina = Math.min(MAX_STAMINA, defender.stamina + 12);
      attacker.state = "hit";
      attacker.stateTime = 8;
      attacker.connected = true;
    } else {
      damage = Math.max(1, Math.round(move.damage * 0.2));
      stun = 0;
      push *= 0.5;
      defender.stamina = Math.max(0, defender.stamina - 5);
    }
  } else if (counter) {
    damage = Math.round(damage * 1.5);
    stun += COUNTER_BONUS_STUN;
    push *= 0.7;
  }

  if (match.swing && damage > 0) damage = Math.max(1, Math.round(damage * 1.25));

  if (!blocked && !perfect) {
    attacker.combo += 1;
    attacker.comboTimer = COMBO_WINDOW;
    if (attacker.combo >= 2) damage += Math.min(6, (attacker.combo - 1) * 2);
  } else {
    attacker.combo = 0;
    attacker.comboTimer = 0;
  }

  defender.hp = Math.max(0, defender.hp - damage);
  defender.combo = 0;
  defender.comboTimer = 0;

  if (!perfect && stun > 0 && defender.hp > 0) {
    defender.state = "hit";
    defender.stateTime = stun;
    defender.connected = true;
  }

  shove(match, defender, attacker, push);
  if (!perfect) match.stats[attacker.slot].landed += 1;

  match.events.push({
    type: perfect ? "perfect" : "hit",
    attacker: attacker.slot,
    defender: defender.slot,
    damage,
    counter: Boolean(counter && !blocked),
    blocked,
    perfect,
    rocked: defender.hp > 0 && defender.hp <= 28 && !blocked && !perfect,
    combo: attacker.combo,
    x: (attacker.x + defender.x) / 2,
  });

  let stop = HITSTOP.hit;
  if (perfect) stop = HITSTOP.perfect;
  else if (counter) stop = HITSTOP.counter;
  if (defender.hp <= 0) stop = HITSTOP.ko;
  match.hitstop = Math.max(match.hitstop, stop);
}

function shove(match, defender, attacker, amount) {
  const sign = defender.slot === 0 ? -1 : 1;
  defender.x += sign * amount;
  if (defender.x < RING_LEFT) {
    const over = RING_LEFT - defender.x;
    defender.x = RING_LEFT;
    attacker.x = clampX(attacker.x + over);
  } else if (defender.x > RING_RIGHT) {
    const over = defender.x - RING_RIGHT;
    defender.x = RING_RIGHT;
    attacker.x = clampX(attacker.x - over);
  }
  const left = match.fighters[0];
  const right = match.fighters[1];
  if (right.x - left.x < MIN_DIST) {
    if (defender.slot === 1) attacker.x = clampX(defender.x - MIN_DIST);
    else attacker.x = clampX(defender.x + MIN_DIST);
  }
  left.x = clampX(left.x);
  right.x = clampX(right.x);
}

function tickClock(match) {
  if (match.phase !== "fight") return;
  match.secondAcc += 1;
  if (match.secondAcc < TICK_RATE) return;
  match.secondAcc = 0;
  match.timeLeft -= 1;
  if (match.timeLeft === SWING_AT) {
    match.swing = true;
    match.events.push({ type: "swing" });
  }
  if (match.timeLeft <= 0) decide(match);
}

function checkKo(match) {
  if (match.phase !== "fight") return;
  const dead = match.fighters.filter((fighter) => fighter.hp <= 0);
  if (!dead.length) return;
  for (const fighter of dead) {
    fighter.ko = true;
    fighter.hp = 0;
    fighter.state = "ko";
    fighter.stateTime = 0;
  }
  if (dead.length === 2) {
    match.winner = "draw";
    match.reason = "double";
  } else {
    match.winner = dead[0].slot === 0 ? 1 : 0;
    match.reason = "ko";
  }
  match.phase = "ko";
  match.phaseTime = KO_LINGER_TICKS;
  match.events.push({
    type: "ko",
    winner: match.winner,
    x: (match.fighters[0].x + match.fighters[1].x) / 2,
  });
}

function decide(match) {
  if (match.phase !== "fight") return;
  const [a, b] = match.fighters;
  match.winner = a.hp === b.hp ? "draw" : a.hp > b.hp ? 0 : 1;
  match.reason = "decision";
  match.phase = "decision";
  match.phaseTime = DECISION_LINGER_TICKS;
  match.hitstop = Math.max(match.hitstop, 8);
  match.events.push({ type: "decision", winner: match.winner });
}
