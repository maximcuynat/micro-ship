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
  Circuit,
  type Comp,
  DX,
  DY,
  edgeKey,
  isPort,
  isTransistor,
  opposite,
  parseVertex,
  pinPosition,
  pinSides,
  quarterTurn,
  vertexKey,
  wireEnds,
} from "./model";

export type Value = 0 | 1 | null | "error";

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

export const conducts = (kind: "nmos" | "pmos", gate: Value): boolean =>
  (kind === "nmos" && gate === 1) || (kind === "pmos" && gate === 0);
export const hasError = (values: readonly Value[]) => values.includes("error");
export const sameValues = (a: readonly Value[], b: readonly Value[]) =>
  a.length === b.length && a.every((value, index) => value === b[index]);

/** Donne le circuit intérieur d'un composant. */
export type Resolve = (ref: string) => Circuit | null;

export class Netlist {
  netCount = 0;
  /** Fil de chaque piste et de chaque broche de transistor, par clé de segment. */
  netOfEdge = new Map<string, number>();
  /** Fil de chaque bloc à une seule intersection (interrupteur, poussoir, input, output). */
  netOfComp = new Map<string, number>();
  /** Fil de chaque broche des composants posés, par "clé du composant:nom". */
  netOfPin = new Map<string, number>();
  /** Fil des éléments à l'intérieur des composants posés, pour retrouver leur valeur. */
  netOfInner = new Map<string, number>();
  /** Ce qui impose une valeur : interrupteurs, poussoirs, inputs. */
  drivers: { net: number; comp: Comp }[] = [];
  transistors: { kind: "nmos" | "pmos"; gate: number; a: number; b: number; key?: string }[] = [];
  /** Points à dessiner : jonctions en T et points posés. */
  dots: { x: number; y: number; net: number }[] = [];

  constructor(init: Partial<Netlist> = {}) {
    Object.assign(this, init);
  }

  /** Valeurs de départ : aucun fil n'est alimenté. */
  blank(): Value[] {
    return new Array<Value>(this.netCount).fill(null);
  }

  /** Un pas de simulation : les transistors lisent leur grille dans `prev`, puis chaque fil prend sa valeur. */
  step(prev: readonly Value[]): Value[] {
    const count = this.netCount;
    // Tableaux d'entiers : ce pas tourne toutes les 40 ms.
    const parent = new Int32Array(count);
    for (let net = 0; net < count; net++) parent[net] = net;
    const find = (net: number) => {
      while (parent[net] !== net) net = parent[net] = parent[parent[net]!]!;
      return net;
    };
    for (const { kind, gate, a, b } of this.transistors) {
      if (conducts(kind, prev[gate] ?? null)) parent[find(a)] = find(b);
    }
    // Par racine : bit 1 si un 0 arrive, bit 2 si un 1 arrive.
    const seen = new Uint8Array(count);
    for (const { net, comp } of this.drivers) seen[find(net)]! |= comp.on ? 2 : 1;
    const values = new Array<Value>(count);
    for (let net = 0; net < count; net++) {
      const bits = seen[find(net)];
      values[net] = bits === 3 ? "error" : bits === 2 ? 1 : bits === 1 ? 0 : null;
    }
    return values;
  }

  /** Avance jusqu'à ce que plus rien ne change, qu'une erreur apparaisse, ou que la limite de pas soit atteinte. */
  settle(start: readonly Value[], maxSteps = 100): Value[] {
    let values = [...start];
    for (let i = 0; i < maxSteps; i++) {
      const next = this.step(values);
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
  advance(values: readonly Value[]) {
    const next = this.step(values);
    return { values: next, changed: !sameValues(next, values), halted: hasError(next) };
  }

  /**
   * Sens du courant dans chaque transistor, pour l'animation : 1 de a vers b, -1 de b vers a,
   * 0 s'il n'y a rien à montrer. Un 1 part de ce qui l'impose, un 0 y retourne.
   */
  flows(values: readonly Value[]): (-1 | 0 | 1)[] {
    const on = this.transistors.filter((t) => conducts(t.kind, values[t.gate] ?? null));
    /** Nombre de transistors traversés depuis ce qui impose `level`. */
    const distances = (level: 0 | 1) => {
      const dist = new Map<number, number>();
      let front = this.drivers.filter(({ comp }) => (comp.on ? 1 : 0) === level).map(({ net }) => net);
      for (let d = 0; front.length > 0; d++) {
        const next: number[] = [];
        for (const net of front) {
          if (dist.has(net)) continue;
          dist.set(net, d);
          for (const { a, b } of on) {
            if (a === net) next.push(b);
            if (b === net) next.push(a);
          }
        }
        front = next;
      }
      return dist;
    };
    const high = distances(1);
    const low = distances(0);
    return this.transistors.map(({ kind, gate, a, b }) => {
      const level = values[a];
      if (!conducts(kind, values[gate] ?? null) || (level !== 0 && level !== 1)) return 0;
      const dist = level === 1 ? high : low;
      const step = Math.sign((dist.get(b) ?? 0) - (dist.get(a) ?? 0)) as -1 | 0 | 1;
      return level === 1 ? step : (-step as -1 | 0 | 1);
    });
  }

  /**
   * Valeurs de départ après une modification : chaque élément resté en place garde la sienne,
   * pour que le reste du schéma ne s'éteigne pas et que les bascules restent mémorisées.
   */
  carry(values: readonly Value[], after: Netlist): Value[] {
    const next = after.blank();
    for (const names of ["netOfEdge", "netOfComp", "netOfPin", "netOfInner"] as const) {
      for (const [name, net] of after[names]) {
        const old = this[names].get(name);
        if (old !== undefined) next[net] ??= values[old] ?? null;
      }
    }
    return next;
  }

  /**
   * Calcule les fils du circuit : quelles pistes, broches et blocs sont reliés entre eux.
   * Les composants posés sont mis à plat : leurs transistors rejoignent la même liste, et leurs
   * broches soudent le fil du dehors à celui de l'Input ou de l'Output du dedans.
   * `open` liste les composants déjà en cours de mise à plat (garde-fou contre la récursion).
   */
  static build(
    c: Circuit,
    resolve: Resolve = () => null,
    open: readonly string[] = [],
    compiled = new Map<string, { circuit: Circuit; netlist: Netlist } | null>(),
  ): Netlist {
    const groups = new Groups<string>();
    const vertices = new Set<string>();
    const stubs: string[] = [];

    for (const key of c.wires) {
      const { x0, y0, x1, y1 } = wireEnds(key);
      vertices.add(vertexKey(x0, y0));
      vertices.add(vertexKey(x1, y1));
    }
    const pinsAt = new Map<string, string[]>();
    for (const [key, comp] of c.comps) {
      const { x, y } = parseVertex(key);
      if (comp.foot) {
        for (const pin of comp.foot.pins) {
          const at = pinPosition(x, y, comp.foot, pin);
          const vertex = vertexKey(at.x, at.y);
          vertices.add(vertex);
          pinsAt.set(vertex, [...(pinsAt.get(vertex) ?? []), `pin:${key}:${pin.name}`]);
        }
        continue;
      }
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
      const block = c.comps.get(key);
      // Le coin d'un composant posé n'est pas un bloc : seules ses broches relient.
      const comp = block?.foot ? undefined : block;
      if (isTransistor(comp)) continue; // le centre d'un transistor n'est pas un point de connexion
      const { x, y } = parseVertex(key);
      const arms = c.armsAt(x, y);
      const present = arms.filter((arm): arm is string => arm !== null);
      const hasPoint = c.points.has(key);
      const node = `at:${key}`;

      const pins = pinsAt.get(key) ?? [];
      if (comp || pins.length > 0 || hasPoint || present.length <= 3) {
        for (const id of [...present, ...pins]) groups.union(node, id);
        if (!comp && pins.length === 0 && (hasPoint || present.length === 3)) dotAt.push({ x, y, id: node });
      } else {
        // Croisement sans point : seuls les bras en face l'un de l'autre se touchent.
        groups.union(arms[0]!, arms[2]!);
        groups.union(arms[1]!, arms[3]!);
      }
    }

    // Les composants d'abord soudés, puis numérotés avec le reste.
    const inner: { key: string; netlist: Netlist }[] = [];
    for (const [key, comp] of c.comps) {
      if (!comp.ref || !comp.foot || open.includes(comp.ref)) continue;
      // Chaque composant n'est compilé qu'une fois, quel que soit le nombre d'exemplaires.
      let child = compiled.get(comp.ref);
      if (child === undefined) {
        const circuit = resolve(comp.ref);
        child = circuit && { circuit, netlist: Netlist.build(circuit, resolve, [...open, comp.ref], compiled) };
        compiled.set(comp.ref, child);
      }
      if (!child) continue;
      const { circuit, netlist } = child;
      inner.push({ key, netlist });
      for (const [innerKey, port] of circuit.comps) {
        if (!isPort(port)) continue;
        groups.union(`pin:${key}:${port.name}`, `in:${key}:${netlist.netOfComp.get(innerKey)}`);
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

    const netlist = new Netlist();
    for (const key of c.wires) netlist.netOfEdge.set(key, netOf(key));
    for (const key of stubs) netlist.netOfEdge.set(key, netOf(key));
    for (const [key, comp] of c.comps) {
      const { x, y } = parseVertex(key);
      if (comp.kind === "chip") {
        for (const pin of comp.foot?.pins ?? []) netlist.netOfPin.set(`${key}:${pin.name}`, netOf(`pin:${key}:${pin.name}`));
      } else if (comp.kind === "nmos" || comp.kind === "pmos") {
        const pin = (side: typeof comp.dir) => netOf(edgeKey(x, y, x + DX[side], y + DY[side]));
        const channel = quarterTurn(comp.dir);
        netlist.transistors.push({ key, kind: comp.kind, gate: pin(comp.dir), a: pin(channel), b: pin(opposite(channel)) });
      } else {
        const net = netOf(`at:${key}`);
        netlist.netOfComp.set(key, net);
        // Dans un composant posé, les Inputs sont de simples broches : ils n'imposent rien.
        if (comp.kind !== "output" && !(comp.kind === "input" && open.length > 0)) netlist.drivers.push({ net, comp });
      }
    }
    for (const { key, netlist: sub } of inner) {
      const outer = (net: number) => netOf(`in:${key}:${net}`);
      for (const names of [sub.netOfEdge, sub.netOfComp, sub.netOfInner]) {
        for (const [name, net] of names) netlist.netOfInner.set(`${key}/${name}`, outer(net));
      }
      netlist.drivers.push(...sub.drivers.map(({ net, comp }) => ({ net: outer(net), comp })));
      // Sans clé : ces transistors ne sont pas dessinés ici.
      netlist.transistors.push(
        ...sub.transistors.map(({ kind, gate, a, b }) => ({ kind, gate: outer(gate), a: outer(a), b: outer(b) })),
      );
    }
    for (const { x, y, id } of dotAt) netlist.dots.push({ x, y, net: netOf(id) });
    netlist.netCount = netOfRoot.size;
    return netlist;
  }
}

/** La simulation du circuit ouvert : ses fils, leurs valeurs, et l'arrêt sur court-circuit. */
export class Simulation {
  netlist = new Netlist();
  values: Value[] = [];
  /** Un court-circuit arrête la simulation jusqu'à la prochaine modification ou bascule. */
  halted = false;

  /**
   * Le circuit a changé : on recalcule les fils. Ce qui n'a pas bougé garde sa valeur,
   * sauf avec `keep` à faux (autre composant : on repart de zéro).
   */
  rebuild(circuit: Circuit, resolve: Resolve, keep = true) {
    const before = this.netlist;
    this.netlist = Netlist.build(circuit, resolve);
    this.values = keep ? before.carry(this.values, this.netlist) : this.netlist.blank();
    this.halted = false;
  }

  /** Un battement toutes les 40 ms. Renvoie vrai s'il faut redessiner. */
  tick(): boolean {
    if (this.halted) return false;
    const result = this.netlist.advance(this.values);
    if (result.changed || result.halted) this.values = result.values;
    this.halted = result.halted;
    return result.changed || result.halted;
  }

  /** Relance une simulation arrêtée, sans effacer les valeurs. */
  release() {
    this.halted = false;
  }

  value(net: number | undefined): Value {
    return this.values[net ?? -1] ?? null;
  }
  edge = (key: string): Value => this.value(this.netlist.netOfEdge.get(key));
  comp = (key: string): Value => this.value(this.netlist.netOfComp.get(key));
  pin = (key: string): Value => this.value(this.netlist.netOfPin.get(key));
}
