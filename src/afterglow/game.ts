import { sfx } from "../game/audio";
import { music } from "../game/music";
import { fullscreen } from "../ui/fullscreen";
import { mark, type Mark } from "../ui/marks";
import { BOSS_TIME, ESCORT_CHAIN, HZ, createRun, step, choose } from "./sim";
import type { Effect, Input, Upgrade } from "./types";
import { ArenaView } from "./view";
import "./game.css";

const MOD_MARKS: Record<string, Mark> = {
  arc: "arc", haste: "replay", forge: "target", ram: "dash", magnet: "magnet",
  siphon: "heal", pulse: "nova", hull: "shield", bloom: "nova"
};

const BEST = "battledrones.afterglow.best";
const score = new Intl.NumberFormat("en-US").format;
const clock = (s: number) => Math.floor(s/60) + ":" + String(Math.floor(s%60)).padStart(2,"0");
const freshSeed = () => Math.floor(Math.random() * 0x7fffffff);
const icon = (u: Upgrade) => mark(MOD_MARKS[u.id] ?? "arc");

function playFx(fx: Effect[], combo: number): void {
  for (const e of fx) {
    switch (e.kind) {
      case "fire": sfx.play("laser",.44,.94 + Math.random()*.12); break;
      case "chain": sfx.play("weld",.35,1.5); break;
      case "hit": sfx.play("clank",.26); break;
      case "dash": sfx.play("thrust",.9,1.2); break;
      case "nova": if (e.radius! > 4) { sfx.play("emp"); sfx.play("hammer",.7); } break;
      case "hurt": sfx.play("heavy",.85,.74); break;
      case "pickup": sfx.play("coin",.32,1 + Math.min(12,combo)*.055); break;
      case "kill": sfx.play(e.radius! > .7 ? "bigExplosion" : "explosion",.55,1.15); break;
      case "escort": sfx.play("uplink",.62,1.28); break;
      case "intercept": sfx.play("clank",.65,1.66); break;
      case "heal": sfx.play("heal",.4); break;
      case "blast": sfx.play("bomb",.65); break;
      case "boss": sfx.play("siren"); music.sting("bad"); break;
    }
  }
}

type Phase = "brief" | "active" | "pause" | "upgrade" | "result";

/** One arena per page, shared across runs. Only the fixed-step sim owns match time. */
export function launch(challenge?: { seed: number; score: number }): void {
  const host = document.getElementById("game")!;
  const view = new ArenaView(host);
  const hud = document.createElement("div");
  hud.className = "ag";
  hud.innerHTML = `
    <div class="ag-vitals">
      <div><strong>Hull</strong><span id="ag-hp"></span></div>
      <div class="ag-meter"><i></i></div>
      <div><strong id="ag-level"></strong><span id="ag-xp"></span></div>
      <div class="ag-meter xp"><i></i></div>
      <div class="ag-build"></div>
    </div>
    <div class="ag-objective"><strong>Boss inbound</strong><b></b><div class="ag-meter" hidden><i></i></div></div>
    <div class="ag-right"><div><b id="ag-score"></b><div id="ag-combo"></div></div>
      <button class="ag-pause" aria-label="Pause" title="Pause (P)">${mark("pause")}</button>
    </div>
    <div class="ag-alert" role="status" hidden></div>
    <div class="ag-stick" hidden><i></i></div>
    <div class="ag-steer">Drag to move<span>WASD / ↑ ← ↓ →</span></div>
    <div class="ag-abilities">
      <button class="ag-dash" title="Ram through enemies"><span>${mark("dash")}Dash<kbd>Space</kbd></span></button>
      <button class="ag-nova" title="Pulse clears nearby shots and targets"><span>${mark("nova")}Nova<kbd>E</kbd></span></button>
    </div>
    <div class="ag-modal"></div>`;
  document.getElementById("hud")!.appendChild(hud);
  // Only the modal replaces its children. Keep stable HUD nodes across frames.
  const nodes = new Map<string, HTMLElement>();
  const get = (sel: string) => {
    if (!nodes.has(sel)) nodes.set(sel, hud.querySelector<HTMLElement>(sel)!);
    return nodes.get(sel)!;
  };
  function label(sel: string, value: string): void {
    const node = get(sel);
    if (node.textContent !== value) node.textContent = value;
  }
  const modal = get(".ag-modal");
  const alert = get(".ag-alert");
  const stick = get(".ag-stick");
  const thumb = get(".ag-stick i");
  const buttons = {dash: get(".ag-dash"), nova: get(".ag-nova")};
  const objective = get(".ag-objective");
  let run = createRun(challenge?.seed ?? freshSeed());
  let phase: Phase = "brief";
  let best = 0;
  try { best = Number(localStorage.getItem(BEST)) || 0; } catch { /* session only */ }
  let alertUntil = 0;
  let finishAt = 0;
  let frameAt = performance.now(), debt = 0;
  const keys = new Set<string>();
  const input: Input = {x:0, y:0, dash:false, nova:false};
  let drag: {id:number; x:number; y:number} | null = null;

  function say(message: string, duration = 1.75): void {
    alert.textContent = message;
    alert.hidden = false;
    alertUntil = run.time + duration;
  }

  function refresh(): void {
    const p = run.pilot;
    const hp = p.hp/p.maxHp;
    label("#ag-hp", p.hp + " / " + p.maxHp);
    const hull = get(".ag-vitals .ag-meter i");
    hull.style.transform = `scaleX(${hp})`;
    hull.style.backgroundColor = hp < .3 ? "#ff624d" : "#54eac5";
    label("#ag-level", "Level " + p.level);
    label("#ag-xp", p.xp + " / " + p.nextXp + " XP");
    get(".xp i").style.transform = `scaleX(${Math.min(1,p.xp/p.nextXp)})`;
    label("#ag-score", score(run.score));
    label("#ag-combo", run.combo > 1 ? run.combo + " chain" : run.kills + " kills");
    const boss = run.enemies.find(e => e.kind === "goliath");
    label(".ag-objective strong", boss ? (boss.hp < boss.maxHp/2 ? "Enraged" : "Goliath") : run.result === "won" ? "Sector clear" : "Boss inbound");
    label(".ag-objective b", boss ? Math.ceil(boss.hp/boss.maxHp*100)+"%" : clock(Math.ceil(Math.max(0,BOSS_TIME-run.time))));
    objective.classList.toggle("danger",!!boss || run.time > BOSS_TIME-5);
    get(".ag-objective .ag-meter").hidden = !boss;
    if (boss) get(".ag-objective i").style.transform = `scaleX(${boss.hp/boss.maxHp})`;
    for (const id of ["dash","nova"] as const) {
      const button = buttons[id];
      button.style.setProperty("--fill", p[id]*360 + "deg");
      button.classList.toggle("ready",p[id] === 1);
      const name = id + (p[id] === 1 ? " ready" : " charging");
      if (button.getAttribute("aria-label") !== name) button.setAttribute("aria-label", name);
    }
    if (run.time >= alertUntil) alert.hidden = true;
    music.update({intensity: Math.min(1,.36 + run.enemies.length*.026 + .34*run.time/BOSS_TIME), alarm: hp < .28 || !!boss, paused: phase !== "active"});
  }

  function clearInput(): void {
    keys.clear();
    drag = null;
    stick.hidden = true;
    input.x = input.y = 0;
    input.dash = input.nova = false;
  }

  const hint = `<p>Drag or use <b>WASD</b> to move. Your Goliath fires automatically. Collect blue shards to level up.</p>
    <div class="ag-guide"><span>${mark("dash")}<b>Dash</b> to ram <kbd>Space</kbd></span>
    <span>${mark("nova")}<b>Nova</b> to clear the area <kbd>E</kbd></span></div>
    <p>Chain ${ESCORT_CHAIN} kills to earn a Scout. It intercepts one shot.</p>`;
  function show(next: Phase): void {
    const keepSteering = next === "upgrade" || (phase === "upgrade" && next === "active");
    phase = next;
    hud.dataset.phase = phase;
    modal.hidden = phase === "active";
    if (!keepSteering) clearInput();
    else input.dash = input.nova = false;
    debt = 0;
    frameAt = performance.now();
    if (phase === "active") {
      modal.replaceChildren();
      refresh();
      return;
    }
    let body = "";
    if (phase === "upgrade") {
      sfx.play("rank");
      body = `<small>Level ${run.pilot.level}</small><h2>Upgrade your Goliath</h2>
        <div class="ag-options">${run.choices.map((u,i) => `
          <button class="ag-option" data-pick="${i}">
            ${icon(u)}<span><b>${u.name}${run.mods[u.id] ? " ×" + (1+run.mods[u.id]) : ""}</b>${u.description}</span><kbd>${i+1}</kbd>
          </button>`).join("")}</div>`;
    } else if (phase === "result") {
      finishAt = performance.now() + 750;
      const won = run.result === "won";
      const record = run.score > best;
      if (record) {
        best = run.score;
        try { localStorage.setItem(BEST,String(best)); } catch { /* session only */ }
      }
      const ending = won ? "victory" : "defeat";
      if (!music.finale(ending)) sfx.play(ending);
      body = `<small>${record ? "New personal best" : "Best " + score(best)}</small><h2>${won ? "Goliath down" : "Hull breached"}</h2>
        <div class="ag-total">${score(run.score)}</div>
        <p>${run.kills} kills · ${run.bestCombo} best chain · ${clock(run.time)} survived</p>
        ${challenge ? `<p class="ag-target">${run.score > challenge.score ? "Challenge beaten" : "Score to beat"} · ${score(challenge.score)}</p>` : ""}
        <button class="ag-restart ag-primary">Retry this run</button>
        <div class="ag-more"><button class="ag-fresh">New seed</button><button class="ag-copy">Copy challenge link</button></div>`;
    } else {
      const start = phase === "brief";
      body = `<small>${start ? "Flight deck 07" : "Run paused"}${best ? " · Best " + score(best) : ""}</small>
        <h2>Afterglow</h2>
        ${challenge ? `<p class="ag-target">Score to beat · ${score(challenge.score)}</p>` : ""}
        <p>Survive ${BOSS_TIME} seconds, then destroy the red Goliath.</p>${hint}
        <button class="ag-primary ${start ? "ag-start" : "ag-resume"}">${mark("play")}${start ? "Launch" : "Resume"}</button>
        ${start ? "" : '<button class="ag-restart">Restart</button>'}`;
    }
    modal.innerHTML = `<section role="dialog" aria-modal="true">${body}
      <footer><button class="ag-menu">Main menu</button>
      <button class="ag-sound">${sfx.muted ? "Unmute" : "Mute"}</button></footer></section>`;
    refresh();
  }

  function start(seed = run.seed): void {
    if (challenge && phase === "brief") void fullscreen.enter();
    run = createRun(seed);
    alertUntil = 0;
    get(".ag-build").replaceChildren();
    get(".ag-steer").hidden = false;
    view.reset();
    sfx.unlock();
    sfx.play("rollout");
    music.play("battle","volcanic");
    show("active");
    view.draw(run,0,[]);
  }

  function pick(i: number): void {
    const u = run.choices[i];
    if (phase !== "upgrade" || !u) return;
    choose(run,i);
    get(".ag-build").insertAdjacentHTML("beforeend",`<span title="${u.name}">${icon(u)}</span>`);
    sfx.play("ready");
    show("active");
    say(u.name + " online",1.15);
  }

  modal.addEventListener("click", e => {
    const button = (e.target as HTMLElement).closest("button");
    if (!button) return;
    if (button.matches(".ag-start,.ag-restart")) start();
    if (button.matches(".ag-fresh")) {
      challenge = undefined;
      start(freshSeed());
    }
    if (button.matches(".ag-copy")) {
      const link = new URL(location.pathname, location.origin);
      link.hash = "afterglow=" + run.seed + "." + run.score;
      void navigator.clipboard?.writeText(link.href).then(() => button.textContent = "Link copied").catch(() => copyManually(link.href));
      if (!navigator.clipboard) copyManually(link.href);
    }
    if (button.matches(".ag-resume")) show("active");
    if (button.matches(".ag-menu")) fullscreen.reload();
    if (button.matches(".ag-option")) pick(Number(button.dataset.pick));
    if (button.matches(".ag-sound")) {
      sfx.setMuted(!sfx.muted);
      button.textContent = sfx.muted ? "Unmute" : "Mute";
    }
  });

  function copyManually(url: string): void {
    const button = modal.querySelector(".ag-copy");
    if (!button) return;
    const input = document.createElement("input");
    input.value = url;
    input.readOnly = true;
    input.setAttribute("aria-label","Challenge link");
    button.replaceWith(input);
    input.select();
  }

  const pause = () => {
    clearInput();
    if (phase === "active") show("pause");
  };
  get(".ag-pause").onclick = pause;
  window.addEventListener("blur",pause);
  document.addEventListener("visibilitychange",() => {
    music.setHidden(document.hidden);
    if (document.hidden) pause();
  });
  window.addEventListener("keydown", e => {
    if (e.target instanceof HTMLInputElement || e.repeat || e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.code === "KeyP" || e.code === "Escape") return phase === "pause" ? show("active") : pause();
    if (phase === "upgrade") {
      if (/^(Key[WASD]|Arrow.*)$/.test(e.code)) keys.add(e.code);
      return pick(Number(e.key)-1);
    }
    if (phase !== "active") {
      if (e.code === "Enter" && !(e.target instanceof HTMLButtonElement)) modal.querySelector<HTMLButtonElement>(".ag-primary")?.click();
      return;
    }
    if (e.code === "Space" || e.code.startsWith("Arrow")) e.preventDefault();
    keys.add(e.code);
    if (e.code === "Space") input.dash = true;
    if (e.code === "KeyE") input.nova = true;
  });
  window.addEventListener("keyup", e => keys.delete(e.code));
  for (const id of ["dash","nova"] as const) {
    buttons[id].onpointerdown = e => {
      e.preventDefault();
      if (phase === "active") input[id] = true;
    };
    buttons[id].onclick = e => { if (!e.detail && phase === "active") input[id] = true; };
  }
  host.addEventListener("pointerdown", e => {
    if (drag || phase !== "active") return;
    host.setPointerCapture(e.pointerId);
    drag = {id:e.pointerId,x:e.clientX,y:e.clientY};
    stick.hidden = false;
    stick.style.left = drag.x+"px";
    stick.style.top = drag.y+"px";
    thumb.style.transform = "";
  });
  host.addEventListener("pointermove", e => {
    if (!drag || drag.id !== e.pointerId) return;
    const x = e.clientX-drag.x, y = e.clientY-drag.y;
    const norm = Math.max(35,Math.hypot(x,y));
    input.x = x/norm;
    input.y = y/norm;
    thumb.style.transform = `translate(${input.x*35}px,${input.y*35}px)`;
  });
  const release = (e: PointerEvent) => {
    if (drag?.id !== e.pointerId) return;
    drag = null;
    input.x = input.y = 0;
    stick.hidden = true;
  };
  for (const event of ["pointerup","pointercancel","lostpointercapture"] as const) host.addEventListener(event,release);
  const down = (key:string, arrow:string) => Number(keys.has("Key"+key) || keys.has("Arrow"+arrow));

  function advance(n: number): void {
    if (phase !== "active" || !n) return;
    const effects: Effect[] = [];
    if (!drag) {
      input.x = down("D","Right") - down("A","Left");
      input.y = down("S","Down") - down("W","Up");
    }
    if (input.x || input.y) get(".ag-steer").hidden = true;
    let count = 0;
    while (count < n && !run.result && !run.choices.length) {
      effects.push(...step(run,input));
      count++;
      input.dash = input.nova = false;
      if (run.tick === 30*HZ || run.tick === 60*HZ) {
        say("Convoy inbound · Grab the gold core",2.5);
        sfx.play("inbound");
      }
      if (run.tick === BOSS_TIME*HZ) say("Red Goliath · Take it down",2);
    }
    if (effects.some(e => e.kind === "escort") && run.time >= alertUntil) say("Scout escort earned",1.2);
    playFx(effects,run.combo);
    view.draw(run,Math.min(.15,count/HZ),effects);
    if (run.result) show("result");
    else if (run.choices.length) show("upgrade");
    else refresh();
  }

  function frame(now: number): void {
    if (phase === "active") {
      debt += Math.max(0,Math.min(150,now-frameAt)) * HZ / 1000;
      const ticks = Math.floor(debt);
      debt -= ticks;
      advance(ticks);
    } else if (phase === "result" && now < finishAt) {
      // Let the final explosion dissipate without advancing the simulation.
      view.draw(run, Math.max(0, now - frameAt) / 1000, []);
    }
    frameAt = now;
    requestAnimationFrame(frame);
  }
  window.addEventListener("resize",() => { view.resize(); view.draw(run,0,[]); });
  if (import.meta.env.DEV) Object.assign(window,{ __afterglow: {get run() { return run; }, step: advance} });
  view.draw(run,0,[]);
  show("brief");
  requestAnimationFrame(frame);
}
