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

/** Ce qu'un bloc impose à son fil : l'horloge suit la phase commune, les autres leur état. */
const imposes = ({ comp, bit }: { comp: Comp; bit?: number }, clock: boolean) =>
  comp.kind === "clock" ? clock : comp.bits ? (((comp.value ?? 0n) >> BigInt(bit ?? 0)) & 1n) === 1n : comp.on;

/** Pas au plus par battement. Impair : un montage qui oscille continue de clignoter à l'écran. */
const MAX_STEPS = 501;
/** Temps de calcul au plus par battement, en millisecondes. */
const TIME_BUDGET_MS = 10;

/** Fronts au plus par battement, à la vitesse Max. */
const MAX_FRONTS = 21;

/** `steps` : pas de simulation par battement. `hold` : durée au moins d'un demi-cycle d'horloge, en ms. */
export const SPEEDS = {
  slow: { steps: 1, hold: 500 },
  hz1: { steps: MAX_STEPS, hold: 500 },
  hz10: { steps: MAX_STEPS, hold: 50 },
  max: { steps: MAX_STEPS * 20, hold: 0 },
} as const;
export type Speed = keyof typeof SPEEDS;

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
  drivers: { net: number; comp: Comp; bit?: number }[] = [];
  /** Les fils de chaque piste de bus, bloc ou broche de bus, bit 0 en premier. */
  netOfBus = new Map<string, number[]>();
  /** Pistes de bus que touche aussi quelque chose d'une autre largeur, resté débranché. */
  clashes = new Set<string>();
  transistors: { kind: "nmos" | "pmos"; gate: number; a: number; b: number; key?: string }[] = [];
  /** Points à dessiner : jonctions en T et points posés. */
  dots: { x: number; y: number; net: number; wide?: boolean }[] = [];

  constructor(init: Partial<Netlist> = {}) {
    Object.assign(this, init);
  }

  /** Valeurs de départ : aucun fil n'est alimenté. */
  blank(): Value[] {
    return new Array<Value>(this.netCount).fill(null);
  }

  /** Un pas de simulation : les transistors lisent leur grille dans `prev`, puis chaque fil prend sa valeur. */
  step(prev: readonly Value[], clock = false): Value[] {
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
    for (const driver of this.drivers) seen[find(driver.net)]! |= imposes(driver, clock) ? 2 : 1;
    const values = new Array<Value>(count);
    for (let net = 0; net < count; net++) {
      const bits = seen[find(net)];
      values[net] = bits === 3 ? "error" : bits === 2 ? 1 : bits === 1 ? 0 : null;
    }
    return values;
  }

  /** Avance jusqu'à ce que plus rien ne change, qu'une erreur apparaisse, ou que la limite de pas soit atteinte. */
  settle(start: readonly Value[], maxSteps = 100, clock = false): Value[] {
    let values = [...start];
    for (let i = 0; i < maxSteps; i++) {
      const next = this.step(values, clock);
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
  advance(values: readonly Value[], clock = false) {
    const next = this.step(values, clock);
    return { values: next, changed: !sameValues(next, values), halted: hasError(next) };
  }

  /**
   * Sens du courant dans chaque transistor, pour l'animation : 1 de a vers b, -1 de b vers a,
   * 0 s'il n'y a rien à montrer. Un 1 part de ce qui l'impose, un 0 y retourne.
   */
  flows(values: readonly Value[], clock = false): (-1 | 0 | 1)[] {
    const on = this.transistors.filter((t) => conducts(t.kind, values[t.gate] ?? null));
    /** Nombre de transistors traversés depuis ce qui impose `level`. */
    const distances = (level: 0 | 1) => {
      const dist = new Map<number, number>();
      let front = this.drivers.filter((driver) => (imposes(driver, clock) ? 1 : 0) === level).map(({ net }) => net);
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
    for (const [name, nets] of after.netOfBus) {
      const old = this.netOfBus.get(name);
      nets.forEach((net, bit) => {
        if (old) next[net] ??= values[old[bit]!] ?? null;
      });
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
      const { netlist } = child;
      inner.push({ key, netlist });
    }

    // Ce qui porte plusieurs bits fait de toute sa piste un bus, de la plus grande largeur
    // présente ; ce qui a une autre largeur n'y entre pas.
    const widthOf = new Map<string, number>(stubs.map((id) => [id, 1]));
    for (const [key, comp] of c.comps) {
      if (comp.foot) for (const pin of comp.foot.pins) widthOf.set(`pin:${key}:${pin.name}`, pin.bits ?? 1);
      else if (!isTransistor(comp)) widthOf.set(`at:${key}`, comp.bits ?? 1);
    }
    const buses = new Map<string, number>();
    for (const [id, width] of widthOf) {
      const root = groups.find(id);
      if (width > 1) buses.set(root, Math.max(width, buses.get(root) ?? 0));
    }
    const isBus = (id: string) => buses.has(groups.find(id));
    /** Le fil du bit `bit` d'un élément : le même pour tous les bits hors d'un bus. */
    const wireOf = (id: string, bit = 0): string => {
      const root = groups.find(id);
      const width = buses.get(root);
      if (width === undefined) return root;
      // Un élément d'une autre largeur reste débranché, bit par bit. Une piste prend celle du bus.
      return (widthOf.get(id) ?? width) === width ? `${root}#${bit}` : `lone:${id}#${bit}`;
    };
    const links = new Groups<string>();
    const range = (count: number) => [...Array(count).keys()];
    for (const { key, netlist: sub } of inner) {
      const circuit = compiled.get(c.comps.get(key)!.ref!)!.circuit;
      for (const [innerKey, port] of circuit.comps) {
        if (!isPort(port)) continue;
        const pin = `pin:${key}:${port.name}`;
        const nets = port.bits ? (sub.netOfBus.get(innerKey) ?? []) : [sub.netOfComp.get(innerKey)!];
        nets.forEach((net, bit) => links.union(wireOf(pin, bit), `in:${key}:${net}`));
      }
    }
    for (const [key, comp] of c.comps) {
      if (comp.kind !== "split") continue;
      for (const bit of range(comp.bits!)) links.union(wireOf(`pin:${key}:bus`, bit), wireOf(`pin:${key}:${bit}`));
    }

    const netOfRoot = new Map<string, number>();
    const netOf = (id: string, bit = 0): number => {
      const root = links.find(wireOf(id, bit));
      let net = netOfRoot.get(root);
      if (net === undefined) {
        net = netOfRoot.size;
        netOfRoot.set(root, net);
      }
      return net;
    };

    const netlist = new Netlist();
    const busOf = (id: string, width: number) => range(width).map((bit) => netOf(id, bit));
    for (const key of c.wires) {
      const width = buses.get(groups.find(key));
      if (width) netlist.netOfBus.set(key, busOf(key, width));
      else netlist.netOfEdge.set(key, netOf(key));
    }
    // Un bus que touche quelque chose d'une autre largeur : on le signale.
    const clashing = new Set<string>();
    for (const [id, width] of widthOf) {
      const root = groups.find(id);
      if (buses.has(root) && buses.get(root) !== width) clashing.add(root);
    }
    if (clashing.size > 0) for (const key of c.wires) if (clashing.has(groups.find(key))) netlist.clashes.add(key);
    for (const key of stubs) netlist.netOfEdge.set(key, netOf(key));
    for (const [key, comp] of c.comps) {
      const { x, y } = parseVertex(key);
      if (comp.foot) {
        for (const pin of comp.foot.pins) {
          const name = `${key}:${pin.name}`;
          if (pin.bits) netlist.netOfBus.set(name, busOf(`pin:${name}`, pin.bits));
          else netlist.netOfPin.set(name, netOf(`pin:${name}`));
        }
      } else if (comp.kind === "nmos" || comp.kind === "pmos") {
        const pin = (side: typeof comp.dir) => netOf(edgeKey(x, y, x + DX[side], y + DY[side]));
        const channel = quarterTurn(comp.dir);
        netlist.transistors.push({ key, kind: comp.kind, gate: pin(comp.dir), a: pin(channel), b: pin(opposite(channel)) });
      } else {
        // Dans un composant posé, les Inputs sont de simples broches : ils n'imposent rien.
        const drives = comp.kind !== "output" && !(comp.kind === "input" && open.length > 0);
        if (comp.bits) {
          const nets = busOf(`at:${key}`, comp.bits);
          netlist.netOfBus.set(key, nets);
          if (drives) netlist.drivers.push(...nets.map((net, bit) => ({ net, comp, bit })));
        } else {
          const net = netOf(`at:${key}`);
          netlist.netOfComp.set(key, net);
          if (drives) netlist.drivers.push({ net, comp });
        }
      }
    }
    for (const { key, netlist: sub } of inner) {
      const outer = (net: number) => netOf(`in:${key}:${net}`);
      for (const names of [sub.netOfEdge, sub.netOfComp, sub.netOfInner]) {
        for (const [name, net] of names) netlist.netOfInner.set(`${key}/${name}`, outer(net));
      }
      for (const [name, nets] of sub.netOfBus) nets.forEach((net, bit) => netlist.netOfInner.set(`${key}/${name}#${bit}`, outer(net)));
      netlist.drivers.push(...sub.drivers.map((driver) => ({ ...driver, net: outer(driver.net) })));
      // Sans clé : ces transistors ne sont pas dessinés ici.
      netlist.transistors.push(
        ...sub.transistors.map(({ kind, gate, a, b }) => ({ kind, gate: outer(gate), a: outer(a), b: outer(b) })),
      );
    }
    for (const { x, y, id } of dotAt) netlist.dots.push({ x, y, net: netOf(id), ...(isBus(id) && { wide: true }) });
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
  /** La phase de l'horloge, commune à tous les blocs Horloge. Jamais enregistrée. */
  clock = false;
  running = true;
  speed: Speed = "hz1";
  /** Temps écoulé depuis le dernier front, et pas faits sans que les fils se stabilisent. */
  private waited = 0;
  private busy = 0;

  get hasClock(): boolean {
    return this.netlist.drivers.some(({ comp }) => comp.kind === "clock");
  }

  /** Pas à pas : un front d'horloge, qui se propage ensuite au fil des battements. */
  stepClock() {
    if (this.halted) return;
    this.running = false;
    this.clock = !this.clock;
    this.waited = 0;
    this.busy = 0;
  }

  /**
   * Le circuit a changé : on recalcule les fils. Ce qui n'a pas bougé garde sa valeur,
   * sauf avec `keep` à faux (autre composant : on repart de zéro).
   */
  rebuild(circuit: Circuit, resolve: Resolve, keep = true) {
    const before = this.netlist;
    this.netlist = Netlist.build(circuit, resolve);
    this.values = keep ? before.carry(this.values, this.netlist) : this.netlist.blank();
    if (!keep) this.clock = false;
    this.waited = 0;
    this.busy = 0;
    this.halted = false;
  }

  /**
   * Un battement toutes les 40 ms : fait avancer les fils, et l'horloge une fois qu'ils sont
   * stables. L'horloge n'est donc jamais plus rapide que le circuit. Renvoie vrai s'il faut redessiner.
   */
  tick(elapsed = 40): boolean {
    if (this.halted) return false;
    const { steps, hold } = SPEEDS[this.speed];
    const ticking = this.running && this.hasClock;
    const deadline = performance.now() + TIME_BUDGET_MS;
    let redraw = false;
    // Toujours un nombre impair de fronts par battement quand il y en a plusieurs : avec un nombre
    // pair, chaque dessin montrerait la même phase et l'horloge paraîtrait arrêtée.
    let fronts = 0;
    this.waited += elapsed;
    for (let i = 0; i < steps; i++) {
      const result = this.netlist.advance(this.values, this.clock);
      if (result.changed || result.halted) {
        this.values = result.values;
        redraw = true;
      }
      this.halted = result.halted;
      if (this.halted) break;
      this.busy = result.changed ? this.busy + 1 : 0;
      // Un montage qui oscille sans fin ne doit pas figer l'horloge.
      const settled = !result.changed || this.busy > MAX_STEPS * 4;
      if (settled && ticking && this.waited >= hold && fronts < MAX_FRONTS) {
        fronts++;
        this.clock = !this.clock;
        // Le reste est gardé : la fréquence reste juste même si le battement ne tombe pas pile.
        this.waited = Math.max(0, Math.min(this.waited - hold, hold - 1));
        this.busy = 0;
        redraw = true;
      } else if (!result.changed) break;
      if ((fronts === 0 || fronts % 2 === 1) && performance.now() > deadline) break;
    }
    return redraw;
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
  /** Le nombre porté par un bus, null s'il manque un bit, "error" en court-circuit. */
  bus(key: string): bigint | null | "error" {
    const values = (this.netlist.netOfBus.get(key) ?? []).map((net) => this.value(net));
    if (values.includes("error")) return "error";
    if (values.length === 0 || values.includes(null)) return null;
    return values.reduce<bigint>((sum, value, bit) => (value === 1 ? sum | (1n << BigInt(bit)) : sum), 0n);
  }
  pin = (key: string): Value => this.value(this.netlist.netOfPin.get(key));
}
