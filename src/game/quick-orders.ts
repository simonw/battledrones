import { BUILDINGS, OBJECTIVES, SALVAGE, TICK_RATE, UNITS } from "../sim/balance";
import { isVisible } from "../sim/fog";
import { canWalk, isAnchored } from "../sim/goliath";
import { unitSeenBy } from "../sim/infantry";
import { captureWeight } from "../sim/objectives";
import { incomeOf } from "../sim/rules";
import type { Building, Command, Faction, Unit, World } from "../sim/types";
import { buildingCenter, canGetWithin, moveClassOf } from "../sim/world";

type Order = Extract<Command, { type: "attackMove" | "move" }>;
export interface QuickOrder {
  id: "relay" | "drop" | "rescue" | "home" | "raid" | "salvage";
  label: string;
  detail: string;
  x: number;
  y: number;
  command: Order;
}

function inSight(w: World, side: Faction, b: Building): boolean {
  const size = BUILDINGS[b.kind].size;
  for (let y = b.ty; y < b.ty + size; y++)
    for (let x = b.tx; x < b.tx + size; x++)
      if (isVisible(w, side, x, y)) return true;
  return false;
}

const hitsGround = (u: Unit) => UNITS[u.kind].targets === "ground" || UNITS[u.kind].targets === "both";
const ground = (u: Unit) => UNITS[u.kind].domain === "ground";
const canHelp = (u: Unit) => UNITS[u.kind].dps > 0 || !!UNITS[u.kind].heal;

interface Goal {
  id: QuickOrder["id"];
  label: string;
  detail: string;
  at: { x: number; y: number };
  accepts?: (u: Unit) => boolean;
  /** Prefer higher priority within one kind of order, then the nearest reachable point. */
  priority?: number;
  radius?: number;
  ttl?: number;
}

/**
 * Give the selection ordinary point orders, never a tracking lock on a target
 * that may since have left sight. Relays and announced drops are public in a
 * charted match. The caller suppresses suggestions on Uncharted maps.
 */
export function quickOrders(w: World, side: Faction, selected: ReadonlySet<number>): QuickOrder[] {
  if (w.winner || selected.size === 0) return [];
  const units: Unit[] = [];
  for (const id of selected) {
    const u = w.units.get(id);
    if (!u || u.faction !== side || u.hp <= 0 || u.kind === "harvester" || u.kind === "condor") continue;
    if (u.order.type === "board" || u.order.type === "lift" || !canWalk(u)) continue;
    units.push(u);
  }
  if (!units.length) return [];

  const best = new Map<QuickOrder["id"], { order: QuickOrder; priority: number; distance: number }>();
  const offer = ({ id, label, detail, at: { x, y }, accepts, priority = 0, radius = 0, ttl }: Goal) => {
    const prev = best.get(id);
    if (prev && prev.priority > priority) return;
    let distance = Infinity;
    const unitIds: number[] = [];
    for (const u of units) {
      if (accepts && !accepts(u)) continue;
      const d = Math.hypot(x - u.x, y - u.y);
      if (ttl !== undefined && d > radius + (UNITS[u.kind].speed * ttl) / TICK_RATE) continue;
      // Use cached terrain regions, as the AI does. An A* query through
      // the live occupancy grid could reveal a building in the fog.
      if (!canGetWithin(w, moveClassOf(u.kind), u.x, u.y, x, y, radius)) continue;
      distance = Math.min(distance, d);
      unitIds.push(u.id);
    }
    if (!unitIds.length || (prev && prev.priority === priority && distance >= prev.distance)) return;
    const type = id === "drop" || id === "salvage" || id === "home" ? "move" : "attackMove";
    const command: Order = { type, faction: side, unitIds, x, y };
    best.set(id, { order: { id, label, detail, x, y, command }, priority, distance });
  };

  const hit = (tick: number) => tick >= 0 && w.tick - tick < 8 * TICK_RATE;
  for (const b of w.buildings.values()) {
    const name = BUILDINGS[b.kind].name;
    if (b.faction !== side) {
      if (inSight(w, side, b))
        offer({ id: "raid", label: "Raid base", detail: name, at: buildingCenter(b), accepts: hitsGround });
    } else if (hit(b.damagedTick)) {
      offer({ id: "rescue", label: b.kind === "hq" ? "Defend HQ" : "Reinforce", detail: name + " under fire",
        at: buildingCenter(b), accepts: canHelp, priority: b.kind === "hq" ? 3 : 1 });
    } else if (b.kind === "hq") {
      offer({ id: "home", label: "Fall back", detail: "Regroup at HQ", at: buildingCenter(b), priority: 1 });
    }
  }
  for (const u of w.units.values()) {
    if (u.faction === side && isAnchored(u))
      offer({ id: "home", label: "Fall back", detail: "Regroup at Goliath", at: u });
    if (u.kind !== "harvester") continue;
    if (u.faction === side) {
      if (hit(u.damagedTick))
        offer({ id: "rescue", label: "Reinforce", detail: "Harvester under fire", at: u, accepts: canHelp, priority: 2 });
    } else if (unitSeenBy(w, side, u)) {
      offer({ id: "raid", label: "Raid harvesters", detail: "Strike their supply line", at: u, accepts: hitsGround, priority: 1 });
    }
  }

  for (const l of w.objectives.uplinks) {
    if (l.owner === side && !(l.infantryOnly && !l.crewed)) continue;
    offer({ id: "relay", label: l.owner === side ? "Crew uplink" : "Take uplink",
      detail: l.infantryOnly ? "Infantry only" : l.owner ? "Enemy relay" : "Neutral relay",
      at: l, radius: OBJECTIVES.uplink.radius, accepts: (u) => captureWeight(l, u.kind) > 0 });
  }
  for (const c of w.objectives.crates) {
    if (c.announcedTick > w.tick || c.expireTick <= w.tick) continue;
    const ttl = c.expireTick - w.tick;
    const detail = c.landTick > w.tick ? `Lands in ${Math.ceil((c.landTick - w.tick) / TICK_RATE)}s` : `${Math.ceil(ttl / TICK_RATE)}s left`;
    offer({ id: "drop", label: "Get drop", detail, at: c, radius: OBJECTIVES.drops.claimRadius, ttl });
  }
  const income = incomeOf(w, side);
  if (income > 0 && (!w.survival || w.survival.defender === side)) {
    for (const r of w.wrecks) {
      if (r.ttl <= r.hot || r.value <= 0 || !isVisible(w, side, Math.floor(r.x), Math.floor(r.y))) continue;
      offer({ id: "salvage", label: "Salvage", detail: `+${Math.round(r.value * income)} scrap`, at: r,
        accepts: ground, radius: SALVAGE.pickupRadius, ttl: r.ttl });
    }
  }

  const suggestions: QuickOrder[] = [];
  for (const id of ["rescue", "drop", "relay", "raid", "salvage", "home"] as const) {
    const option = best.get(id);
    if (option) suggestions.push(option.order);
    if (suggestions.length === 5) break;
  }
  return suggestions;
}
