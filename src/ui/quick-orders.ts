import { PLAYER, isRooted, type Controller } from "../game/controller";
import { quickOrders, type QuickOrder } from "../game/quick-orders";
import { sfx } from "../game/audio";
import { mark } from "./marks";

const colors = { relay: "#8eddff", raid: "#ff8971", rescue: "#ffad68", home: "#a5edc7", drop: "#f5d87d", salvage: "#e4b8ff" };

/**
 * Pin an order to its destination while the player decides. Recheck on click:
 * the crate might have gone or the target disappeared into fog. Never silently
 * substitute another objective across the map.
 */
export function mountOrders(row: HTMLElement, ctrl: Controller, notice: (s: string, at?: QuickOrder) => void) {
  const toggle = document.createElement("button");
  toggle.className = "orders-toggle";
  toggle.title = "Quick orders (O)";
  toggle.dataset.edgeAvoid = "";
  toggle.innerHTML = `${mark("target")}Orders`;
  toggle.hidden = true;
  const list = document.createElement("div");
  list.className = "orders-list";
  list.dataset.edgeAvoid = "";
  list.hidden = true;
  row.append(toggle,list);
  let shown: QuickOrder[] = [];
  let selection = ctrl.selectedUnits;
  function close(): void {
    list.hidden = true;
    shown = [];
    toggle.setAttribute("aria-expanded","false");
  }
  function available(): QuickOrder[] {
    const ahead = ctrl.ahead();
    const marching = new Set<number>();
    const lifting = ctrl.liftMembers();
    for (const id of ctrl.selectedUnits) {
      const u = ctrl.world.units.get(id);
      if (!u || lifting.has(id)) continue;
      const pending = ahead.unit(u);
      if (!isRooted(pending) && pending.order.type !== "board") marching.add(id);
    }
    return quickOrders(ctrl.world,PLAYER,marching);
  }
  function send(i: number): void {
    const offer = shown[i];
    if (!offer) return;
    close();
    if (selection !== ctrl.selectedUnits || ctrl.paused || ctrl.locked || ctrl.world.winner || ctrl.placing) return;
    const current = available().find(o => o.id === offer.id && o.label === offer.label && Math.hypot(o.x-offer.x,o.y-offer.y) < 2.5);
    if (!current) {
      sfx.play("deny");
      notice("Target changed. Check orders again.");
      return;
    }
    ctrl.enqueue(current.command);
    ctrl.forceMove = false;
    ctrl.lastFeedback = { kind: current.id === "raid" ? "attack" : "move", x: current.x, y: current.y };
    notice(current.label + "  ›",current);
  }

  function open(): void {
    if (!list.hidden) return close();
    selection = ctrl.selectedUnits;
    shown = available();
    if (!shown.length) return notice("No reachable objectives for these units.");
    toggle.setAttribute("aria-expanded","true");
    list.replaceChildren();
    shown.forEach((order, i) => {
      const btn = document.createElement("button");
      btn.style.setProperty("--pin",colors[order.id]);
      const count = order.command.unitIds.length;
      btn.innerHTML = `<b>${i+1}</b><span>${order.label}<small>${order.detail}</small></span><em>×${count}</em>`;
      btn.onclick = () => send(i);
      list.appendChild(btn);
    });
    sfx.play("click",.5);
    list.hidden = false;
  }
  toggle.onclick = open;
  const dismiss = (e: PointerEvent) => {
    if (!list.hidden && !row.contains(e.target as Node)) close();
  };
  const key = (e: KeyboardEvent) => {
    if (toggle.hidden || ctrl.paused || e.repeat || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    if (e.code === "KeyO") open();
    else if (!list.hidden && e.code === "Escape") close();
    else if (!list.hidden && /^Digit[1-6]$/.test(e.code)) send(Number(e.code[5])-1);
    else return;
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  window.addEventListener("keydown",key,true);
  window.addEventListener("pointerdown",dismiss,true);

  return {
    update(enabled: boolean) {
      if (toggle.hidden === enabled) toggle.hidden = !enabled;
      if (shown.length && (!enabled || selection !== ctrl.selectedUnits)) close();
    },
    pins(ctx: CanvasRenderingContext2D, scale: number) {
      if (!shown.length) return;
      ctx.save();
      ctx.font = "bold 24px sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      shown.forEach((o,i) => {
        const limit = (n: number) => Math.max(15,Math.min(ctx.canvas.width-15,n*scale));
        const x = limit(o.x), y = limit(o.y);
        ctx.beginPath();
        ctx.arc(x,y,14,0,Math.PI*2);
        ctx.strokeStyle = "#081528";
        ctx.lineWidth = 4;
        ctx.stroke();
        ctx.fillStyle = colors[o.id];
        ctx.fill();
        ctx.fillStyle = "#081528";
        ctx.fillText(String(i+1),x,y+1);
      });
      ctx.restore();
    },
    destroy() {
      window.removeEventListener("keydown",key,true);
      window.removeEventListener("pointerdown",dismiss,true);
    }
  };
}
