// Chemins sur le quadrillage : le tracé à angle droit et le déplacement qui emmène ses pistes.

import {
  Circuit,
  DX,
  DY,
  SIDES,
  type Comp,
  type Selection,
  type Side,
  edgeKey,
  emptySelection,
  isTransistor,
  opposite,
  parseVertex,
  pinPosition,
  pinSides,
  vertexKey,
  wireEnds,
} from "./model";

export type Vertex = { x: number; y: number };
/** L'axe par lequel on préfère partir : horizontal ou vertical. */
export type Axis = "h" | "v";

/** Coût d'une case, d'un virage, et d'un départ sur l'autre axe que celui demandé. */
const STEP = 100;
const BEND = 50;
const WRONG_AXIS = 1;
/** Cases autour des extrémités et des blocs où un contournement peut passer. */
const MARGIN = 4;
const STATES_MAX = 400_000;

const axisOf = (side: Side): Axis => (side % 2 === 1 ? "h" : "v");

/** Côtés imposés : celui par lequel la piste quitte le départ, celui par lequel elle touche l'arrivée. */
export interface Ends {
  leave?: Side;
  enter?: Side;
}

/**
 * Le chemin le plus court, puis le moins coudé, de `from` à `to`, qui ne crée aucun contact
 * en route : il ne reprend aucune piste, ne passe par aucun bloc, broche ou point, et ne croise
 * une piste que tout droit. Null s'il n'y en a pas.
 */
export function route(
  circuit: Circuit,
  from: Vertex,
  to: Vertex,
  axis: Axis = "h",
  reserved = new Set<string>(),
  ends: Ends = {},
): Vertex[] | null {
  if (from.x === to.x && from.y === to.y) return ends.leave === undefined ? [from] : null;
  for (const end of [from, to]) {
    if (isTransistor(circuit.comps.get(vertexKey(end.x, end.y)))) return null;
  }

  let [left, top, right, bottom] = [Math.min(from.x, to.x), Math.min(from.y, to.y), Math.max(from.x, to.x), Math.max(from.y, to.y)];
  for (const [key, comp] of circuit.comps) {
    const at = parseVertex(key);
    left = Math.min(left, at.x - 1);
    top = Math.min(top, at.y - 1);
    right = Math.max(right, at.x + (comp.foot?.w ?? 1));
    bottom = Math.max(bottom, at.y + (comp.foot?.h ?? 1));
  }
  left -= MARGIN;
  top -= MARGIN;
  right += MARGIN;
  bottom += MARGIN;

  // Les cases couvertes par un composant, relevées une fois : la recherche les interroge sans cesse.
  const covered = new Set<string>();
  for (const [key, comp] of circuit.comps) {
    if (!comp.foot) continue;
    const at = parseVertex(key);
    for (let x = at.x; x <= at.x + comp.foot.w; x++) for (let y = at.y; y <= at.y + comp.foot.h; y++) covered.add(vertexKey(x, y));
  }
  const allowed = (x0: number, y0: number, x1: number, y1: number) =>
    !(covered.has(vertexKey(x0, y0)) || covered.has(vertexKey(x1, y1))) || circuit.wireAllowed(x0, y0, x1, y1);
  /** Ce qu'une intersection traversée autorise : tout, seulement tout droit sur un axe, ou rien. */
  const known = new Map<string, "free" | Axis | null>();
  const look = (x: number, y: number, key: string): "free" | Axis | null => {
    if (reserved.has(key) || circuit.comps.has(key) || circuit.points.has(key) || covered.has(key)) return null;
    const arms = circuit.armsAt(x, y);
    const sides = SIDES.filter((side) => arms[side] !== null);
    if (sides.length === 0) return "free";
    const straight = sides.length === 2 && sides[0] === opposite(sides[1]!) && sides.every((side) => circuit.wires.has(arms[side]!));
    return straight ? (axisOf(sides[0]!) === "h" ? "v" : "h") : null;
  };

  const crossable = (x: number, y: number) => {
    const key = vertexKey(x, y);
    let found = known.get(key);
    if (found === undefined) known.set(key, (found = look(x, y, key)));
    return found;
  };

  // Une arrivée murée se voit tout de suite, sans parcourir toute la zone.
  const enterable = SIDES.some((side) => {
    if (ends.enter !== undefined && side !== ends.enter) return false;
    const [x, y] = [to.x + DX[side], to.y + DY[side]];
    if (x === from.x && y === from.y) return true;
    return !circuit.wires.has(edgeKey(x, y, to.x, to.y)) && crossable(x, y) !== null;
  });

  if (!enterable) return null;

  interface Node {
    x: number;
    y: number;
    side: Side | null;
    cost: number;
    parent: Node | null;
  }
  // File de priorité par coût : les coûts sont de petits entiers.
  const buckets: Node[][] = [];
  const push = (node: Node) => (buckets[node.cost] ??= []).push(node);
  const seen = new Set<string>();
  push({ ...from, side: null, cost: 0, parent: null });

  for (let cost = 0; cost < buckets.length && seen.size < STATES_MAX; cost++) {
    for (const node of buckets[cost] ?? []) {
      const state = `${node.x},${node.y},${node.side}`;
      if (seen.has(state)) continue;
      seen.add(state);
      if (node.x === to.x && node.y === to.y) {
        const path: Vertex[] = [];
        for (let step: Node | null = node; step; step = step.parent) path.unshift({ x: step.x, y: step.y });
        return new Set(path.map((v) => vertexKey(v.x, v.y))).size === path.length ? path : null;
      }
      const through = node.side === null ? "free" : crossable(node.x, node.y);
      if (through === null) continue;
      for (const side of SIDES) {
        if (node.side !== null && side === opposite(node.side)) continue;
        if (node.side === null && ends.leave !== undefined && side !== ends.leave) continue;
        if (through !== "free" && (side !== node.side || axisOf(side) !== through)) continue;
        const x = node.x + DX[side];
        const y = node.y + DY[side];
        if (x < left || x > right || y < top || y > bottom) continue;
        const arriving = x === to.x && y === to.y;
        if (arriving && ends.enter !== undefined && side !== opposite(ends.enter)) continue;
        if (x === from.x && y === from.y) continue;
        if (!arriving && crossable(x, y) === null) continue;
        if (circuit.wires.has(edgeKey(node.x, node.y, x, y)) || !allowed(node.x, node.y, x, y)) continue;
        if (isTransistor(circuit.comps.get(vertexKey(x, y)))) continue;
        const bend = node.side === null ? (axisOf(side) === axis ? 0 : WRONG_AXIS) : side === node.side ? 0 : BEND;
        push({ x, y, side, cost: node.cost + STEP + bend, parent: node });
      }
    }
  }
  return null;
}

/**
 * Le chemin que l'outil Piste va poser. Une ligne droite reste telle quelle, même à travers des
 * pistes ou des blocs d'une case : c'est voulu. Elle ne contourne que les composants.
 */
export function drawPath(circuit: Circuit, from: Vertex, to: Vertex, axis: Axis): Vertex[] | null {
  if (from.x === to.x || from.y === to.y) {
    const length = Math.abs(to.x - from.x) + Math.abs(to.y - from.y);
    const path = Array.from({ length: length + 1 }, (_, i) => ({
      x: from.x + Math.sign(to.x - from.x) * i,
      y: from.y + Math.sign(to.y - from.y) * i,
    }));
    const blocked = path.some((v, i) => {
      const before = path[i - 1];
      return (
        isTransistor(circuit.comps.get(vertexKey(v.x, v.y))) || (before && !circuit.wireAllowed(before.x, before.y, v.x, v.y))
      );
    });
    if (!blocked) return path;
  }
  return route(circuit, from, to, axis);
}

// ---------- Déplacement ----------

/** Les intersections où un bloc se branche. */
function connectors(key: string, comp: Comp): Vertex[] {
  const { x, y } = parseVertex(key);
  if (comp.foot) return comp.foot.pins.map((pin) => pinPosition(x, y, comp.foot!, pin));
  if (isTransistor(comp)) return pinSides(comp).map((side) => ({ x: x + DX[side], y: y + DY[side] }));
  return [{ x, y }];
}

/** Une piste à refaire : de son bout qui bouge à son bout qui reste (ou deux bouts qui restent). */
interface Link {
  from: Vertex;
  to: Vertex;
  fromMoves: boolean;
  /** Les côtés d'accroche d'avant le déplacement, à conserver. */
  ends: Ends;
}

export interface Moved {
  circuit: Circuit;
  selection: Selection;
}

/**
 * Déplace la sélection en emmenant ses branchements : les pistes qui la relient au reste sont
 * recalculées, ainsi que celles que les blocs déplacés recouvriraient. Les autres ne bougent pas.
 * Null si la place est prise ou si une piste n'a plus de chemin : rien n'est alors modifié.
 */
export function moveSelection(base: Circuit, selection: Selection, dx: number, dy: number): Moved | null {
  const clip = base.extract(selection);
  const moved = (v: Vertex) => ({ x: v.x + dx, y: v.y + dy });
  const stays = base.clone();
  stays.removeSelection(selection);

  // Aucun bloc déplacé ne doit recouvrir un bloc qui reste.
  for (const [key, comp] of clip.comps) {
    const at = moved(parseVertex(key));
    const target = vertexKey(at.x, at.y);
    if (stays.comps.has(target) || stays.overlapping(at.x, at.y, comp).length > 0) return null;
    if (isTransistor(comp)) {
      for (const [other, neighbour] of stays.comps) {
        const n = parseVertex(other);
        if (isTransistor(neighbour) && Math.abs(n.x - at.x) <= 1 && Math.abs(n.y - at.y) <= 1) return null;
      }
    }
  }

  // Les intersections qui bougent : branchements des blocs, points, et pistes sélectionnées.
  const moving = new Map<string, Vertex>();
  const mark = (v: Vertex) => moving.set(vertexKey(v.x, v.y), v);
  for (const [key, comp] of clip.comps) connectors(key, comp).forEach(mark);
  for (const key of clip.points) mark(parseVertex(key));
  for (const key of clip.wires) {
    const { x0, y0, x1, y1 } = wireEnds(key);
    mark({ x: x0, y: y0 });
    mark({ x: x1, y: y1 });
  }

  /** Vrai si la piste de ce côté de `v` touche ce qui bouge (et pas un simple croisement). */
  const touches = (v: Vertex, side: Side) => {
    const arms = base.armsAt(v.x, v.y);
    const key = vertexKey(v.x, v.y);
    if (arms.filter(Boolean).length < 4 || base.points.has(key) || base.comps.has(key)) return true;
    const across = arms[opposite(side)];
    return !!across && (selection.wires.has(across) || !base.wires.has(across));
  };

  /** Ce qui, à cette intersection, reste en place et se branche : un bloc, un point, une broche. */
  const holds = (v: Vertex) => {
    const key = vertexKey(v.x, v.y);
    if (stays.comps.has(key) || stays.points.has(key)) return true;
    const chip = stays.chipAt(v.x, v.y);
    if (chip) return true;
    return SIDES.some((side) => isTransistor(stays.comps.get(vertexKey(v.x + DX[side], v.y + DY[side]))) && stays.armsAt(v.x, v.y)[side] !== null);
  };

  const taken = new Set<string>(); // pistes déjà suivies
  /** Suit la piste depuis `v` jusqu'à un branchement, une jonction, un bout ou un point qui bouge. */
  const follow = (v: Vertex, side: Side) => {
    const edges: string[] = [];
    let at = v;
    let heading = side;
    for (;;) {
      const next = { x: at.x + DX[heading], y: at.y + DY[heading] };
      const key = edgeKey(at.x, at.y, next.x, next.y);
      edges.push(key);
      taken.add(key);
      at = next;
      const vertex = vertexKey(at.x, at.y);
      if (moving.has(vertex) || base.comps.has(vertex) || base.points.has(vertex) || base.chipAt(at.x, at.y)) break;
      const arms = base.armsAt(at.x, at.y);
      const sides = SIDES.filter((s) => arms[s] !== null);
      const onward = sides.length === 4 ? heading : sides.length === 2 ? sides.find((s) => s !== opposite(heading))! : null;
      if (onward === null || !base.wires.has(arms[onward]!) || taken.has(arms[onward]!)) break;
      heading = onward;
    }
    return { edges, end: at, enter: opposite(heading) };
  };

  const links: Link[] = [];
  const removed = new Set<string>();
  const carried: string[] = []; // pistes qui partent telles quelles

  for (const v of moving.values()) {
    // Contact direct avec quelque chose qui reste : les pistes d'ici restent avec lui, et une
    // seule nouvelle piste le relie à ce qui part.
    if (holds(v)) {
      links.push({ from: v, to: v, fromMoves: true, ends: {} });
      continue;
    }
    for (const side of SIDES) {
      const arm = base.armsAt(v.x, v.y)[side];
      if (!arm || !base.wires.has(arm) || selection.wires.has(arm) || taken.has(arm) || !touches(v, side)) continue;
      const run = follow(v, side);
      for (const edge of run.edges) removed.add(edge);
      const endKey = vertexKey(run.end.x, run.end.y);
      const dangling = base.armsAt(run.end.x, run.end.y).filter(Boolean).length === 1 && !holds(run.end);
      // Les deux bouts bougent ensemble, ou la piste finit dans le vide : elle part avec.
      if ((moving.has(endKey) && !holds(run.end)) || dangling) carried.push(...run.edges);
      else links.push({ from: v, to: run.end, fromMoves: true, ends: { leave: side, enter: run.enter } });
    }
  }

  // Les pistes qui restent mais que les blocs déplacés recouvriraient sont recalculées aussi.
  const landing = new Circuit();
  for (const [key, comp] of clip.comps) {
    const at = moved(parseVertex(key));
    landing.comps.set(vertexKey(at.x, at.y), comp);
  }
  const covered = (edge: string) => {
    const { x0, y0, x1, y1 } = wireEnds(edge);
    return (
      !landing.wireAllowed(x0, y0, x1, y1) ||
      isTransistor(landing.comps.get(vertexKey(x0, y0))) ||
      isTransistor(landing.comps.get(vertexKey(x1, y1)))
    );
  };
  for (const edge of base.wires) {
    if (removed.has(edge) || selection.wires.has(edge) || !covered(edge)) continue;
    const run = base.wireRun(edge).filter((key) => !removed.has(key) && !selection.wires.has(key));
    const degree = new Map<string, number>();
    for (const key of run) {
      const { x0, y0, x1, y1 } = wireEnds(key);
      for (const end of [vertexKey(x0, y0), vertexKey(x1, y1)]) degree.set(end, (degree.get(end) ?? 0) + 1);
      removed.add(key);
    }
    const tips = [...degree].filter(([, count]) => count % 2 === 1).map(([key]) => parseVertex(key));
    if (tips.length !== 2) continue;
    const [from, to] = tips as [Vertex, Vertex];
    const sideAt = (v: Vertex) => SIDES.find((side) => run.includes(edgeKey(v.x, v.y, v.x + DX[side], v.y + DY[side])));
    links.push({ from, to, fromMoves: false, ends: { leave: sideAt(from), enter: sideAt(to) } });
  }

  const result = base.clone();
  result.removeSelection(selection);
  for (const edge of removed) result.wires.delete(edge);
  const placed = result.insertClip(clip, dx, dy);
  // Une piste sélectionnée qui ne peut pas se poser à l'arrivée annule le déplacement.
  if (placed.wires.size < clip.wires.length || placed.comps.size < clip.comps.length) return null;
  for (const edge of carried) {
    const { x0, y0, x1, y1 } = wireEnds(edge);
    if (!result.addWire(x0 + dx, y0 + dy, x1 + dx, y1 + dy)) return null;
  }

  // Ce qui se translate ne doit toucher à l'arrivée rien de ce qui reste : ce serait un
  // court-circuit. Restent permis un croisement franc, et une broche en l'air qu'on enfiche.
  const rest = base.clone();
  rest.removeSelection(selection);
  for (const edge of [...removed, ...carried]) rest.wires.delete(edge);
  const sliding = new Set([...selection.wires, ...carried]);
  const connecting = new Set(clip.points);
  const shared = new Set<string>(); // deux blocs qui partent s'y touchent sans piste
  for (const [key, comp] of clip.comps) {
    for (const v of connectors(key, comp)) {
      const at = vertexKey(v.x, v.y);
      if (connecting.has(at)) shared.add(at);
      connecting.add(at);
    }
  }
  const travelling = new Map(moving);
  for (const edge of carried) {
    const { x0, y0, x1, y1 } = wireEnds(edge);
    travelling.set(vertexKey(x0, y0), { x: x0, y: y0 });
    travelling.set(vertexKey(x1, y1), { x: x1, y: y1 });
  }
  // Les bouts qui restent en place des pistes à recalculer (les deux, quand rien ne bouge).
  const fixedEnds = new Set(
    links.flatMap((link) => (link.fromMoves ? [link.to] : [link.from, link.to])).map((v) => vertexKey(v.x, v.y)),
  );
  /** L'axe d'une paire de côtés opposés, sinon null. */
  const straight = (sides: Side[]) => (sides.length === 2 && sides[0] === opposite(sides[1]!) ? axisOf(sides[0]!) : null);
  for (const [key, v] of travelling) {
    const own = SIDES.filter((side) => sliding.has(edgeKey(v.x, v.y, v.x + DX[side], v.y + DY[side])));
    const wired =
      own.length > 0 ||
      shared.has(key) ||
      holds(v) ||
      SIDES.some((side) => {
        const arm = base.armsAt(v.x, v.y)[side];
        return !!arm && base.wires.has(arm) && touches(v, side);
      });
    const t = moved(v);
    if (!wired) {
      // Posée sur un croisement, une broche en l'air en souderait les deux fils ; posée sur un T,
      // elle le changerait en croisement et le couperait.
      // Pareil là où une piste recalculée doit revenir se brancher.
      const there = rest.armsAt(t.x, t.y).filter(Boolean).length;
      if (fixedEnds.has(vertexKey(t.x, t.y)) || (there >= 3 && !rest.points.has(vertexKey(t.x, t.y)))) return null;
      continue;
    }
    const target = vertexKey(t.x, t.y);
    const arms = rest.armsAt(t.x, t.y);
    const there = SIDES.filter((side) => arms[side] !== null);
    const occupied = rest.comps.has(target) || rest.points.has(target) || rest.chipAt(t.x, t.y) !== null;
    const crossing =
      !connecting.has(key) &&
      !holds(v) &&
      straight(own) !== null &&
      straight(there) !== null &&
      straight(own) !== straight(there) &&
      there.every((side) => rest.wires.has(arms[side]!)) &&
      !fixedEnds.has(target);
    // Un bout resté en place que la sélection vient recouvrir est aussi un contact.
    if (occupied || (there.length > 0 && !crossing) || (fixedEnds.has(target) && !holds(v))) return null;
  }

  // Les bouts restés en place et les broches arrivées sont réservés : une autre piste ne les traverse pas.
  const reserved = new Set(fixedEnds);
  for (const v of moving.values()) reserved.add(vertexKey(v.x + dx, v.y + dy));
  const todo = links.map((link) => ({ ...link, from: link.fromMoves ? moved(link.from) : link.from }));
  const span = (link: Link) => Math.abs(link.from.x - link.to.x) + Math.abs(link.from.y - link.to.y);
  // Les pistes sont tracées une par une et peuvent se barrer le passage : des pistes parallèles
  // passent dans un sens et pas dans l'autre. On essaie plusieurs ordres avant de refuser.
  const orders: ((a: Link, b: Link) => number)[] = [
    (a, b) => span(a) - span(b),
    (a, b) => a.from.y - b.from.y || a.from.x - b.from.x,
    (a, b) => b.from.y - a.from.y || b.from.x - a.from.x,
    (a, b) => a.from.x - b.from.x || b.from.y - a.from.y,
    (a, b) => b.from.x - a.from.x || a.from.y - b.from.y,
  ];
  const laid = result.wires;
  const routeAll = (order: (a: Link, b: Link) => number) => {
    result.wires = new Set(laid);
    for (const link of [...todo].sort(order)) {
      const others = new Set(reserved);
      others.delete(vertexKey(link.to.x, link.to.y));
      others.delete(vertexKey(link.from.x, link.from.y));
      const path = route(result, link.from, link.to, axisOf(link.ends.leave ?? 1), others, link.ends);
      if (!path) return false;
      // Piste par piste, sans point ajouté : les côtés étant conservés, chaque intersection retrouve
      // ses bras d'avant, et un point souderait un croisement.
      for (let i = 1; i < path.length; i++) result.addWire(path[i - 1]!.x, path[i - 1]!.y, path[i]!.x, path[i]!.y);
    }
    return true;
  };
  if (!(todo.length > 1 ? orders : orders.slice(0, 1)).some(routeAll)) return null;

  // Un bloc ou un point parti d'un endroit où reste une broche y reliait tout : un point le
  // remplace si ce qui reste ressemble maintenant à un simple croisement.
  for (const [key, v] of moving) {
    if (!(base.comps.has(key) || base.points.has(key)) || result.comps.has(key) || !holds(v)) continue;
    if (result.armsAt(v.x, v.y).filter(Boolean).length === 4) result.addPoint(v.x, v.y);
  }

  // Ce qui était réuni au départ le reste à l'arrivée : quatre bras sans bloc ont besoin d'un point.
  for (const [key, v] of travelling) {
    const joined =
      base.comps.has(key) || base.points.has(key) || base.chipAt(v.x, v.y) !== null || base.armsAt(v.x, v.y).filter(Boolean).length === 3;
    const t = moved(v);
    if (!joined || result.comps.has(vertexKey(t.x, t.y))) continue;
    if (result.armsAt(t.x, t.y).filter(Boolean).length === 4) result.addPoint(t.x, t.y);
  }

  const next = emptySelection();
  for (const key of placed.comps) next.comps.add(key);
  for (const key of placed.points) next.points.add(key);
  for (const key of placed.wires) next.wires.add(key);
  return { circuit: result, selection: next };
}
