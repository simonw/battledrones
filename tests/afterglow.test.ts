import { describe, expect, it } from "vitest";
import { ARENA_RADIUS, BOSS_TIME, choose, createRun, step, type AfterglowRun } from "../src/afterglow/sim";
import type { Input } from "../src/afterglow/types";

const idle = { x: 0, y: 0, dash: false, nova: false };

function advance(run: AfterglowRun, ticks: number, input: Input = idle): void {
  for (let i = 0; i < ticks; i++) step(run, input);
}

function emptyArena(): AfterglowRun {
  const r = createRun(42);
  r.enemies = [];
  r.nextWave = 10000;
  return r;
}

describe("Afterglow", () => {
  it("starts in range, credits each kill once and lets a combo expire", () => {
    const r = createRun(42);
    const first = step(r, idle);
    expect(first.find(e => e.kind === "fire")?.to).toEqual({ x: 0, y: -3.7 });
    expect(r.kills).toBe(1);
    const nova = step(r, { ...idle, nova: true });
    const kills = nova.filter(e => e.kind === "kill");
    expect(kills.length).toBeGreaterThan(3);
    expect(r.kills).toBe(1 + kills.length);
    expect(r.shards).toHaveLength(r.kills);
    expect(r.combo).toBe(r.kills);
    expect(r.score).toBeGreaterThan(r.kills * first.find(e => e.kind === "kill")!.points!);
    r.nextWave = 10000;
    r.shards = [];
    advance(r, 180);
    expect(r.combo).toBe(0);
    expect(r.bestCombo).toBe(r.kills);
  });

  it("earns escorts for a chain, intercepts one incoming shot apiece and keeps them during a dash", () => {
    const r = createRun(42);
    r.combo = 9;
    expect(step(r, idle).some(e => e.kind === "escort")).toBe(true);
    expect(r.escorts).toBe(1);
    r.enemies = [];
    const shot = { id: 2, x: 1.7, y: 0, vx: -2, vy: 0, radius: .2, hostile: true };
    r.shots = [shot, {...shot, id: 3}];
    expect(step(r, idle).some(e => e.kind === "intercept")).toBe(true);
    expect(r.shots.map(s => s.id)).toEqual([3]);
    expect(r.escorts).toBe(0);
    r.escorts = 2;
    step(r, {...idle, x: 1, dash: true});
    expect(r.escorts).toBe(2);
  });

  it("normalizes diagonal speed, locks in the dash direction and confines the pilot", () => {
    const r = emptyArena();
    const diagonal = { ...idle, x: 1, y: 1 };
    advance(r, 60, diagonal);
    expect(Math.hypot(r.pilot.x, r.pilot.y)).toBeCloseTo(6);
    const x = r.pilot.x;
    step(r, { ...idle, x: 1, dash: true });
    advance(r, 9, { ...idle, x: -1, dash: true });
    expect(r.pilot.x - x).toBeCloseTo(5.5);
    expect(r.pilot.dashTime).toBe(0);
    expect(r.pilot.dash).toBeLessThan(1);
    advance(r, 180, diagonal);
    expect(r.pilot.dash).toBe(1);
    expect(Math.hypot(r.pilot.x, r.pilot.y)).toBeCloseTo(ARENA_RADIUS - 0.65);
  });

  it("rams a tough enemy once per dash and covers the pilot during the crossing", () => {
    const r = createRun(42);
    const foe = { ...r.enemies[0]!, x: 2, y: 0, hp: 250 };
    r.enemies = [foe];
    r.gun = 2;
    advance(r, 10, { ...idle, x: 1, dash: true });
    expect(foe.hp).toBe(140);
    expect(r.pilot.hp).toBe(r.pilot.maxHp);
  });

  it("lets a nova cancel incoming fire and warning circles in range", () => {
    const r = emptyArena();
    const shot = { id: 2, x: 0, y: 0, vx: 0, vy: 1, radius: 0.2, hostile: true };
    const warning = { x: 0, y: 0, radius: 2, duration: 1, remaining: 0.01 };
    r.shots = [shot, { ...shot, x: 12, id: 3 }];
    r.warnings = [warning, { ...warning, y: 12, remaining: 0.5 }];
    step(r, { ...idle, nova: true });
    expect(r.shots.map(s => s.id)).toEqual([3]);
    expect(r.warnings.map(w => w.y)).toEqual([12]);
    expect(r.pilot.hp).toBe(r.pilot.maxHp);
    expect(r.pilot.nova).toBe(0);
    expect(step(r, { ...idle, nova: true })).toEqual([]);
  });

  it("pulls shards, carries excess XP forward and freezes on three distinct choices", () => {
    const r = emptyArena();
    r.shards.push({ id: 10, x: 3, y: 0, value: 3 }, { id: 11, x: 0, y: 1, value: r.pilot.nextXp - 2 });
    advance(r, 10);
    expect(r.pilot.level).toBe(2);
    expect(r.pilot.xp).toBe(1);
    expect(r.shards).toHaveLength(0);
    expect(new Set(r.choices.map(c => c.id)).size).toBe(3);
    const frozen = structuredClone(r);
    choose(r, -1);
    advance(r, 100, { ...idle, dash: true, nova: true });
    expect(r).toEqual(frozen);
    choose(r, 1);
    choose(r, 2);
    expect(r.upgrades).toEqual([frozen.choices[1]]);
    expect(r.choices).toHaveLength(0);
    step(r, idle);
    expect(r.time).toBeGreaterThan(frozen.time);
  });

  it("allows stacking an upgrade and hitting a chain of enemies without duplicate kills", () => {
    const r = createRun(1);
    r.enemies = [0, 1, 2, 3].map(i => ({ ...r.enemies[i]!, x: 2 + i, y: 0 }));
    const arc = { id: "arc", name: "Arc relay", description: "" } as const;
    for (let i = 0; i < 2; i++) {
      r.choices = [arc];
      choose(r, 0);
    }
    const fx = step(r, idle);
    expect(fx.filter(e => e.kind === "chain").map(e => e.to?.x)).toEqual([3, 4]);
    r.mods.bloom = 1;
    advance(r, 20);
    expect(r.enemies).toHaveLength(0);
    expect(r.kills).toBe(4);
    expect(r.shards.length + r.pilot.xp).toBe(4);
  });

  it("sends a convoy at 30 seconds and its core pulls distant shards across the arena", () => {
    const r = emptyArena();
    r.tick = 30 * 60 - 1;
    step(r, idle);
    const tank = r.enemies.find(e => e.kind === "mastodon")!;
    r.enemies = [tank];
    tank.x = 1;
    tank.y = 0;
    tank.hp = 1;
    r.shards = [{ id: 99, x: -16, y: 0, value: 1 }];
    step(r, { ...idle, x: 1, dash: true });
    expect(r.pilot.xp).toBe(5);
    advance(r, 90);
    expect(r.shards).toHaveLength(0);
    expect(r.pilot.level).toBe(2);
  });

  it("can win an entire run with eight-way movement and the two abilities", () => {
    const r = createRun(42);
    const route = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]] as const;
    let bosses = 0;
    let convoys = 0;
    let peakEnemies = 0;
    for (let i = 0; i < 60 * (BOSS_TIME + 45) && !r.result; i++) {
      if (r.choices.length) choose(r, 0);
      const [x, y] = route[Math.floor(i / 45) % route.length]!;
      for (const fx of step(r, { x, y, dash: true, nova: true })) {
        if (fx.kind === "boss") bosses++;
        if (fx.kind === "kill" && fx.sourceKind === "mastodon") convoys++;
      }
      peakEnemies = Math.max(peakEnemies, r.enemies.length);
    }
    expect(r.result).toBe("won");
    expect(bosses).toBe(1);
    expect(convoys).toBe(3);
    expect(r.upgrades.length).toBeGreaterThan(5);
    expect(peakEnemies).toBeLessThan(50);
  });

  it("signals the boss once, alternates attacks, and gives its defeat priority over incoming damage", () => {
    const r = emptyArena();
    r.tick = BOSS_TIME * 60 - 2;
    advance(r, 1);
    expect(r.enemies).toHaveLength(0);
    const fx = step(r, idle);
    expect(fx.filter(e => e.kind === "boss")).toHaveLength(1);
    const boss = r.enemies[0]!;
    expect(boss.kind).toBe("goliath");
    boss.cooldown = 0;
    advance(r, 2);
    expect(r.shots.length).toBeGreaterThan(5);
    boss.cooldown = 0;
    step(r, idle);
    expect(r.warnings.length).toBeGreaterThan(1);
    expect(r.pilot.hp).toBe(r.pilot.maxHp);
    r.warnings.push({ x: 0, y: 0, radius: 5, duration: 1, remaining: 0 });
    r.pilot.hp = 1;
    boss.hp = 1;
    r.gun = 0;
    step(r, idle);
    expect(r.result).toBe("won");
    expect(r.enemies).toHaveLength(0);
    const end = structuredClone(r);
    advance(r, 20);
    expect(r).toEqual(end);
  });

  it("reproduces a seeded loss from inputs and stops on death", () => {
    function idleRun(seed: number) {
      const r = createRun(seed);
      for (let i = 0; !r.result && i < 60 * BOSS_TIME; i++) {
        if (r.choices.length) choose(r, 0);
        step(r, idle);
      }
      return r;
    }
    const r = idleRun(12);
    expect(r.result).toBe("lost");
    expect(r.pilot.hp).toBe(0);
    const replay = idleRun(12);
    advance(r, 120, { ...idle, x: 1, dash: true });
    expect(r).toEqual(replay);
    expect(idleRun(13).enemies).not.toEqual(replay.enemies);
  });
});
