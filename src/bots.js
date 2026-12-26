import { MOVES } from "./sim.js";

export const BOTS = [
  {
    key: "jabby",
    name: "JABBY JOE",
    quote: "Flicks the lead all night.",
    jab: 0.95,
    cross: 0.28,
    block: 0.62,
    slip: 0.22,
  },
  {
    key: "heavy",
    name: "HEAVY HANDS",
    quote: "Sits down on the cross.",
    jab: 0.35,
    cross: 0.9,
    block: 0.48,
    slip: 0.18,
  },
  {
    key: "slip",
    name: "SLIPPERY SAL",
    quote: "You can't hit an empty corner.",
    jab: 0.5,
    cross: 0.42,
    block: 0.4,
    slip: 0.9,
  },
  {
    key: "kim",
    name: "COUNTER KIM",
    quote: "Waits. Then ruins your afternoon.",
    jab: 0.4,
    cross: 0.62,
    block: 0.92,
    slip: 0.55,
  },
  {
    key: "rope",
    name: "ROPE-A-DOPE",
    quote: "Walks you into the ropes.",
    jab: 0.72,
    cross: 0.66,
    block: 0.58,
    slip: 0.3,
  },
];

export function pickBot(rand = Math.random) {
  const index = Math.floor(rand() * BOTS.length) % BOTS.length;
  return BOTS[index];
}

export function botRand(bot) {
  let x = bot.seed >>> 0;
  x = (x + 0x6d2b79f5) | 0;
  let t = Math.imul(x ^ (x >>> 15), 1 | x);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  bot.seed = x >>> 0;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

export function botInput(match, bot) {
  const input = {
    left: false,
    right: false,
    block: false,
    jab: false,
    cross: false,
    dodge: false,
  };
  if (!bot || match.phase !== "fight") return input;

  const self = match.fighters[bot.slot];
  const opp = match.fighters[1 - bot.slot];
  if (!self || self.ko || opp.ko) return input;

  const profile = BOTS.find((entry) => entry.key === bot.profileKey) || BOTS[0];
  const rnd = () => botRand(bot);
  const dist = Math.abs(self.x - opp.x);
  const committed =
    self.state === "jab" ||
    self.state === "cross" ||
    self.state === "dodge" ||
    self.state === "hit" ||
    self.state === "ko";
  const oppMove = opp.state === "jab" || opp.state === "cross" ? MOVES[opp.state] : null;
  const winding = Boolean(oppMove && opp.stateTime < oppMove.startup && dist < oppMove.range + 36);

  if (winding) {
    if (bot.seen == null) bot.seen = match.tick;
    if (!committed && match.tick - bot.seen >= 4) {
      if (opp.state === "cross" && rnd() < profile.slip) input.dodge = true;
      else if (rnd() < profile.block) input.block = true;
    }
  } else {
    bot.seen = null;
  }

  if (!committed && !input.dodge && self.state !== "block") {
    const toward = self.slot === 0 ? "right" : "left";
    const away = self.slot === 0 ? "left" : "right";
    const ideal = profile.jab > profile.cross ? 90 : 114;
    if (dist > ideal + 14) input[toward] = true;
    else if (dist < ideal - 16 && rnd() < 0.7) input[away] = true;
  } else if (self.state === "block" && (winding || rnd() > 0.18)) {
    input.block = true;
  }

  if (bot.cooldown > 0) bot.cooldown -= 1;

  const oppOpen =
    opp.state === "hit" || (oppMove && opp.stateTime >= oppMove.startup + oppMove.active);

  if (!committed && self.state !== "block" && bot.cooldown <= 0 && !input.dodge) {
    if (oppOpen && dist <= MOVES.cross.range && rnd() < 0.62) {
      input.cross = true;
      bot.cooldown = 16;
    } else if (dist <= MOVES.jab.range && rnd() < profile.jab * 0.16) {
      input.jab = true;
      bot.cooldown = 8;
    } else if (dist <= MOVES.cross.range - 8 && rnd() < profile.cross * 0.09) {
      input.cross = true;
      bot.cooldown = 14;
    }
  }

  if (input.dodge || input.jab || input.cross) input.block = false;
  return input;
}
