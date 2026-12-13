import * as THREE from "three";
import type { BuildingKind, Faction, Unit, UnitKind } from "../../sim/types";
import type { Fx } from "./fx";
import type { ModelInstance } from "../three/models";
import { TEX } from "../three/particles";
import type { View } from "../three/view";

/** Soft contact shading. When the phone drops the shadow map, suggest the sun's cast shadow too. */
export function contact(v: View, x: number, y: number, h: number, size: number, lift = 0, building = false): void {
  const air = lift > 0.6;
  const sun = v.stage.renderer.shadowMap.enabled;
  if (air && sun) return;
  const offset = air ? Math.min(1.6, lift) * 0.55 : sun ? 0 : size * 0.14;
  x += offset;
  y += offset;
  const floor = air ? v.terrain.surfaceAt(x, y) : h;
  v.particles.ground.stamp(x, y, floor + 0.035, size * (air ? 2.05 : 2.5), 0x070a16, air ? 0.56 : sun ? 0.55 : 0.95, true);
  if (building) {
    // The foundation is square. Carry its penumbra all the way out to the corners.
    for (let i = 0; i < 4; i++) {
      const r = size * 0.37;
      v.particles.ground.stamp(x + (i & 1 ? r : -r), y + (i & 2 ? r : -r), h + 0.035, size, 0x070a16, 0.46, true);
    }
  }
}

/** Lamps on the modelled light fixtures. Only our own factories signal an active production queue. */
export function beacon(v: View, fx: Fx, kind: BuildingKind, x: number, y: number, base: number, time: number, dt: number, active: boolean): void {
  const light = v.particles.add;
  const t = time * 0.001 + x * 0.13;
  const amber = 0xffa62b;
  switch (kind) {
    case "hq": {
      const pulse = Math.pow((Math.cos(4 * t) + 1) * 0.5, 8);
      light.stamp(x, y, base + 1.96, 0.54 + pulse * 0.44, amber, 0.55 + pulse * 0.45);
      light.stamp(x, y + 1.36, base + 0.18, 1.22, amber, 0.42, true);
      for (let i = 0; i < 4; i++) light.stamp(x + (i & 1 ? 1.05 : -1.05), y + (i & 2 ? 1.05 : -1.05), base + 0.94, 0.47, amber, 0.65);
      break;
    }
    case "airpad":
      light.stamp(x + 0.86, y - 0.86, base + 1.38, 0.4, amber, 0.57 + 0.35 * Math.sin(t * 4));
      for (let i = 0; i < 8; i++) {
        const a = (i + 0.5) * Math.PI / 4;
        const chase = 0.5 + 0.5 * Math.cos(a - t * (active ? 6 : 2.5));
        light.stamp(x + Math.cos(a) * 0.79, y + Math.sin(a) * 0.79, base + 0.19, 0.42, active ? 0x5cffff : amber, 0.22 + chase ** 4 * 0.78);
      }
      break;
    case "tech-lab":
      light.stamp(x, y, base + 1.14, 1.94, 0xff7412, 0.35 + 0.15 * Math.sin(t * 3));
      break;
    case "fab-plant":
      light.stamp(x + 0.62, y - 0.62, base + 1.45, 0.51, 0xff5c14, active ? 0.8 : 0.25);
      if (active && time % 200 < dt) fx.steam({ x: x + 0.62, y: y - 0.62, h: base + 1.47 });
      break;
    case "assembly-bay":
      if (active && time % 280 < dt) fx.weld({ x: x + Math.sin(t * 9) * 0.08, y: y + 0.2, h: base + 0.52 });
      break;
  }
}

// Attachment points in the model's own coordinates. The Wasp has a
// single pusher fan. The others have a pair of engines or lift fans.
type Mount = readonly [number, number, number];
const JETS: Partial<Record<UnitKind, Mount>> = {
  wasp: [0, 0.03, 0.29], raptor: [0.22, 0, 0.45], hornet: [0.35, -0.02, 0.26],
  scout: [0.14, 0, 0.18], lancer: [0.12, 0.19, 0.43]
};
const TREADS: Partial<Record<UnitKind, number>> = {
  stinger: 0.235, mastodon: 0.37, harvester: 0.24, mortar: 0.25
};
const JET_COLORS: Record<Faction, { trail: THREE.Color; nozzle: number }> = {
  blue: { trail: new THREE.Color(0x41baff), nozzle: 0x63ceff },
  red: { trail: new THREE.Color(0xff5327), nozzle: 0xff7635 },
  green: { trail: new THREE.Color(0x3be579), nozzle: 0x84ffa2 },
  purple: { trail: new THREE.Color(0xb06aff), nozzle: 0xcf9bff }
};
const pos = new THREE.Vector3();

/**
 * Leave the exhaust in world space as the hull banks away. Interpolate
 * between the actual nozzle positions and space by distance flown, so
 * tight turns curl and the trail stays unbroken on slower devices.
 */
export class Wake {
  private last = [new THREE.Vector3(), new THREE.Vector3()];
  private gap = [0, 0];
  private tracks = 0;
  private moving = false;
  private heat = 0;
  private scoopT = 0;

  /** Toss a hot nugget from the scoop over the cab into the cargo bed. */
  private mine(v: View, m: ModelInstance, dt: number): void {
    const pt = v.particles;
    pos.set(0, 0.16, -0.59).applyQuaternion(m.body.quaternion).multiplyScalar(m.root.scale.x).add(m.root.position);
    pt.add.stamp(pos.x, pos.z, pos.y, 0.56, 0xffb124, 0.81);
    this.scoopT -= dt;
    if (dt === 0 || this.scoopT > 0) return;
    this.scoopT = 120 + Math.random() * 140;
    const { x, y, z } = pos;
    pos.set((Math.random() - 0.5) * 0.3, 0.43, 0.16).applyQuaternion(m.body.quaternion).multiplyScalar(m.root.scale.x).add(m.root.position);
    const vx = (pos.x - x) / 0.48;
    const vz = (pos.z - z) / 0.48;
    const vy = (pos.y - y) / 0.48 + 3.36;
    pt.spawn({ x, y, z, vx, vy, vz, gravity: -14, life: 480, size0: 0.16, size1: 0.12, tex: TEX.chunk, r: 1, g: 0.42, b: 0.02, spin: 11, alpha1: 0.9 });
    pt.spawn({ x, y, z, vx, vy, vz, gravity: -14, life: 480, size0: 0.26, size1: 0.21, tex: TEX.glint, r: 1, g: 0.55, b: 0.04, spin: 6, alpha1: 0.67 }, true);
  }

  update(v: View, m: ModelInstance, u: Unit, face: number, moved: number, dt: number): void {
    const { kind, faction: side } = u;
    const mount = JETS[kind];
    const pt = v.particles;
    if (!mount) {
      const tread = TREADS[kind];
      if (kind === "harvester" && u.order.type === "harvest" && u.order.phase === "harvesting") {
        this.mine(v, m, dt);
      } else if (tread && kind !== "mortar") {
        const reach = m.root.scale.x * (kind === "stinger" ? 0.65 : 0.81);
        const x = m.root.position.x + Math.sin(face) * reach;
        const y = m.root.position.z - Math.cos(face) * reach;
        pt.add.stamp(x, y, v.terrain.surfaceAt(x, y) + 0.035, 1.33, 0xffcb77, 0.28, true, 0.82, -face);
      }
      if (!tread || dt === 0 || moved > 1) return;
      this.tracks += moved;
      const step = kind === "mastodon" ? 0.26 : 0.19;
      if (this.tracks < step) return;
      this.tracks %= step;
      if (pt.ground.count > pt.ground.cap * 0.8) return;
      const { x, z } = m.root.position;
      for (let sign = -1; sign <= 1; sign += 2) {
        const r = tread * m.root.scale.x * sign;
        const tx = x + Math.cos(face) * r;
        const ty = z + Math.sin(face) * r;
        const size = step * 2.8;
        pt.spawn({
          x: tx, y: v.terrain.surfaceAt(tx, ty) + 0.018, z: ty, tex: TEX.glow,
          flat: true, aspect: kind === "harvester" ? 0.35 : 0.55, rot: -face,
          size0: size, size1: size, life: 3900, alpha0: 0.4, r: 0.014, g: 0.009, b: 0.005
        });
      }
      return;
    }

    if (dt > 0) {
      const target = Math.min(1, moved * 500 / dt);
      this.heat += (target - this.heat) * (1 - Math.exp(-dt / 115));
    }
    const { trail: tint, nozzle } = JET_COLORS[side];
    const wide = mount[0] === 0;
    const step = wide ? 0.055 : 0.05;
    const running = moved > dt * 0.0004 && dt > 0 && moved < 1.4;
    const load = pt.add.count / pt.add.cap;
    for (let i = 0; i < (wide ? 1 : 2); i++) {
      const from = this.last[i]!;
      pos.set(i ? mount[0] : -mount[0], mount[1], mount[2]).applyQuaternion(m.body.quaternion)
        .multiplyScalar(m.root.scale.x).add(m.root.position);
      pt.add.stamp(pos.x, pos.z, pos.y, (wide ? 0.48 : 0.32) * (0.64 + this.heat * 0.58),
        nozzle, 0.48 + this.heat * 0.45);
      if (running && this.moving && load < 0.72) {
        const d = pos.distanceTo(from);
        let gap = this.gap[i]! + d;
        while (gap >= step && d > 0 && d < 1.8) {
          gap -= step;
          const k = gap / d;
          const size = wide ? 0.205 : 0.16;
          const p = pt.add.take();
          p.x = pos.x + (from.x - pos.x) * k;
          p.y = pos.y + (from.y - pos.y) * k;
          p.z = pos.z + (from.z - pos.z) * k;
          p.life = kind === "raptor" ? 610 : 450;
          p.tex = TEX.glow;
          p.size0 = size;
          p.size1 = size * 0.54;
          p.alpha0 = this.heat * 0.63;
          p.r = p.r1 = tint.r;
          p.g = p.g1 = tint.g;
          p.b = p.b1 = tint.b;
          p.fadeFast = true;
          pt.add.add(p);
        }
        this.gap[i] = gap % step;
      }
      from.copy(pos);
    }
    this.moving = running;
  }
}
