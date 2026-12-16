// Vue « Forme » : ce qu'on voit d'un composant quand on le pose. Un canvas quadrillé où l'on
// tire les quatre arêtes du rectangle et où l'on glisse les broches sur son bord.

import {
  type Footprint,
  pinPosition,
  type Side,
} from "./model";
import {
  type Component,
  footprint,
} from "./project";

const UNIT = 40;
const SVG = "http://www.w3.org/2000/svg";

type Drag =
  | { kind: "pin"; name: string }
  /** `start` : la forme au début du geste, d'où chaque pas est recalculé. */
  | { kind: "edge"; side: Side; x: number; y: number; start: Footprint; origin: { x: number; y: number } };

export function createShapeEditor(view: HTMLElement, host: { component: () => Component; changed: () => void }) {
  const svg = view.querySelector<SVGSVGElement>("svg")!;
  const emptyEl = view.querySelector<HTMLElement>("#no-pins")!;
  let drag: Drag | null = null;
  /** Coin haut-gauche du rectangle, en pixels. */
  let origin = { x: 0, y: 0 };
  let shown = "";

  function add(tag: string, attributes: Record<string, string | number>, text?: string) {
    const element = document.createElementNS(SVG, tag);
    for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, String(value));
    if (text !== undefined) element.textContent = text;
    svg.append(element);
    return element;
  }

  /** Les places possibles : le bord du rectangle, sans les coins. */
  function slots(w: number, h: number) {
    const all: { side: Side; offset: number }[] = [];
    for (let offset = 1; offset < w; offset++) all.push({ side: 0, offset }, { side: 2, offset });
    for (let offset = 1; offset < h; offset++) all.push({ side: 1, offset }, { side: 3, offset });
    return all;
  }

  const onScreen = (foot: Footprint, pin: { side: Side; offset: number }) => {
    const at = pinPosition(0, 0, foot, pin);
    return { x: origin.x + at.x * UNIT, y: origin.y + at.y * UNIT };
  };

  function grab(element: Element, make: (event: PointerEvent) => Drag) {
    element.addEventListener("pointerdown", (event) => {
      event.preventDefault();
      drag = make(event as PointerEvent);
    });
  }

  function render() {
    const component = host.component();
    const foot = footprint(component);
    emptyEl.hidden = foot.pins.length > 0;
    const { width, height } = svg.getBoundingClientRect();
    if (shown !== component.id) {
      // Centré sur l'axe de la barre d'outils ; en hauteur, calé sur le quadrillage.
      shown = component.id;
      const snap = (value: number) => Math.round(value / UNIT) * UNIT;
      origin = { x: Math.round((width - foot.w * UNIT) / 2), y: snap((height - foot.h * UNIT) / 2) };
    }
    svg.replaceChildren();

    let grid = "";
    // Le quadrillage suit la forme : ses lignes verticales passent par ses bords.
    for (let x = origin.x % UNIT; x <= width; x += UNIT) grid += `M${x} 0V${height}`;
    for (let y = 0; y <= height; y += UNIT) grid += `M0 ${y}H${width}`;
    add("path", { d: grid, class: "gridline" });

    const { x, y } = origin;
    const w = foot.w * UNIT;
    const h = foot.h * UNIT;
    add("rect", { x, y, width: w, height: h, class: "body" });
    add("text", { x: x + w / 2, y: y + h / 2, class: "title" }, foot.name);
    // Les quatre arêtes, dans l'ordre des côtés : haut, droite, bas, gauche.
    const edges = [
      [x, y, x + w, y],
      [x + w, y, x + w, y + h],
      [x, y + h, x + w, y + h],
      [x, y, x, y + h],
    ] as const;
    edges.forEach(([x1, y1, x2, y2], side) => {
      const edge = add("line", { x1, y1, x2, y2, class: `edge ${side % 2 ? "across" : "down"}`, "data-side": side });
      grab(edge, (event) => ({
        kind: "edge",
        side: side as Side,
        x: event.clientX,
        y: event.clientY,
        start: foot,
        origin: { ...origin },
      }));
    });
    for (const slot of slots(foot.w, foot.h)) {
      const at = onScreen(foot, slot);
      add("circle", { cx: at.x, cy: at.y, r: 3, class: "slot" });
    }
    for (const pin of foot.pins) {
      const at = onScreen(foot, pin);
      const [dx, dy, anchor] = (
        [
          [0, 20, "middle"],
          [-14, 0, "end"],
          [0, -20, "middle"],
          [14, 0, "start"],
        ] as const
      )[pin.side];
      add("text", { x: at.x + dx, y: at.y + dy, "text-anchor": anchor, class: "label" }, pin.name);
      const dot = add("circle", { cx: at.x, cy: at.y, r: 9, class: `pin ${pin.kind}` });
      grab(dot, () => ({ kind: "pin", name: pin.name }));
    }
  }

  const places = (foot: Footprint) =>
    Object.fromEntries(foot.pins.map(({ name, side, offset }) => [name, { side, offset }]));

  function movePin(name: string, clientX: number, clientY: number) {
    const component = host.component();
    const foot = footprint(component);
    const box = svg.getBoundingClientRect();
    const distance = (slot: { side: Side; offset: number }) => {
      const at = onScreen(foot, slot);
      return Math.hypot(at.x - (clientX - box.left), at.y - (clientY - box.top));
    };
    const best = slots(foot.w, foot.h).sort((a, b) => distance(a) - distance(b))[0]!;
    if (foot.pins.some((pin) => pin.side === best.side && pin.offset === best.offset)) return;
    // On fige toutes les places actuelles : déplacer une broche ne doit pas bousculer les autres.
    component.shape.pins = { ...places(foot), [name]: best };
    host.changed();
    render();
  }

  function moveEdge(edge: Extract<Drag, { kind: "edge" }>, clientX: number, clientY: number) {
    const { side, start } = edge;
    const across = side % 2 === 1; // arête gauche ou droite : on change la largeur
    const first = side === 0 || side === 3; // arête haute ou gauche : le coin d'origine suit
    const size = across ? start.w : start.h;
    let steps = Math.round((across ? clientX - edge.x : clientY - edge.y) / UNIT);
    steps = first ? Math.min(steps, size - 2) : Math.max(steps, 2 - size);
    origin = { ...edge.origin };
    if (first) origin[across ? "x" : "y"] += steps * UNIT;

    const pins = places(start);
    // Tirer l'arête haute ou gauche : les broches des côtés perpendiculaires restent où elles sont.
    if (first) {
      for (const pin of start.pins) {
        if ((pin.side % 2 === 1) !== across) pins[pin.name] = { side: pin.side, offset: pin.offset - steps };
      }
    }
    host.component().shape = { w: start.w, h: start.h, [across ? "w" : "h"]: size + (first ? -steps : steps), pins };
    host.changed();
    render();
  }

  window.addEventListener("pointermove", (event) => {
    if (drag?.kind === "pin") movePin(drag.name, event.clientX, event.clientY);
    else if (drag) moveEdge(drag, event.clientX, event.clientY);
  });
  window.addEventListener("pointerup", () => (drag = null));
  window.addEventListener("resize", () => {
    if (!view.hidden) render();
  });

  view.querySelector("#reset-shape")!.addEventListener("click", () => {
    host.component().shape = { pins: {} };
    host.changed();
    render();
  });

  return { render };
}
