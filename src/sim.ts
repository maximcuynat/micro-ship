// Simulation, sans aucun accès au navigateur (testable).
//
// Règles :
// 1. Jonctions. À une intersection, on compte les bras (pistes et broches de transistor).
//    Jusqu'à 3 bras, tout est relié (un T se relie tout seul). À 4 bras, seuls les bras
//    en face l'un de l'autre sont reliés, sauf si un point y est posé. Un bloc posé sur
//    l'intersection relie tout.
// 2. Valeurs. Un fil vaut null (non alimenté), 0, 1 ou "error" (il reçoit 0 et 1 à la fois).
// 3. Transistors. Le type N conduit seulement si sa grille vaut 1, le type P seulement
//    si elle vaut 0. Une grille à null ou en erreur ne conduit pas.
// 4. Temps. La simulation avance par pas : chaque pas lit les grilles du pas précédent.
//    C'est ce qui permet à une bascule de garder sa valeur.

import {
  armsAt,
  DX,
  DY,
  edgeKey,
  isTransistor,
  opposite,
  parseVertex,
  pinSides,
  quarterTurn,
  vertexKey,
  wireEnds,
  type Circuit,
  type Comp,
} from "./model";

export type Value = 0 | 1 | null | "error";

export interface Netlist {
  netCount: number;
  /** Fil de chaque piste et de chaque broche de transistor, par clé de segment. */
  netOfEdge: Map<string, number>;
  /** Fil de chaque bloc à une seule intersection (source, masse, interrupteur, sortie). */
  netOfComp: Map<string, number>;
  /** Ce qui impose une valeur : sources, masses, interrupteurs, poussoirs. */
  drivers: { net: number; comp: Comp }[];
  transistors: { kind: "nmos" | "pmos"; gate: number; a: number; b: number }[];
  /** Points à dessiner : jonctions en T et points posés. */
  dots: { x: number; y: number; net: number }[];
}

/** Regroupement d'éléments par ensembles disjoints. */
class Groups<T> {
  private parent = new Map<T, T>();

  find(item: T): T {
    let root = item;
    for (let next = this.parent.get(root); next !== undefined && next !== root; next = this.parent.get(root)) {
      root = next;
    }
    this.parent.set(item, root);
    return root;
  }

  union(a: T, b: T) {
    const rootA = this.find(a);
    const rootB = this.find(b);
    if (rootA !== rootB) this.parent.set(rootA, rootB);
  }
}

/** Calcule les fils du circuit : quelles pistes, broches et blocs sont reliés entre eux. */
export function buildNetlist(c: Circuit): Netlist {
  const groups = new Groups<string>();
  const vertices = new Set<string>();
  const stubs: string[] = [];

  for (const key of c.wires) {
    const { x0, y0, x1, y1 } = wireEnds(key);
    vertices.add(vertexKey(x0, y0));
    vertices.add(vertexKey(x1, y1));
  }
  for (const [key, comp] of c.comps) {
    const { x, y } = parseVertex(key);
    if (!isTransistor(comp)) {
      vertices.add(key);
      continue;
    }
    for (const side of pinSides(comp)) {
      vertices.add(vertexKey(x + DX[side], y + DY[side]));
      stubs.push(edgeKey(x, y, x + DX[side], y + DY[side]));
    }
  }
  for (const key of c.points) vertices.add(key);

  const dotAt: { x: number; y: number; id: string }[] = [];
  for (const key of vertices) {
    const comp = c.comps.get(key);
    if (isTransistor(comp)) continue; // le centre d'un transistor n'est pas un point de connexion
    const { x, y } = parseVertex(key);
    const arms = armsAt(c, x, y);
    const present = arms.filter((arm): arm is string => arm !== null);
    const hasPoint = c.points.has(key);
    const node = `at:${key}`;

    if (comp || hasPoint || present.length <= 3) {
      for (const arm of present) groups.union(node, arm);
      if (!comp && (hasPoint || present.length === 3)) dotAt.push({ x, y, id: node });
    } else {
      // Croisement sans point : seuls les bras en face l'un de l'autre se touchent.
      groups.union(arms[0]!, arms[2]!);
      groups.union(arms[1]!, arms[3]!);
    }
  }

  const netOfRoot = new Map<string, number>();
  const netOf = (id: string): number => {
    const root = groups.find(id);
    let net = netOfRoot.get(root);
    if (net === undefined) {
      net = netOfRoot.size;
      netOfRoot.set(root, net);
    }
    return net;
  };

  const netlist: Netlist = {
    netCount: 0,
    netOfEdge: new Map(),
    netOfComp: new Map(),
    drivers: [],
    transistors: [],
    dots: [],
  };
  for (const key of c.wires) netlist.netOfEdge.set(key, netOf(key));
  for (const key of stubs) netlist.netOfEdge.set(key, netOf(key));
  for (const [key, comp] of c.comps) {
    const { x, y } = parseVertex(key);
    if (comp.kind === "nmos" || comp.kind === "pmos") {
      const pin = (side: typeof comp.dir) => netOf(edgeKey(x, y, x + DX[side], y + DY[side]));
      const channel = quarterTurn(comp.dir);
      netlist.transistors.push({ kind: comp.kind, gate: pin(comp.dir), a: pin(channel), b: pin(opposite(channel)) });
    } else {
      const net = netOf(`at:${key}`);
      netlist.netOfComp.set(key, net);
      if (comp.kind !== "output") netlist.drivers.push({ net, comp });
    }
  }
  for (const { x, y, id } of dotAt) netlist.dots.push({ x, y, net: netOf(id) });
  netlist.netCount = netOfRoot.size;
  return netlist;
}

/** Un pas de simulation : les transistors lisent leur grille dans `prev`, puis chaque fil prend sa valeur. */
export function step(netlist: Netlist, prev: readonly Value[]): Value[] {
  const groups = new Groups<number>();
  for (const { kind, gate, a, b } of netlist.transistors) {
    const value = prev[gate] ?? null;
    if ((kind === "nmos" && value === 1) || (kind === "pmos" && value === 0)) groups.union(a, b);
  }
  const high = new Set<number>();
  const low = new Set<number>();
  for (const { net, comp } of netlist.drivers) {
    const drivesHigh = comp.kind === "source" || ((comp.kind === "switch" || comp.kind === "button") && comp.on);
    (drivesHigh ? high : low).add(groups.find(net));
  }
  const values: Value[] = [];
  for (let net = 0; net < netlist.netCount; net++) {
    const root = groups.find(net);
    values.push(high.has(root) && low.has(root) ? "error" : high.has(root) ? 1 : low.has(root) ? 0 : null);
  }
  return values;
}

export const hasError = (values: readonly Value[]) => values.includes("error");
export const sameValues = (a: readonly Value[], b: readonly Value[]) =>
  a.length === b.length && a.every((value, index) => value === b[index]);

/** Avance jusqu'à ce que plus rien ne change, qu'une erreur apparaisse, ou que la limite de pas soit atteinte. */
export function settle(netlist: Netlist, start: readonly Value[], maxSteps = 100): Value[] {
  let values = [...start];
  for (let i = 0; i < maxSteps; i++) {
    const next = step(netlist, values);
    if (sameValues(next, values)) break;
    values = next;
    if (hasError(values)) break;
  }
  return values;
}

/**
 * Un battement de la simulation en cours : avance d'un pas et dit s'il faut s'arrêter.
 * Un court-circuit arrête la simulation, même quand rien d'autre n'a changé.
 */
export function advance(netlist: Netlist, values: readonly Value[]) {
  const next = step(netlist, values);
  return { values: next, changed: !sameValues(next, values), halted: hasError(next) };
}

export const blankValues = (netlist: Netlist): Value[] => new Array<Value>(netlist.netCount).fill(null);
