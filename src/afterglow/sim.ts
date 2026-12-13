import { atan2, cos, hypot, sin } from "../sim/fmath";
import { hash32 } from "../sim/rand";
import type { Effect, Enemy, Input, Point, Run, Upgrade } from "./types";

/** A separate fixed-step game. Nothing in here advances on a render or reads the clock. */
export const ARENA_RADIUS = 18;
export const BOSS_TIME = 90;
export const HZ = 60;
export const ESCORT_CHAIN = 10;
export const MAX_ESCORTS = 2;
const PILOT_RADIUS = 0.65;
// Cap regular reinforcements, leaving space for the scripted convoys and boss.
const SWARM_LIMIT = 42;
const SHARD_LIMIT = 120;
const TAU = 2 * Math.PI;

const FOES = {
  wasp:     { radius: 0.35, hp: 14, speed: 4.8, range: 0, xp: 1 },
  scout:    { radius: 0.4,  hp: 21, speed: 3.6, range: 0, xp: 1 },
  stinger:  { radius: 0.47, hp: 56, speed: 2.7, range: 6, xp: 2 },
  mortar:   { radius: 0.52, hp: 84, speed: 2.2, range: 9, xp: 3 },
  mastodon: { radius: 0.73, hp: 350, speed: 3.1, range: 4, xp: 5 },
  goliath:  { radius: 1.22, hp: 2700, speed: 3.8, range: 4, xp: 0 }
};
type Kind = keyof typeof FOES;

const MODS = {
  arc:    ["Arc relay", "Chain each shot to one more foe for 65% damage."],
  haste:  ["Overclock", "Fire 30% faster."],
  forge:  ["Hot core", "Add 50% to your base shot damage."],
  ram:    ["Meteor drive", "Ram for a shockwave. Dash charges 40% faster."],
  magnet: ["Flux field", "Pull shards from 3 tiles farther. Move 12% faster."],
  siphon: ["Reclaimer", "Restore 2 hull every 5 XP collected."],
  pulse:  ["Supernova", "Nova reaches 2 tiles farther and charges 50% faster."],
  hull:   ["Ironclad", "Gain 30 max hull. Repair 55 hull now."],
  bloom:  ["Aftershock", "Kills explode for 14 damage. Blasts can chain."]
} as const;
type Mod = keyof typeof MODS;
const ALL_MODS = Object.keys(MODS) as Mod[];

interface Foe extends Enemy {
  kind: Kind;
  cooldown: number;
  volley: number;
  /** Each target may take a single ram per dash, even on a blocked dash at the rim. */
  rammed: number;
}

export interface AfterglowRun extends Run {
  enemies: Foe[];
  choices: (Upgrade & { id: Mod })[];
  seed: number;
  tick: number;
  serial: number;
  wave: number;
  nextWave: number;
  gun: number;
  drift: Point;
  immune: number;
  dashCount: number;
  lastKill: number;
  siphoned: number;
  magnetUntil: number;
  mods: Record<Mod, number>;
}

const distance = (a: Point, b: Point) => hypot(a.x - b.x, a.y - b.y);
const position = ({ x, y }: Point): Point => ({ x, y });
const random = (r: AfterglowRun, key: number, n: number) => hash32(r.seed, key, n) / 4294967296;
const pointAt = (p: Point, angle: number, len: number) => ({ x: p.x + cos(angle) * len, y: p.y + sin(angle) * len });

function confine(p: Point, radius: number): void {
  const d = hypot(p.x, p.y);
  if (d > ARENA_RADIUS - radius) {
    const k = (ARENA_RADIUS - radius) / d;
    p.x *= k;
    p.y *= k;
  }
}

function spawn(r: AfterglowRun, kind: Kind, p: Point): void {
  const { hp, radius } = FOES[kind];
  confine(p, radius);
  r.enemies.push({
    ...position(p), id: ++r.serial, kind, hp, maxHp: hp, radius,
    angle: atan2(r.pilot.y - p.y, r.pilot.x - p.x),
    cooldown: 0.7 + random(r, r.wave, r.serial), volley: 0, rammed: -1
  });
}

export function createRun(seed: number): AfterglowRun {
  const r: AfterglowRun = {
    seed, tick: 0, serial: 0, time: 0, kills: 0, score: 0, combo: 0, bestCombo: 0, escorts: 0, result: null,
    wave: 0, nextWave: HZ, gun: 0, drift: { x: 0, y: 0 }, immune: 0, dashCount: 0, lastKill: 0, siphoned: 0, magnetUntil: 0,
    pilot: {
      x: 0, y: 0, hp: 100, maxHp: 100, angle: -Math.PI / 2, aim: -Math.PI / 2,
      dash: 1, dashTime: 0, nova: 1, level: 1, xp: 0, nextXp: 6
    },
    enemies: [], shots: [], warnings: [], shards: [], upgrades: [], choices: [],
    mods: { arc: 0, haste: 0, forge: 0, ram: 0, magnet: 0, siphon: 0, pulse: 0, hull: 0, bloom: 0 }
  };
  // Targets on screen immediately, lined up for a first dash straight ahead.
  for (const [x, y] of [[0, -3.7], [-0.8, -5], [3.8, 4.3], [4.8, 4.1], [-6, 1], [-6.8, 0]] as const)
    spawn(r, "wasp", { x, y });
  spawn(r, "scout", { x: 6, y: -3 });
  spawn(r, "scout", { x: -4, y: 6 });
  return r;
}

function levelUp(r: AfterglowRun, fx: Effect[]): void {
  const p = r.pilot;
  if (p.xp < p.nextXp) return;
  p.xp -= p.nextXp;
  p.nextXp += 5 + p.level;
  p.level++;
  if (p.hp < p.maxHp) {
    p.hp = Math.min(p.maxHp, p.hp + 6);
    fx.push({ kind: "heal", ...position(p) });
  }
  const pool = ALL_MODS.filter(id => id === "hull" || id === "haste" || id === "forge" || r.mods[id] < 3);
  // Always give at least one way to increase firepower. Draw without replacement.
  for (let i = 0; i < 3; i++) {
    const candidates = i === 0 ? pool.filter(id => id === "forge" || id === "arc" || id === "haste" || id === "bloom") : pool;
    const id = candidates[Math.floor(random(r, -p.level, i) * candidates.length)]!;
    const [name, description] = MODS[id];
    r.choices.push({ id, name, description });
    pool.splice(pool.indexOf(id), 1);
  }
}

export function choose(r: AfterglowRun, index: number): void {
  const upgrade = r.choices[index];
  if (!upgrade) return;
  r.mods[upgrade.id]++;
  if (upgrade.id === "hull") {
    r.pilot.maxHp += 30;
    r.pilot.hp = Math.min(r.pilot.hp + 55, r.pilot.maxHp);
  }
  r.upgrades.push(upgrade);
  r.choices = [];
}

/** Place the next pack around the pilot. Try other bearings near the rim so
 * nothing can materialise on top of a pilot skirting the edge. */
function arrival(r: AfterglowRun, angle: number, length: number): Point {
  for (let i = 0; i < 8; i++) {
    const p = pointAt(r.pilot, angle + i * 2.4, length);
    if (hypot(p.x, p.y) < ARENA_RADIUS - 1) return p;
  }
  return { x: 0, y: 0 };
}

function reinforce(r: AfterglowRun, fx: Effect[]): void {
  // Two armoured convoys before the boss. The second is a pincer attack.
  if (r.tick === 30 * HZ || r.tick === 60 * HZ) {
    for (let i = 0; i < r.time / 30; i++) {
      const center = arrival(r, Math.PI * i, 9);
      spawn(r, "mastodon", center);
      for (let j = 0; j < 4 && r.enemies.length < SWARM_LIMIT; j++)
        spawn(r, "scout", pointAt(center, Math.PI / 2 * j, 1.5));
    }
    r.nextWave = r.tick + 2 * HZ;
  }
  if (r.tick === HZ * BOSS_TIME) {
    const p = arrival(r, -Math.PI / 2, 8);
    spawn(r, "goliath", p);
    fx.push({ kind: "boss", ...p });
    r.nextWave = r.tick + 3 * HZ;
  }
  if (r.tick < r.nextWave) return;
  r.wave++;
  const boss = r.time >= BOSS_TIME;
  const pressure = Math.min(1, r.time / BOSS_TIME);
  r.nextWave = r.tick + Math.round(HZ * (boss ? 1.25 : 1.45 - pressure * 0.7));
  const angle = TAU * random(r, r.wave, 0);
  const center = arrival(r, angle, 11 + random(r, r.wave, 1) * 3);
  const flock = r.wave % 5 === 0;
  const count = flock ? 6 : 3 + Math.floor(pressure * 2.5);
  for (let i = 0; i < count && r.enemies.length < SWARM_LIMIT; i++) {
    let kind: Kind = flock || random(r, r.wave, 2 + i) < 0.42 ? "wasp" : "scout";
    if (!flock && i === 0 && r.time >= 10) kind = r.time > 18 && r.wave % 3 === 0 ? "mortar" : "stinger";
    if (!flock && i === 1 && r.time > 53 && r.wave % 2 === 0) kind = "stinger";
    spawn(r, kind, pointAt(center, angle + i * TAU / count, flock ? 1.35 : 1.15));
  }
}

function recharge(r: AfterglowRun, amount: number): void {
  r.pilot.nova = Math.min(1, r.pilot.nova + amount * (1 + 0.5 * r.mods.pulse));
}

function damage(r: AfterglowRun, e: Foe, amount: number, fx: Effect[]): void {
  if (e.hp <= 0) return;
  e.hp -= amount;
  if (e.hp > 0) {
    fx.push({ kind: "hit", sourceKind: e.kind, ...position(e), radius: e.radius });
    return;
  }
  r.kills++;
  r.combo++;
  r.bestCombo = Math.max(r.bestCombo, r.combo);
  r.lastKill = r.tick;
  if (r.combo % ESCORT_CHAIN === 0 && r.escorts < MAX_ESCORTS && e.kind !== "goliath") {
    fx.push({kind: "escort", ...escortPosition(r,r.escorts++)});
  }
  const xp = FOES[e.kind].xp;
  const points = e.kind === "goliath" ? 10000 : xp * (100 + 10 * Math.min(50, r.combo - 1));
  r.score += points;
  fx.push({ kind: "kill", sourceKind: e.kind, ...position(e), radius: e.radius, points });
  if (e.kind === "goliath") {
    r.result = "won";
    return;
  }
  recharge(r, 0.022);
  if (r.shards.length >= SHARD_LIMIT) r.shards.shift();
  r.shards.push({ id: ++r.serial, ...position(e), value: xp });
  // Kills resolve immediately. Zero HP keeps overlapping blasts from visiting
  // the same target twice, and bounds recursion by the live enemy cap.
  if (r.mods.bloom) pulse(r, e, 2.25, 14 * r.mods.bloom, fx);
}

function pulse(r: AfterglowRun, source: Point, radius: number, power: number, fx: Effect[]): void {
  fx.push({ kind: "nova", ...position(source), radius });
  for (const e of r.enemies) {
    if (e.hp > 0 && distance(source, e) <= radius + e.radius) damage(r, e, power, fx);
  }
}

function fire(r: AfterglowRun, fx: Effect[]): void {
  r.gun = Math.max(0, r.gun - 1 / HZ);
  if (r.gun > 0) return;
  const p = r.pilot;
  let from: Point = p;
  const hit: Foe[] = [];
  for (let i = 0; i <= r.mods.arc; i++) {
    let target: Foe | undefined;
    let range = i ? 5 : 8;
    for (const e of r.enemies) {
      if (e.hp <= 0 || hit.includes(e)) continue;
      const d = distance(e, from) - e.radius;
      if (d < range) {
        target = e;
        range = d;
      }
    }
    if (!target) break;
    if (!i) {
      r.gun = 0.19 / (1 + 0.3 * r.mods.haste);
      p.aim = atan2(target.y - p.y, target.x - p.x);
    }
    fx.push({
      kind: i ? "chain" : "fire", ...position(from), to: position(target),
      sourceKind: hit[i - 1]?.kind, targetKind: target.kind
    });
    damage(r, target, 14 * (1 + 0.5 * r.mods.forge) * (i ? 0.65 : 1), fx);
    from = target;
    hit.push(target);
  }
}

function move(r: AfterglowRun, input: Input, fx: Effect[]): void {
  const p = r.pilot;
  const len = hypot(input.x, input.y);
  if (len > 0 && !p.dashTime) p.angle = atan2(input.y, input.x);
  p.dash = Math.min(1, p.dash + (1 + 0.4 * r.mods.ram) / (2.4 * HZ));
  if (input.dash && p.dash >= 1) {
    p.dash = 0;
    p.dashTime = 10 / HZ;
    r.dashCount++;
    r.immune = Math.max(r.immune, 22);
    fx.push({ kind: "dash", ...position(p) });
  }
  if (p.dashTime > 0) {
    p.x += cos(p.angle) * 0.55;
    p.y += sin(p.angle) * 0.55;
    p.dashTime = Math.round(p.dashTime * HZ - 1) / HZ;
    confine(p, PILOT_RADIUS);
    for (const e of r.enemies) {
      if (e.hp <= 0 || e.rammed === r.dashCount || distance(e, p) > 1 + e.radius) continue;
      e.rammed = r.dashCount;
      damage(r, e, 110, fx);
      if (r.mods.ram) pulse(r, e, 2.8, 35 * r.mods.ram, fx);
    }
  } else {
    const speed = 6 * (1 + 0.12 * r.mods.magnet) / (HZ * Math.max(1, len));
    // A short history of actual travel lets the later volleys lead the
    // pilot. Change course or dash after the tell to fool the prediction.
    const { x, y } = p;
    p.x += input.x * speed;
    p.y += input.y * speed;
    confine(p, PILOT_RADIUS);
    r.drift.x += ((p.x - x) * HZ - r.drift.x) * 0.12;
    r.drift.y += ((p.y - y) * HZ - r.drift.y) * 0.12;
  }
  recharge(r, 0.017 / HZ);
  if (input.nova && p.nova >= 1) {
    p.nova = 0;
    const radius = 7 + 2 * r.mods.pulse;
    pulse(r, p, radius, 135, fx);
    r.shots = r.shots.filter(s => distance(s, p) > radius);
    r.warnings = r.warnings.filter(w => distance(w, p) > radius);
  }
}

function hurt(r: AfterglowRun, amount: number, fx: Effect[]): void {
  if (r.immune || r.result) return;
  r.immune = 38;
  r.combo = 0;
  r.pilot.hp = Math.max(0, r.pilot.hp - amount);
  fx.push({ kind: "hurt", ...position(r.pilot) });
  if (r.pilot.hp === 0) r.result = "lost";
}

function projectile(r: AfterglowRun, e: Foe, angle: number, speed: number): void {
  r.shots.push({
    id: ++r.serial, ...position(e), vx: cos(angle) * speed, vy: sin(angle) * speed,
    radius: 0.21, hostile: true
  });
}

function warn(r: AfterglowRun, p: Point, radius: number, duration: number): void {
  r.warnings.push({ ...position(p), radius, duration, remaining: duration });
}

function attack(r: AfterglowRun, e: Foe): void {
  const p = r.pilot;
  const lead = Math.min(0.8, distance(p, e) / 8) * Math.min(1, r.time / 60);
  const prediction = { x: p.x + lead * r.drift.x, y: p.y + lead * r.drift.y };
  confine(prediction, PILOT_RADIUS);
  if (e.kind === "stinger") {
    projectile(r, e, atan2(prediction.y - e.y, prediction.x - e.x), 8);
    e.cooldown = 2.7;
  } else if (e.kind === "mastodon") {
    for (let i = -2; i <= 2; i++) projectile(r, e, e.angle + i * 0.32, 5.4);
    e.cooldown = 1.55;
  } else if (e.kind === "mortar") {
    warn(r, prediction, 2.4, 1.05);
    e.cooldown = 3.1;
  } else if (e.kind === "goliath") {
    // The boss alternates a rotating spread with a sweeping row of blasts.
    // At half health the tell gets shorter and the gaps get narrower.
    const enraged = e.hp <= e.maxHp / 2;
    if (e.volley % 2 === 0) {
      const n = enraged ? 16 : 12;
      for (let i = 0; i < n; i++) projectile(r, e, e.angle + i * TAU / n, enraged ? 6 : 4.8);
    } else {
      for (let i = -2; i <= 2; i++)
        warn(r, pointAt(prediction, e.angle + Math.PI / 2, 3.8 * i), 2.5, (enraged ? 0.85 : 1.1) + 0.12 * i);
    }
    e.volley++;
    e.cooldown = enraged ? 1.35 : 1.9;
  }
}

function pursue(r: AfterglowRun, fx: Effect[]): void {
  const p = r.pilot;
  for (let i = 0; i < r.enemies.length; i++) {
    const e = r.enemies[i]!;
    const { range, speed } = FOES[e.kind];
    const d = distance(p, e);
    e.angle = atan2(p.y - e.y, p.x - e.x);
    if (d > range) {
      // The boss catches up to a kiting player but slows down at close range.
      const stride = e.kind === "goliath" && d > 7 ? 7.5 : speed;
      e.x += cos(e.angle) * stride / HZ;
      e.y += sin(e.angle) * stride / HZ;
    }
    e.cooldown -= 1 / HZ;
    if (range && (e.kind === "goliath" || d < Math.max(8, range + 0.5)) && e.cooldown <= 0) attack(r, e);
    if (d < PILOT_RADIUS + e.radius) {
      hurt(r, e.kind === "goliath" ? 18 : 9, fx);
      e.x -= cos(e.angle) * 1.4;
      e.y -= sin(e.angle) * 1.4;
    }
    // A soft separation pass keeps packed waves readable.
    for (let j = 0; j < i; j++) {
      const other = r.enemies[j]!;
      const gap = distance(e, other);
      if (gap >= e.radius + other.radius || gap === 0) continue;
      const push = (e.radius + other.radius - gap) * 0.45 / gap;
      const dx = (e.x - other.x) * push;
      const dy = (e.y - other.y) * push;
      e.x += dx;
      e.y += dy;
      other.x -= dx;
      other.y -= dy;
    }
  }
  for (const e of r.enemies) confine(e, e.radius);
}

/** Each earned Scout spends itself on one incoming round. Direct contact and
 * area blasts still hurt, and a dash never wastes an escort. */
export function escortPosition(r: Run, index: number): Point {
  return pointAt(r.pilot, r.time * 2.5 + Math.PI * index, 1.7);
}

function incoming(r: AfterglowRun, fx: Effect[]): void {
  r.shots = r.shots.filter(s => {
    s.x += s.vx / HZ;
    s.y += s.vy / HZ;
    const d = distance(s, r.pilot);
    if (r.escorts && !r.immune && d < 1.8 && (s.x-r.pilot.x)*s.vx + (s.y-r.pilot.y)*s.vy < 0) {
      fx.push({kind: "intercept", ...escortPosition(r,--r.escorts), to: position(s)});
      return false;
    }
    if (d < PILOT_RADIUS + s.radius) {
      hurt(r, 9, fx);
      return false;
    }
    return hypot(s.x, s.y) < ARENA_RADIUS + 0.5;
  });
  r.warnings = r.warnings.filter(w => {
    w.remaining -= 1 / HZ;
    if (w.remaining > 0) return true;
    fx.push({ kind: "blast", ...position(w), radius: w.radius });
    if (distance(w, r.pilot) < w.radius) hurt(r, 17, fx);
    return false;
  });
}

function collect(r: AfterglowRun, fx: Effect[]): void {
  const p = r.pilot;
  const reach = 3.4 + 3 * r.mods.magnet + (p.dashTime ? 2 : 0);
  r.shards = r.shards.filter(s => {
    const d = distance(s, p);
    if (d > reach && r.tick >= r.magnetUntil) return true;
    if (d > 0.75) {
      s.x += (p.x - s.x) * 0.36 / d;
      s.y += (p.y - s.y) * 0.36 / d;
      return true;
    }
    p.xp += s.value;
    // A convoy's core brings in even the shards left on the far rim.
    if (s.value === FOES.mastodon.xp) r.magnetUntil = r.tick + 2 * HZ;
    fx.push({ kind: "pickup", ...position(s) });
    recharge(r, 0.008 * s.value);
    if (r.mods.siphon) {
      r.siphoned += s.value;
      if (r.siphoned >= 5) {
        r.siphoned -= 5;
        p.hp = Math.min(p.maxHp, p.hp + 2 * r.mods.siphon);
        fx.push({ kind: "heal", ...position(p) });
      }
    }
    return false;
  });
  levelUp(r, fx);
}

/** One sixtieth of a second. A choice or a result freezes the whole arena. */
export function step(r: AfterglowRun, input: Input): Effect[] {
  if (r.result || r.choices.length) return [];
  const fx: Effect[] = [];
  r.time = ++r.tick / HZ;
  if (r.tick - r.lastKill > 2.6 * HZ) r.combo = 0;
  if (r.immune) r.immune--;
  reinforce(r, fx);
  move(r, input, fx);
  fire(r, fx);
  r.enemies = r.enemies.filter(e => e.hp > 0);
  if (r.result) return fx;
  pursue(r, fx);
  incoming(r, fx);
  if (!r.result) collect(r, fx);
  return fx;
}
