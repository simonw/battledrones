import * as THREE from "three";
import { GoliathRig } from "../game/three/goliath";
import { clearOfFog, setVariant } from "../game/three/materials";
import { instance, unitDef, unitScale, type ModelInstance } from "../game/three/models";
import { Particles, TEX } from "../game/three/particles";
import { ARENA_RADIUS, escortPosition, MAX_ESCORTS } from "./sim";
import { buildDeck } from "./deck";
import type { Effect, Enemy, EnemyKind, Point, Run } from "./types";

const TAU = Math.PI * 2;
const PITCH = 56 * Math.PI / 180;
const VERTICAL = Math.sin(PITCH), HEIGHT = Math.cos(PITCH);
const altitude = (k?: EnemyKind) => k === "wasp" ? .85 : k === "goliath" ? 1.65 : .38;
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const yaw = (angle: number) => -angle - Math.PI / 2;

interface Model {
  root: THREE.Group;
  rig?: GoliathRig;
  vehicle?: ModelInstance;
  hp: number;
  flash: number;
}

interface Trace extends Effect {
  age: number;
  life: number;
  h: number;
}

function pose(rig: GoliathRig, dt: number, speed: number, angle: number, aim: number, dashing: boolean): void {
  rig.root.rotation.y += wrap(yaw(angle) - rig.root.rotation.y) * (1 - Math.exp(-dt * 19));
  rig.update({
    dt: dt * 1000, speed: Math.min(speed, 3), yaw: wrap(yaw(aim) - rig.root.rotation.y),
    lower: 0, spikes: 0, unfold: 0, pitch: dashing ? -.32 : 0, droop: 0, pods: 0,
    eye: 1, hang: dashing ? .35 : 0, crane: 0, look: 0, ground: () => 0
  });
}

/** An orthographic chase camera. The deck, reticles and HUD use one projection. */
export class ArenaView {
  private scene = new THREE.Scene();
  private camera = new THREE.OrthographicCamera(-1, 1, 1, -1, .1, 100);
  private renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
  private particles = new Particles();
  private hero = new GoliathRig("blue");
  private escorts = Array.from({ length: MAX_ESCORTS }, () => instance(unitDef("scout", "blue"), false));
  private models = new Map<number, Model>();
  private traces: Trace[] = [];
  private surface = buildDeck(this.scene);
  private canvas = document.createElement("canvas");
  private g = this.canvas.getContext("2d")!;
  private reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  private width = 1;
  private height = 1;
  private scale = 1;
  private cx = 0;
  private cy = 0;
  private focus = { x: 0, y: 0 };
  private kick = 0;
  private pain = 0;
  private gun = 0;
  private ratio = 1;
  private slow = 0;
  private light = new THREE.PointLight(0x75deff, 0, 6, 1.2);

  constructor(host: HTMLElement) {
    const r = this.renderer;
    r.toneMapping = THREE.NeutralToneMapping;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap;
    const sun = new THREE.DirectionalLight(0xffdbbb, 3.4);
    sun.position.set(-13, 19, -14);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    Object.assign(sun.shadow.camera, { left: -21, right: 21, top: 21, bottom: -21, near: .1, far: 64 });
    sun.shadow.camera.updateProjectionMatrix();
    sun.shadow.bias = -.00035;
    sun.shadow.normalBias = .035;
    const rim = new THREE.DirectionalLight(0x6fa7ff, 1.9);
    rim.position.set(4, 2, 0);
    this.scene.add(sun, rim, this.light, new THREE.HemisphereLight(0xc5daff, 0xf07462, 1.65));
    const hero = this.hero;
    hero.root.scale.setScalar(.88);
    clearOfFog(hero.root);
    hero.onStep = (_, foot) => this.particles.emit({
      tex: TEX.smoke, tints: [0xbcdbff], alpha: [.24, 0], size: [.23, .45], grow: [2, 3], life: [180, 320]
    }, foot.x, foot.z, .08, 2);
    for (const {root} of this.escorts) {
      root.scale.setScalar(unitScale("scout") * .8);
      clearOfFog(root);
      this.scene.add(root);
    }
    this.scene.add(hero.root, this.particles.group);
    host.replaceChildren(r.domElement, this.canvas);
    this.resize();
  }

  resize(): void {
    const w = this.width = window.innerWidth;
    const h = this.height = window.innerHeight;
    const dpr = Math.min(2, devicePixelRatio);
    this.canvas.width = w * dpr;
    this.canvas.height = h * dpr;
    this.g.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.ratio = Math.min(1.7, dpr, Math.sqrt(2200000 / (w*h)));
    this.renderer.setPixelRatio(this.ratio);
    this.renderer.setSize(w, h, false);
    this.scale = Math.max(w / 44, Math.min(w / 14, h / 15));
    const x = w / this.scale / 2, y = h / this.scale / 2;
    Object.assign(this.camera, { left: -x, right: x, top: y, bottom: -y });
    this.camera.updateProjectionMatrix();
  }

  reset(): void {
    this.focus = {x: 0, y: 0};
    this.hero.root.position.set(0,0,0);
    this.hero.root.rotation.y = 0;
    this.kick = this.pain = this.light.intensity = 0;
    this.traces.length = 0;
    this.particles.clear();
    for (const m of this.models.values()) this.scene.remove(m.root);
    this.models.clear();
  }

  private project(p: Point, h = 0): Point {
    return {
      x: this.width / 2 + (p.x - this.cx) * this.scale,
      y: this.height / 2 + ((p.y - this.cy) * VERTICAL - h * HEIGHT) * this.scale
    };
  }

  private moveCamera(p: Point, dt: number): void {
    const follow = this.reduced ? 1 : 1 - Math.exp(-dt * 11);
    // Ease toward the centre near the edge so the arena still fills the view.
    const rim = THREE.MathUtils.smoothstep(Math.hypot(p.x,p.y), ARENA_RADIUS*.46, ARENA_RADIUS);
    const bias = Math.min(4,this.width/this.scale*.18) * rim / ARENA_RADIUS;
    this.focus.x += (p.x * (1-bias) - this.focus.x) * follow;
    this.focus.y += (p.y * (1-bias) - this.focus.y) * follow;
    // Keep a dash toward the rim in frame even on narrow viewports.
    const limit = this.width / this.scale * .31;
    this.focus.x = THREE.MathUtils.clamp(this.focus.x, p.x - limit, p.x + limit);
    const shake = this.reduced ? 0 : this.kick;
    const x = this.cx = this.focus.x + Math.sin(83 * this.kick) * shake;
    const y = this.cy = this.focus.y + Math.cos(61 * this.kick) * shake - .65;
    this.camera.position.set(x, 42 * VERTICAL, y + 42 * HEIGHT);
    this.camera.lookAt(x, 0, y);
  }

  private makeModel(e: Enemy): Model {
    const rig = e.kind === "goliath" ? new GoliathRig("red") : undefined;
    const vehicle = rig ? undefined : instance(unitDef(e.kind, "red"));
    const root = rig?.root ?? vehicle!.root;
    root.scale.setScalar(rig ? 1.27 : unitScale(e.kind) * 1.12);
    root.position.set(e.x,0,e.y);
    root.rotation.y = yaw(e.angle);
    clearOfFog(root);
    this.scene.add(root);
    return { root, rig, vehicle, hp: e.maxHp, flash: 0 };
  }

  private units(r: Run, dt: number): void {
    const p = r.pilot, dash = p.dashTime > 0, hero = this.hero;
    const speed = (pos: THREE.Vector3, to: Point) => dt ? Math.hypot(pos.x-to.x,pos.z-to.y) / dt : 0;
    pose(hero, dt, speed(hero.root.position,p), p.angle, p.aim, dash);
    hero.root.position.set(p.x, dash ? .21 : 0, p.y);
    const fx = this.particles;
    fx.ground.stamp(p.x,p.y,.02,3.8,0x010816,.97,true);
    fx.add.stamp(p.x,p.y,.03,4.2,0x209eff,dash ? .85 : .32,true);
    if (dash && dt) {
      fx.emit({tex: TEX.glow, additive: true, life: [170,330], size: [.8,1.5], tints: [0x34dfff,0x74abff], spread: .44},p.x,p.y,.6,7);
    }
    this.escorts.forEach(({root, rotors}, i) => {
      root.visible = i < r.escorts;
      if (!root.visible) return;
      const pt = escortPosition(r,i);
      root.position.set(pt.x,1.04,pt.y);
      root.rotation.set(0,-r.time*2.5-Math.PI*(i+1),-.21);
      for (const rotor of rotors) rotor.obj.rotation[rotor.axis] += rotor.speed * dt;
      fx.add.stamp(pt.x,pt.y,1.02,1.4,0x228eff,.66);
      if (dt) fx.emit({tex:TEX.glow,additive:true,life:[115,185],size:[.24,.33],tints:[0x6afcff]},pt.x,pt.y,1);
    });
    const alive = new Set<number>();
    for (const e of r.enemies) {
      alive.add(e.id);
      let m = this.models.get(e.id);
      if (!m) this.models.set(e.id, m = this.makeModel(e));
      const {root, rig, vehicle} = m;
      if (rig) pose(rig,dt,speed(root.position,e),e.angle,e.angle,false);
      const air = e.kind === "wasp";
      const h = air ? .72 + .11 * Math.sin(r.time*6 + e.id) : 0;
      root.position.set(e.x,h,e.y);
      if (vehicle) {
        root.rotation.y = yaw(e.angle);
        for (const rotor of vehicle.rotors) rotor.obj.rotation[rotor.axis] += rotor.speed * dt;
        if (air) {
          vehicle.body.rotation.x = -.12;
          vehicle.body.rotation.z = Math.cos(r.time * 4 + e.id) * .16;
          for (const s of [-1,1]) {
            const a = e.angle + s * .49;
            fx.add.stamp(e.x - Math.cos(a)*.43,e.y - Math.sin(a)*.43,h+.14,.46,0xff5128,.92);
          }
        }
      }
      if (!rig && e.hp < m.hp) {
        m.flash = .075;
        m.hp = e.hp;
        setVariant(root, "flash");
      } else if (m.flash > 0 && (m.flash -= dt) <= 0) setVariant(root, "normal");
      fx.ground.stamp(e.x,e.y,.02,e.radius*4.7,0x040714,air ? .65 : .96,true);
      if (rig || e.kind === "mastodon") fx.add.stamp(e.x,e.y,.03,e.radius*5,0xff481d,.38,true);
    }
    for (const [id,m] of this.models) if (!alive.has(id)) {
      this.scene.remove(m.root);
      this.models.delete(id);
    }
  }

  private effect(e: Effect): void {
    const fx = this.particles;
    const { x, y, kind } = e;
    const h = altitude(e.sourceKind);
    if (kind === "intercept" || kind === "escort") {
      fx.emit({tex:TEX.spark, additive:true, life:[150,420], speed:[1,6], up:[0,2], streak:.05,
        size:[.09,.18],tints:[0x9effff,0x3589ff]},x,y,1,16);
      if (e.to) this.traces.push({...e, h:1, age:0, life:.2});
    }
    if (kind === "chain" || kind === "fire") {
      if (kind === "fire") {
        const gun = this.gun++ % 2 ? "cannonL" : "cannonR";
        const at = this.hero.muzzle(gun,new THREE.Vector3());
        this.hero.kick(gun);
        this.traces.push({...e, x: at.x, y: at.z, h: at.y, age: 0, life: .115});
        fx.emit({tex: TEX.flare, additive: true, life:[88,122],size:[1.1,1.35],tints:[0x89eeff]},at.x,at.z,at.y);
      } else this.traces.push({...e, h, age: 0, life: .18});
    }
    if (kind === "hit" || kind === "kill" || kind === "blast" || kind === "boss") {
      const big = kind === "blast" || kind === "boss" || e.sourceKind === "goliath";
      const k = kind === "hit" ? .46 : big ? 2.25 : 1;
      fx.emit({tex: TEX.spark, additive: true, life:[170,450], speed:[4,11], up:[.4,4],gravity:-13, drag:.05, streak:.062,
        size:[.06,.19],tints:[0xffe9a8,0xff8233],end:0xff401c},x,y,h,Math.ceil(k*15));
      fx.emit({tex:TEX.fire, additive:true, life:[110,240], size:[k,k*1.9], grow:[1.4,1.9], tints:[0xfff2b4,0xffb54c],
        end:0xef2d06,up:[.2,2],spin:2},x,y,h,3);
      if (kind !== "hit") {
        fx.emit({tex:TEX.scorch, flat:true, life:[4000,7000], size:[k*1.5,k*2], alpha:[.82,0],tints:[0x0d1017]},x,y,.01);
        fx.emit({tex:TEX.chunk, life:[300,570], size:[.08,.23], speed:[1,4], up:[1,4],gravity:-16,spin:16,tints:[0xe86b31,0x526377]},x,y,h,10);
        fx.emit({tex:TEX.puff, life:[530,980], size:[.6,.9], grow:[1.55,2.1], alpha:[.65,0],up:[.2,1.7],
          tints:[0x423b49],spread:.46},x,y,h,4);
        this.traces.push({...e, age: 0, life: .69, h});
        this.kick = Math.max(this.kick,big ? .22 : .044);
      }
    }
    if (kind === "nova" || kind === "dash" || kind === "hurt") {
      const nova = kind === "nova", hurt = kind === "hurt", major = !nova || e.radius! > 4;
      if (hurt) this.pain = .43;
      if (major) {
        this.kick = nova ? .31 : .2;
        this.light.position.set(x,1.6,y);
        this.light.color.setHex(hurt ? 0xff3a1a : 0x53ceff);
        this.light.intensity = nova ? 46 : 18;
      }
      fx.emit({tex:TEX.spark, additive:true, life:[200,480], size:[.08,.17],up:[.1,2],speed:[4,major ? 19 : 6],drag:.13,streak:.09,
        tints: hurt ? [0xff8a36] : [0x8feaff,0x6c9cff]},x,y,.59,major ? 42 : 10);
      if (nova) this.traces.push({...e,h:0,age:0,life:major ? .51 : .31});
    }
    if (kind === "pickup" || kind === "heal") {
      fx.emit({ tex:TEX.glow,additive:true,size:[.14,.32],up:[1,4],life:[200,450],spread:.5,
        tints:[kind === "heal" ? 0x31ff93 : 0x53e7ff]},x,y,.5,7);
    }
  }

  private ring(p: Point, radius: number, color: string, line: number, fill?: string): void {
    const {x,y} = this.project(p);
    const g = this.g;
    g.beginPath();
    g.ellipse(x, y, radius*this.scale, radius*this.scale*VERTICAL, 0, 0, TAU);
    if (fill) { g.fillStyle = fill; g.fill(); }
    g.strokeStyle = color;
    g.lineWidth = line;
    g.stroke();
  }

  /** Readability pass. Match the position of every mark to its object, including during shake. */
  private overlay(r: Run): void {
    const { g, width: w, height: h, scale } = this;
    const p = r.pilot;
    g.clearRect(0,0,w,h);
    for (const a of r.warnings) {
      const k = a.remaining / a.duration;
      this.ring(a,a.radius,"#ff6a50",2.5,`rgba(255,40,8,${.08 + .2 * (1-k)})`);
      this.ring(a,k*a.radius,"#ffbc84",1.6);
    }
    for (const e of r.enemies) {
      const point = this.project(e);
      const boss = e.kind === "goliath";
      const heavy = boss || e.kind === "mastodon";
      if (point.x < 4 || point.x > w-4 || point.y < 4 || point.y > h-4) {
        const angle = Math.atan2(point.y - h/2,point.x - w/2);
        g.save();
        g.translate(THREE.MathUtils.clamp(point.x,18,w-18),THREE.MathUtils.clamp(point.y,74,h-28));
        g.rotate(angle);
        g.fillStyle = heavy ? "#ffce57" : "#ff7660ba";
        if (heavy) g.scale(1.65,1.65);
        g.beginPath();
        g.moveTo(7,0);
        g.lineTo(-5,5);
        g.lineTo(-5,-5);
        g.fill();
        g.restore();
      } else if (heavy || e.hp < e.maxHp) {
        const {x,y} = this.project(e,boss ? 3.9 : e.kind === "mastodon" ? 2.25 : 1.44);
        const len = Math.max(20,scale*e.radius*1.8);
        g.fillStyle = "#130d1bdb";
        g.fillRect(x-len/2-1,y-1,len+2,5);
        g.fillStyle = heavy ? "#ffad46" : "#ff6255";
        g.fillRect(x-len/2,y,len*e.hp/e.maxHp,3);
      }
    }
    // The arrow stays on the ground-facing side even while the torso tracks a different target.
    g.setLineDash([scale*.49,scale*.11]);
    this.ring(p,.98,p.dash === 1 ? "#93f7ff" : "#8fbfffaa",2);
    g.setLineDash([]);
    const here = this.project(p);
    g.save();
    g.translate(here.x,here.y);
    g.scale(scale,scale*VERTICAL);
    g.rotate(p.angle);
    if (Math.sin(p.angle) < 0) g.translate(-.95*Math.sin(p.angle),0);
    g.beginPath();
    g.moveTo(1.48,0);
    g.lineTo(1.08,-.21);
    g.lineTo(1.08,.21);
    g.fillStyle = "#a5faff";
    g.fill();
    g.restore();

    for (const shard of r.shards) {
      const {x,y} = this.project(shard,.31+.09*Math.sin(r.time*6+shard.id));
      const gold = shard.value === 5;
      const d = Math.max(4.5, scale*(gold ? .34 : .15));
      g.save();
      g.translate(x,y);
      g.scale(d,d);
      g.beginPath();
      g.moveTo(0,-1.25);
      g.lineTo(.82,0);
      g.lineTo(0,1.25);
      g.lineTo(-.82,0);
      g.closePath();
      g.fillStyle = gold ? "#ffb320" : "#2ce4ea";
      g.fill();
      g.strokeStyle = "#f2ffff";
      g.lineWidth = .15;
      g.stroke();
      g.fillStyle = "#ffffffa8";
      g.beginPath();
      g.moveTo(0,-1.25);
      g.lineTo(.82,0);
      g.lineTo(-.82,0);
      g.fill();
      g.restore();
    }

    for (const t of this.traces) {
      const k = t.age / t.life;
      const {x,y} = this.project(t,t.h);
      if (t.to) {
        const end = this.project(t.to,altitude(t.targetKind));
        g.globalAlpha = 1-k;
        g.beginPath();
        g.moveTo(x,y);
        if (t.kind === "chain") {
          for (let j=1; j<8; j++) g.lineTo(x+(end.x-x)*j/8, y+(end.y-y)*j/8 + Math.sin(j*8 + k)*scale*.18);
        }
        g.lineTo(end.x,end.y);
        g.lineWidth = 6;
        g.strokeStyle = t.kind === "chain" ? "#b562ffb0" : "#13caffad";
        g.stroke();
        g.lineWidth = 2;
        g.strokeStyle = "#fff";
        g.stroke();
      } else if (t.kind === "nova") {
        const radius = t.radius! * (1 - (1-k)**3);
        g.globalAlpha = 1-k;
        this.ring(t,radius,"#38cbff70",scale*.45,"#118df137");
        this.ring(t,radius,"#baffff",scale*.086);
        this.ring(t,radius*.82,"#67ebff",1.6);
      } else if (t.points) {
        g.globalAlpha = Math.min(1,(1-k)*3);
        g.textAlign = "center";
        g.font = `700 ${Math.max(15,Math.min(24,scale*.41))}px "Barlow Condensed",sans-serif`;
        g.lineWidth = 3;
        g.strokeStyle = "#1a1120";
        g.fillStyle = "#ffe9a1";
        const y1 = y - scale*(.6+1.25*k);
        g.strokeText("+"+t.points,x,y1);
        g.fillText("+"+t.points,x,y1);
      }
      g.globalAlpha = 1;
    }

    for (const s of r.shots) {
      const {x,y} = this.project(s,.18);
      const radius = Math.max(6,s.radius*scale);
      g.strokeStyle = "#ff4f34";
      g.lineWidth = radius*.58;
      g.beginPath();
      g.arc(x,y,radius*.8,0,TAU);
      g.stroke();
      g.fillStyle = "#fff0a1";
      g.fill();
    }
    if (this.pain) {
      const vignette = g.createRadialGradient(w/2,h/2,h*.15,w/2,h/2,Math.hypot(w,h)/2);
      vignette.addColorStop(0,"#ff271000");
      vignette.addColorStop(1,`rgba(255,40,0,${1.55*this.pain})`);
      g.fillStyle = vignette;
      g.fillRect(0,0,w,h);
    }
  }

  draw(r: Run, dt: number, effects: Effect[]): void {
    if (dt > .036) this.slow++;
    else this.slow = Math.max(0,this.slow-1);
    if (this.slow > 24 && this.ratio > .72) {
      this.ratio = Math.max(.72, this.ratio * .8);
      this.renderer.setPixelRatio(this.ratio);
      this.slow = 0;
    }
    this.pain = Math.max(0,this.pain-dt);
    this.kick *= Math.exp(-dt*10);
    this.light.intensity *= Math.exp(-dt*9);
    this.traces = this.traces.filter(t => (t.age += dt) < t.life);
    this.surface(r.time);
    this.units(r,dt);
    for (const e of effects) this.effect(e);
    this.moveCamera(r.pilot,dt);
    if (Math.hypot(r.pilot.x,r.pilot.y) > 8 && dt > 0 && !this.reduced) {
      for (let i = 0; i < 3; i++) {
        const a = Math.atan2(r.pilot.y,r.pilot.x) + Math.random()*1.6-.8;
        const x = (ARENA_RADIUS + Math.random()*7)*Math.cos(a);
        const y = (ARENA_RADIUS + Math.random()*7)*Math.sin(a);
        this.particles.emit({tex:TEX.spark,additive:true,life:[900,2100],up:[1,3],speed:[.25,1],size:[.06,.14],
          tints:[0xffdf72],end:0xff5904,streak:.07},x,y,-1.5);
      }
    }
    for (const s of r.shards) this.particles.add.stamp(s.x,s.y,.21,s.value === 5 ? 2.7 : 1.25,s.value === 5 ? 0xffb816 : 0x11e7fb,.65);
    for (const s of r.shots) this.particles.add.stamp(s.x,s.y,.23,1.6,0xff4b22,.9);
    this.particles.update(dt*1000);
    this.renderer.render(this.scene,this.camera);
    this.overlay(r);
  }
}
