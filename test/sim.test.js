import assert from "node:assert/strict";
import test from "node:test";
import { botInput } from "../src/bots.js";
import { cleanName } from "../src/names.js";
import {
  COUNTDOWN_TICKS,
  MIN_DIST,
  MOVES,
  blankInput,
  createMatch,
  forfeit,
  step,
} from "../src/sim.js";

function skipToFight(match) {
  let guard = 0;
  while (match.phase === "countdown" && guard < COUNTDOWN_TICKS + 5) {
    step(match, [blankInput(), blankInput()]);
    guard += 1;
  }
}

function place(match, dist) {
  match.fighters[0].x = 500;
  match.fighters[1].x = 500 + dist;
}

function saw(match, steps, inputs, pred) {
  const hits = [];
  for (let i = 0; i < steps; i += 1) {
    const input = typeof inputs === "function" ? inputs(match, i) : inputs;
    step(match, input);
    for (const event of match.events) {
      if (pred(event)) hits.push(event);
    }
  }
  return hits;
}

test("names keep letters and fall back when empty", () => {
  assert.equal(cleanName("  ace  "), "ace");
  assert.equal(cleanName("jo<script>"), "joscript");
  assert.equal(cleanName("   "), "ROOKIE");
  assert.equal(cleanName("ABCDEFGHIJKLMNOPQRSTUVWXYZ"), "ABCDEFGHIJKLMN");
});

test("fighters close the gap and stop at punching range", () => {
  const match = createMatch({ names: ["A", "B"] });
  skipToFight(match);
  for (let i = 0; i < 220; i += 1) {
    step(match, [{ ...blankInput(), right: true }, { ...blankInput(), left: true }]);
  }
  const dist = match.fighters[1].x - match.fighters[0].x;
  assert.ok(dist >= MIN_DIST - 0.01);
  assert.ok(dist < MIN_DIST + 8);
});

test("a jab in range takes a bite out of health", () => {
  const match = createMatch({ names: ["A", "B"] });
  skipToFight(match);
  place(match, 80);
  const hits = saw(match, 16, (m, i) => {
    const jab = i === 0;
    return [{ ...blankInput(), jab }, blankInput()];
  }, (event) => event.type === "hit");
  assert.equal(hits.length, 1);
  assert.equal(hits[0].damage, MOVES.jab.damage);
  assert.equal(match.fighters[1].hp, 100 - MOVES.jab.damage);
});

test("a jab from across the ring misses", () => {
  const match = createMatch({ names: ["A", "B"] });
  skipToFight(match);
  place(match, 240);
  saw(match, 16, (m, i) => [{ ...blankInput(), jab: i === 0 }, blankInput()], () => true);
  assert.equal(match.fighters[1].hp, 100);
  assert.equal(match.stats[0].thrown, 1);
  assert.equal(match.stats[0].landed, 0);
});

test("a settled guard turns a jab into chip damage", () => {
  const match = createMatch({ names: ["A", "B"] });
  skipToFight(match);
  place(match, 80);
  for (let i = 0; i < 10; i += 1) step(match, [blankInput(), { ...blankInput(), block: true }]);
  const hits = saw(match, 14, (m, i) => {
    return [
      { ...blankInput(), jab: i === 0 },
      { ...blankInput(), block: true },
    ];
  }, (event) => event.type === "hit");
  assert.equal(hits.length, 1);
  assert.equal(hits[0].blocked, true);
  assert.ok(match.fighters[1].hp >= 98);
  assert.ok(match.fighters[1].hp < 100);
  assert.equal(match.fighters[1].state, "block");
});

test("a fresh guard perfect-blocks and stuns the puncher", () => {
  const match = createMatch({ names: ["A", "B"] });
  skipToFight(match);
  place(match, 80);
  const perfects = [];
  step(match, [{ ...blankInput(), jab: true }, blankInput()]);
  step(match, [blankInput(), { ...blankInput(), block: true }]);
  for (let i = 0; i < 8; i += 1) {
    step(match, [blankInput(), { ...blankInput(), block: true }]);
    for (const event of match.events) {
      if (event.type === "perfect") perfects.push(event);
    }
  }
  assert.equal(perfects.length, 1);
  assert.equal(match.fighters[1].hp, 100);
  assert.equal(match.fighters[0].state, "hit");
});

test("a slip takes the jab off the target", () => {
  const match = createMatch({ names: ["A", "B"] });
  skipToFight(match);
  place(match, 78);
  step(match, [
    { ...blankInput(), jab: true },
    { ...blankInput(), dodge: true },
  ]);
  for (let i = 0; i < 12; i += 1) step(match, [blankInput(), blankInput()]);
  assert.equal(match.fighters[1].hp, 100);
});

test("an empty tank cannot throw the cross", () => {
  const match = createMatch({ names: ["A", "B"] });
  skipToFight(match);
  match.fighters[0].stamina = 10;
  step(match, [{ ...blankInput(), cross: true }, blankInput()]);
  assert.notEqual(match.fighters[0].state, "cross");
  match.fighters[0].stamina = MOVES.jab.stamina;
  step(match, [{ ...blankInput(), jab: true }, blankInput()]);
  assert.equal(match.fighters[0].state, "jab");
});

test("hitting a winding-up cross is a counter", () => {
  const match = createMatch({ names: ["A", "B"] });
  skipToFight(match);
  place(match, 80);
  const counters = [];
  step(match, [blankInput(), { ...blankInput(), cross: true }]);
  step(match, [blankInput(), blankInput()]);
  step(match, [{ ...blankInput(), jab: true }, blankInput()]);
  for (let i = 0; i < 12; i += 1) {
    step(match, [blankInput(), blankInput()]);
    for (const event of match.events) {
      if (event.counter) counters.push(event);
    }
  }
  assert.equal(counters.length, 1);
  assert.equal(match.fighters[1].hp, 100 - Math.round(MOVES.jab.damage * 1.5));
});

test("jab pressure still gives the defender a turn", () => {
  const match = createMatch({ names: ["A", "B"] });
  skipToFight(match);
  place(match, 80);
  let sawHit = false;
  let idleAfterHit = false;
  let hitRun = 0;
  let maxHitRun = 0;
  for (let i = 0; i < 100; i += 1) {
    const ready = match.fighters[0].state === "idle" || match.fighters[0].state === "walk";
    step(match, [{ ...blankInput(), jab: ready }, blankInput()]);
    const state = match.fighters[1].state;
    if (state === "hit") {
      sawHit = true;
      hitRun += 1;
      maxHitRun = Math.max(maxHitRun, hitRun);
    } else {
      if (sawHit && state === "idle") idleAfterHit = true;
      hitRun = 0;
    }
  }
  assert.ok(sawHit);
  assert.ok(idleAfterHit);
  assert.ok(maxHitRun < 30);
  assert.ok(match.fighters[1].hp > 15);
});

test("holding a tired guard breaks", () => {
  const match = createMatch({ names: ["A", "B"] });
  skipToFight(match);
  match.fighters[1].stamina = 20;
  step(match, [blankInput(), { ...blankInput(), block: true }]);
  assert.equal(match.fighters[1].state, "block");
  match.fighters[1].stamina = 1;
  const breaks = saw(
    match,
    8,
    [blankInput(), { ...blankInput(), block: true }],
    (event) => event.type === "break",
  );
  assert.equal(breaks.length, 1);
  assert.equal(match.fighters[1].stamina, 0);
  assert.equal(match.fighters[1].state, "hit");
});

test("simultaneous crosses can double the knockout", () => {
  const match = createMatch({ names: ["A", "B"] });
  skipToFight(match);
  place(match, 80);
  match.fighters[0].hp = 10;
  match.fighters[1].hp = 10;
  let guard = 0;
  while (match.phase === "fight" && guard < 40) {
    const start = guard === 0;
    step(match, [
      { ...blankInput(), cross: start },
      { ...blankInput(), cross: start },
    ]);
    guard += 1;
  }
  assert.equal(match.reason, "double");
  assert.equal(match.winner, "draw");
});

test("one clean jab can end a hurt fighter", () => {
  const match = createMatch({ names: ["A", "B"] });
  skipToFight(match);
  place(match, 80);
  match.fighters[1].hp = MOVES.jab.damage;
  let guard = 0;
  while (match.phase !== "end" && guard < 200) {
    step(match, [{ ...blankInput(), jab: guard === 0 }, blankInput()]);
    guard += 1;
  }
  assert.equal(match.winner, 0);
  assert.equal(match.reason, "ko");
  assert.equal(match.phase, "end");
});

test("the clock crowns the healthier fighter, or calls a draw", () => {
  const match = createMatch({ names: ["A", "B"] });
  let guard = 0;
  while (match.phase !== "end" && guard < 5000) {
    step(match, [blankInput(), blankInput()]);
    guard += 1;
  }
  assert.equal(match.phase, "end");
  assert.equal(match.reason, "decision");
  assert.equal(match.winner, "draw");
});

test("quitting hands the bout to the other corner", () => {
  const match = createMatch({ names: ["A", "B"] });
  skipToFight(match);
  forfeit(match, 0);
  assert.equal(match.winner, 1);
  assert.equal(match.reason, "quit");
});

test("two sparring partners always finish the round", () => {
  const match = createMatch({ names: ["A", "B"] });
  const red = { slot: 0, profileKey: "jabby", seed: 3, seen: null, cooldown: 0 };
  const blue = { slot: 1, profileKey: "kim", seed: 11, seen: null, cooldown: 0 };
  let guard = 0;
  while (match.phase !== "end" && guard < 7000) {
    step(match, [botInput(match, red), botInput(match, blue)]);
    guard += 1;
  }
  assert.equal(match.phase, "end");
  assert.ok(match.winner === 0 || match.winner === 1 || match.winner === "draw");
  assert.ok(match.fighters[0].hp >= 0 && match.fighters[1].hp >= 0);
  assert.ok(match.fighters[0].hp <= 100 && match.fighters[1].hp <= 100);
});
