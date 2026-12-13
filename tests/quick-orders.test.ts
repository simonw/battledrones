import { describe, expect, it } from "vitest";
import { quickOrders } from "../src/game/quick-orders";
import { TICK_RATE } from "../src/sim/balance";
import { tickFog, Vis } from "../src/sim/fog";
import { createMapWorld } from "../src/sim/maps";
import { setupObjectives } from "../src/sim/objectives";
import { step } from "../src/sim/sim";
import { Terrain, type Crate, type Unit, type World } from "../src/sim/types";
import { createWorld, setTerrain, spawnBuilding, spawnUnit, tileIndex } from "../src/sim/world";

const pick = (w: World, ...us: Unit[]) => quickOrders(w, "blue", new Set(us.map((u) => u.id)));

function crate(w: World, x: number, y: number): Crate {
  const c: Crate = { id: w.nextId++, x, y, drop: 0, reward: "unit", announcedTick: w.tick, landTick: w.tick + 30, expireTick: w.tick + 400 };
  w.objectives.crates.push(c);
  return c;
}

describe("quick orders", () => {
  it("uses the selected side, leaves the world alone and issues a normal order that captures a relay", () => {
    const w = createWorld(40, 40);
    spawnBuilding(w, "hq", "blue", 1, 1);
    spawnBuilding(w, "hq", "red", 35, 35);
    setupObjectives(w, [[12.5, 12.5]], []);
    const red = spawnUnit(w, "trooper", "red", 32, 32);
    const blue = spawnUnit(w, "stinger", "blue", 8, 8);
    const prev = structuredClone(w);
    const orders = quickOrders(w, "red", new Set([blue.id, red.id, 9999]));
    expect(w).toEqual(prev);
    expect(orders.map((o) => o.id)).toEqual(["relay", "home"]);
    const { command } = orders[0]!;
    expect(command).toEqual({ type: "attackMove", faction: "red", unitIds: [red.id], x: 27.5, y: 27.5 });
    step(w, [command]);
    for (let i = 0; i < 220; i++) step(w, []);
    expect(w.objectives.uplinks[1]!.owner).toBe("red");
    expect(quickOrders(w, "red", new Set([red.id])).find((o) => o.id === "relay")!.x).toBe(12.5);
  });

  it("never diverts a harvester, dropship, boarding squad, lifted or planted mech", () => {
    const w = createWorld(40, 40);
    setupObjectives(w, [[20, 20]], []);
    const h = spawnUnit(w, "harvester", "blue", 8, 8);
    const c = spawnUnit(w, "condor", "blue", 9, 8);
    const s = spawnUnit(w, "trooper", "blue", 9, 9);
    s.order = { type: "board", carrierId: c.id, ticks: 0 };
    const g = spawnUnit(w, "goliath", "blue", 7, 7);
    const a = spawnUnit(w, "goliath", "blue", 5, 5);
    a.goliath!.mode = "anchored";
    g.goliath!.lift = { carriers: [7, 8], phase: "hooking", dest: null, setDown: false };
    expect(pick(w, c, h, s, g, a)).toEqual([]);
    const free = spawnUnit(w, "stinger", "blue", 3, 3);
    const orders = pick(w, c, h, s, g, a, free);
    expect(orders.map((o) => o.id)).toEqual(["relay", "home"]);
    for (const o of orders) expect(o.command.unitIds).toEqual([free.id]);
    w.winner = "red";
    expect(pick(w, free)).toEqual([]);
  });

  it("sends only infantry on the right island to an island relay", () => {
    const w = createMapWorld("archipelago", { objectives: true });
    const relay = w.objectives.uplinks.find((l) => l.infantryOnly)!;
    const air = spawnUnit(w, "wasp", "blue", relay.x, relay.y);
    const starting = [...w.units.values()].filter((u) => u.faction === "blue");
    expect(pick(w, ...starting).find((o) => o.id === "relay")).toBeUndefined();
    const foot = spawnUnit(w, "trooper", "blue", relay.x, relay.y);
    const get = () => pick(w, ...starting, air, foot).find((o) => o.id === "relay");
    expect(get()?.command.unitIds).toEqual([foot.id]);
    relay.owner = "blue";
    expect(get()?.label).toBe("Crew uplink");
    relay.crewed = true;
    expect(get()).toBeUndefined();
  });

  it("respects separate land, hover and air routes for public drops without peeking at rewards", () => {
    const w = createWorld(28, 28);
    const tank = spawnUnit(w, "stinger", "blue", 5, 5);
    const hover = spawnUnit(w, "lancer", "blue", 6, 6);
    const air = spawnUnit(w, "raptor", "blue", 5, 6);
    const drop = crate(w, 18.5, 8.5);
    const get = () => pick(w, tank, hover, air).find((o) => o.id === "drop");
    for (let y = 0; y < w.height; y++) setTerrain(w, 10, y, Terrain.Water);
    const warned = get();
    expect(warned?.command.unitIds).toEqual([hover.id, air.id]);
    expect(warned?.detail).toBe("Lands in 3s");
    drop.reward = "scrap";
    expect(get()).toEqual(warned);
    for (let y = 0; y < w.height; y++) setTerrain(w, 10, y, Terrain.Deep);
    w.tick = drop.landTick;
    expect(get()?.command.unitIds).toEqual([air.id]);
    w.tick = drop.expireTick - 1;
    expect(get()).toBeUndefined();
  });

  it("ignores hidden blockers and skips a closer drop isolated by water", () => {
    const w = createWorld(30, 30);
    const tank = spawnUnit(w, "stinger", "blue", 5.5, 4.5);
    for (let y = 0; y < w.height; y++) setTerrain(w, 6, y, Terrain.Water);
    crate(w, 8.5, 4.5);
    crate(w, 4.5, 23.5);
    const orders = pick(w, tank);
    expect(orders[0]?.y).toBe(23.5);
    for (let x = 0; x < 6; x++) spawnBuilding(w, "turret", "red", x, 14);
    expect(pick(w, tank)).toEqual(orders);
  });

  it("offers only visible wrecks to ground units who can cash in before expiry", () => {
    const w = createWorld(30, 30);
    const tank = spawnUnit(w, "stinger", "blue", 7, 7);
    const air = spawnUnit(w, "wasp", "blue", 8, 8);
    const r = { id: 44, kind: "stinger", faction: "red", x: 10.5, y: 10.5, value: 45, hot: 0, ttl: 300, facing: 0 } as const;
    w.wrecks.push(r);
    expect(pick(w, tank, air)).toEqual([]);
    tickFog(w);
    expect(pick(w, air)).toEqual([]);
    expect(pick(w, tank, air)[0]?.command).toEqual({ type: "move", faction: "blue", unitIds: [tank.id], x: 10.5, y: 10.5 });
    w.factions.blue.incomeMult = 0;
    expect(pick(w, tank)).toEqual([]);
    w.factions.blue.incomeMult = 1;
    w.wrecks[0]!.ttl = 1;
    expect(pick(w, tank)).toEqual([]);
  });

  it("never suggests remembered buildings or hidden harvesters, and excludes air-only raiders", () => {
    const w = createWorld(40, 40);
    const tank = spawnUnit(w, "stinger", "blue", 7, 7);
    const aa = spawnUnit(w, "raptor", "blue", 6, 7);
    const h = spawnUnit(w, "harvester", "red", 31, 31);
    const b = spawnBuilding(w, "airpad", "red", 30, 29);
    w.fog.blue.known.set(b.id, b);
    w.fog.blue.vis.fill(Vis.Explored);
    const get = () => pick(w, tank, aa).find((o) => o.id === "raid");
    expect(get()).toBeUndefined();
    w.fog.blue.vis[tileIndex(w, 30, 29)] = Vis.Visible;
    expect(get()?.detail).toBe("Airpad");
    w.fog.blue.vis[tileIndex(w, 31, 31)] = Vis.Visible;
    expect(get()?.command).toEqual({ type: "attackMove", faction: "blue", unitIds: [tank.id], x: h.x, y: h.y });
    expect(pick(w, aa)).toEqual([]);
  });

  it("prioritises a threatened HQ and switches back to a retreat after the attack passes", () => {
    const w = createWorld(40, 40);
    const hq = spawnBuilding(w, "hq", "blue", 5, 5);
    const tank = spawnUnit(w, "stinger", "blue", 16, 16);
    const fab = spawnBuilding(w, "fab-plant", "blue", 10, 10);
    setupObjectives(w, [[20, 20]], []);
    crate(w, 18, 18);
    fab.damagedTick = w.tick;
    expect(pick(w, tank)[0]?.detail).toContain("Fab Plant");
    hq.damagedTick = w.tick;
    const orders = pick(w, tank);
    expect(orders.map((o) => o.id)).toEqual(["rescue", "drop", "relay"]);
    expect(orders[0]?.label).toBe("Defend HQ");
    w.tick += TICK_RATE * 10;
    expect(pick(w, tank).map((o) => o.id)).toEqual(["drop", "relay", "home"]);
  });

  it("offers at most five short orders even when all six are possible", () => {
    const w = createWorld(40, 40);
    spawnBuilding(w, "hq", "blue", 1, 1);
    const tank = spawnUnit(w, "stinger", "blue", 10, 10);
    spawnUnit(w, "harvester", "blue", 8, 10).damagedTick = w.tick;
    spawnUnit(w, "harvester", "red", 11, 10);
    setupObjectives(w, [[20, 20]], []);
    crate(w, 16.5, 16.5);
    w.wrecks.push({ id: 42, x: 10, y: 11, kind: "stinger", faction: "red", facing: 0, value: 45, hot: 0, ttl: 20 });
    tickFog(w);
    const orders = pick(w, tank);
    expect(orders.map((o) => o.id)).toEqual(["rescue", "drop", "relay", "raid", "salvage"]);
    expect(orders.every((o) => o.detail.length <= 32)).toBe(true);
  });
});
