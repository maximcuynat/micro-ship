import { describe, expect, it } from "vitest";
import {
  Circuit,
  type Comp,
  edgeKey,
  type Footprint,
  type Kind,
  type Side,
  splitterFootprint,
} from "./model";
import { hasError, type Value, Netlist, Simulation } from "./sim";

const comp = (kind: Kind, dir: Side = 0, on = false): Comp => ({ kind, dir, on });

/** Valeur stabilisée d'un segment (piste ou broche) du circuit. */
function edgeValue(c: Circuit, x0: number, y0: number, x1: number, y1: number): Value {
  const netlist = Netlist.build(c);
  const values = netlist.settle(netlist.blank());
  return values[netlist.netOfEdge.get(edgeKey(x0, y0, x1, y1))!]!;
}

describe("valeur d'un fil", () => {
  it("un fil non alimenté vaut null", () => {
    const c = new Circuit();
    c.layWire(0, 0, 3, 0);
    expect(edgeValue(c, 0, 0, 1, 0)).toBeNull();
  });

  it("un interrupteur fermé donne 1, ouvert donne 0", () => {
    const c = new Circuit();
    c.layWire(0, 0, 3, 0);
    c.placeComp(0, 0, comp("switch", 0, true));
    c.layWire(0, 2, 3, 2);
    c.placeComp(3, 2, comp("switch"));
    expect(edgeValue(c, 2, 0, 3, 0)).toBe(1);
    expect(edgeValue(c, 0, 2, 1, 2)).toBe(0);
  });

  it("un 1 et un 0 sur le même fil donnent une erreur, qui disparaît une fois corrigée", () => {
    const c = new Circuit();
    c.layWire(0, 0, 3, 0);
    c.placeComp(0, 0, comp("switch", 0, true));
    c.placeComp(3, 0, comp("switch"));
    const netlist = Netlist.build(c);
    expect(hasError(netlist.settle(netlist.blank()))).toBe(true);
    expect(edgeValue(c, 1, 0, 2, 0)).toBe("error");

    c.comps.delete("3,0");
    expect(edgeValue(c, 1, 0, 2, 0)).toBe(1);
  });
});

describe("input", () => {
  it("vaut 0, puis 1 une fois basculé", () => {
    const c = new Circuit();
    c.layWire(0, 0, 3, 0);
    c.placeComp(0, 0, comp("input"));
    expect(edgeValue(c, 2, 0, 3, 0)).toBe(0);
    c.comps.get("0,0")!.on = true;
    expect(edgeValue(c, 2, 0, 3, 0)).toBe(1);
  });
});

describe("poussoir", () => {
  it("vaut 1 tant qu'il est enfoncé, 0 une fois relâché", () => {
    const c = new Circuit();
    c.layWire(0, 0, 3, 0);
    c.placeComp(0, 0, comp("button"));
    expect(edgeValue(c, 2, 0, 3, 0)).toBe(0);
    c.comps.get("0,0")!.on = true;
    expect(edgeValue(c, 2, 0, 3, 0)).toBe(1);
  });
});

describe("jonctions", () => {
  /** Une piste horizontale alimentée et une piste verticale qui la traverse en (0,0). */
  function cross(): Circuit {
    const c = new Circuit();
    c.layWire(-2, 0, 2, 0);
    c.placeComp(-2, 0, comp("switch", 0, true));
    c.layWire(0, -2, 0, 2);
    return c;
  }

  it("deux pistes qui se croisent ne se touchent pas", () => {
    const c = cross();
    expect(c.points.size).toBe(0);
    expect(edgeValue(c, 1, 0, 2, 0)).toBe(1);
    expect(edgeValue(c, 0, 1, 0, 2)).toBeNull();
  });

  it("un point au croisement les relie", () => {
    const c = cross();
    c.addPoint(0, 0);
    expect(edgeValue(c, 0, 1, 0, 2)).toBe(1);
  });

  it("un T se relie tout seul et affiche un point", () => {
    const c = new Circuit();
    c.layWire(-2, 0, 2, 0);
    c.placeComp(-2, 0, comp("switch", 0, true));
    c.layWire(0, 0, 0, 2);
    expect(edgeValue(c, 0, 1, 0, 2)).toBe(1);
    expect(Netlist.build(c).dots).toMatchObject([{ x: 0, y: 0 }]);
  });

  it("une piste qui se termine sur le côté libre d'un T pose un point, le T reste relié", () => {
    const c = new Circuit();
    c.layWire(-2, 0, 2, 0);
    c.placeComp(-2, 0, comp("switch", 0, true));
    c.layWire(0, 0, 0, 2);
    c.layWire(0, -2, 0, 0);
    expect(c.points.has("0,0")).toBe(true);
    expect(edgeValue(c, 0, 1, 0, 2)).toBe(1);
    expect(edgeValue(c, 0, -2, 0, -1)).toBe(1);
  });

  it("une broche de transistor compte comme un bras", () => {
    // Transistor en (0,0), grille en haut : sa broche arrive en (0,-1).
    const c = new Circuit();
    c.placeComp(0, 0, comp("nmos", 0));
    c.layWire(-2, -1, 2, -1);
    c.placeComp(-2, -1, comp("switch", 0, true));
    // Trois bras en (0,-1) : la broche est reliée à la piste.
    expect(edgeValue(c, 0, 0, 0, -1)).toBe(1);

    // Un quatrième bras en face de la broche : la piste horizontale ne fait plus que croiser.
    c.wires.add(edgeKey(0, -1, 0, -2));
    expect(edgeValue(c, 0, 0, 0, -1)).toBeNull();
    c.addPoint(0, -1);
    expect(edgeValue(c, 0, 0, 0, -1)).toBe(1);
  });
});

describe("un T déjà relié le reste quand un quatrième bras arrive", () => {
  /** Une barre alimentée de (-2,-1) à (2,-1) et un pied qui monte depuis (0,-1). */
  function tee(): Circuit {
    const c = new Circuit();
    c.layWire(-2, -1, 2, -1);
    c.placeComp(-2, -1, comp("switch", 0, true));
    c.layWire(0, -1, 0, -3);
    return c;
  }
  const footIsPowered = (c: Circuit) => edgeValue(c, 0, -2, 0, -3) === 1;

  it("une piste tracée à travers le T, dans l'axe du pied", () => {
    const c = tee();
    c.layWire(0, -3, 0, 2);
    expect(c.points.has("0,-1")).toBe(true);
    expect(footIsPowered(c)).toBe(true);
    expect(edgeValue(c, 0, 1, 0, 2)).toBe(1);
  });

  it("une broche de transistor posée sur le T", () => {
    const c = tee();
    c.placeComp(0, 0, comp("nmos", 0));
    expect(c.points.has("0,-1")).toBe(true);
    expect(footIsPowered(c)).toBe(true);
    expect(edgeValue(c, 0, 0, 0, -1)).toBe(1);
  });

  it("une broche qui arrive sur le T en tournant le transistor", () => {
    const c = tee();
    c.placeComp(0, 0, comp("nmos", 2)); // grille en bas : pas de broche vers le T
    expect(c.points.has("0,-1")).toBe(false);
    c.rotateComp("0,0");
    expect(c.points.has("0,-1")).toBe(true);
    expect(footIsPowered(c)).toBe(true);
  });
});

describe("arrêt sur court-circuit", () => {
  it("s'arrête, puis s'arrête de nouveau si on relance sans avoir corrigé", () => {
    const c = new Circuit();
    c.layWire(0, 0, 4, 0);
    c.placeComp(0, 0, comp("switch", 0, true));
    c.placeComp(4, 0, comp("switch"));
    c.placeComp(2, 0, comp("switch"));
    const netlist = Netlist.build(c);

    const first = netlist.advance(netlist.blank());
    expect(first.halted).toBe(true);

    // Basculer l'interrupteur relance la simulation, mais le court-circuit est toujours là :
    // les valeurs ne changent pas et l'arrêt doit quand même revenir.
    c.comps.get("2,0")!.on = true;
    const second = netlist.advance(first.values);
    expect(second.changed).toBe(false);
    expect(second.halted).toBe(true);
  });

  it("repart une fois le court-circuit retiré", () => {
    const c = new Circuit();
    c.layWire(0, 0, 4, 0);
    c.placeComp(0, 0, comp("switch", 0, true));
    c.placeComp(4, 0, comp("switch"));
    expect(Netlist.build(c).advance([null]).halted).toBe(true);

    c.comps.delete("4,0");
    const netlist = Netlist.build(c);
    const fixed = netlist.advance(netlist.blank());
    expect(fixed.halted).toBe(false);
    expect(fixed.values).toEqual([1]);
  });
});

describe("inverseur dessiné sur la grille", () => {
  // P en (0,0) et N en (0,2), grilles à gauche. Sortie sur la broche commune (0,1).
  function inverter(on: boolean): Value {
    const c = new Circuit();
    c.placeComp(0, 0, comp("pmos", 3));
    c.placeComp(0, 2, comp("nmos", 3));
    c.placeComp(0, -1, comp("switch", 0, true));
    c.placeComp(0, 3, comp("switch"));
    c.layWire(-1, 0, -1, 2);
    c.layWire(-2, 1, -1, 1);
    c.placeComp(-2, 1, comp("switch", 0, on));
    c.layWire(0, 1, 2, 1);
    c.placeComp(2, 1, comp("output"));
    const netlist = Netlist.build(c);
    return netlist.settle(netlist.blank())[netlist.netOfComp.get("2,1")!]!;
  }

  it("entrée à 0 : sortie à 1", () => expect(inverter(false)).toBe(1));
  it("entrée à 1 : sortie à 0", () => expect(inverter(true)).toBe(0));
});

describe("moteur, sur une liste de fils écrite à la main", () => {
  const VDD = 0;
  const GND = 1;
  const power = () => [
    { net: VDD, comp: comp("switch", 0, true) },
    { net: GND, comp: comp("switch") },
  ];
  const make = (netCount: number, extra: Pick<Netlist, "drivers" | "transistors">): Netlist =>
    new Netlist({ netCount, ...extra });

  it("une grille à null ne fait conduire ni le type N ni le type P", () => {
    const [gate, out] = [2, 3];
    for (const kind of ["nmos", "pmos"] as const) {
      const netlist = make(4, { drivers: power(), transistors: [{ kind, gate, a: VDD, b: out }] });
      expect(netlist.settle(netlist.blank())[out]).toBeNull();
    }
  });

  it("porte NON-ET", () => {
    const [a, b, y, mid] = [2, 3, 4, 5];
    const inA = comp("switch");
    const inB = comp("switch");
    const netlist = make(6, {
      drivers: [...power(), { net: a, comp: inA }, { net: b, comp: inB }],
      transistors: [
        { kind: "pmos", gate: a, a: VDD, b: y },
        { kind: "pmos", gate: b, a: VDD, b: y },
        { kind: "nmos", gate: a, a: y, b: mid },
        { kind: "nmos", gate: b, a: mid, b: GND },
      ],
    });
    const table: [boolean, boolean, Value][] = [
      [false, false, 1],
      [false, true, 1],
      [true, false, 1],
      [true, true, 0],
    ];
    for (const [x, z, expected] of table) {
      inA.on = x;
      inB.on = z;
      expect(netlist.settle(netlist.blank())[y]).toBe(expected);
    }
  });

  it("une bascule garde sa valeur quand on relâche l'entrée", () => {
    // Bascule SR : deux portes NON-OU croisées. Q = NON-OU(R, QN), QN = NON-OU(S, Q).
    const [s, r, q, qn, m1, m2] = [2, 3, 4, 5, 6, 7];
    const set = comp("switch");
    const reset = comp("switch");
    const nor = (x: number, z: number, y: number, mid: number): Netlist["transistors"] => [
      { kind: "pmos", gate: x, a: VDD, b: mid },
      { kind: "pmos", gate: z, a: mid, b: y },
      { kind: "nmos", gate: x, a: y, b: GND },
      { kind: "nmos", gate: z, a: y, b: GND },
    ];
    const netlist = make(8, {
      drivers: [...power(), { net: s, comp: set }, { net: r, comp: reset }],
      transistors: [...nor(r, qn, q, m1), ...nor(s, q, qn, m2)],
    });

    let values = netlist.blank();
    const run = () => (values = netlist.settle(values));

    set.on = true;
    expect(run()[q]).toBe(1);
    set.on = false;
    expect(run()[q]).toBe(1); // mémorisé
    expect(values[qn]).toBe(0);

    reset.on = true;
    expect(run()[q]).toBe(0);
    reset.on = false;
    expect(run()[q]).toBe(0); // mémorisé
    expect(values[qn]).toBe(1);
    expect(hasError(values)).toBe(false);
  });
});

describe("sens du courant pour l'animation", () => {
  // Deux transistors N en série entre un 1 (fil 0) et le fil 2, grilles à 1 (fil 3).
  const chain = (level: boolean): Netlist =>
    new Netlist({
    netCount: 4,
    drivers: [
      { net: 0, comp: comp("switch", 0, level) },
      { net: 3, comp: comp("switch", 0, true) },
    ],
    transistors: [
      { kind: "nmos", gate: 3, a: 0, b: 1 },
      { kind: "nmos", gate: 3, a: 2, b: 1 },
    ],
  });
  const ways = (netlist: Netlist) => netlist.flows(netlist.settle(netlist.blank()));

  it("un 1 s'éloigne de ce qui l'impose", () => expect(ways(chain(true))).toEqual([1, -1]));
  it("un 0 y retourne", () => expect(ways(chain(false))).toEqual([-1, 1]));
  it("rien ne circule dans un transistor bloqué", () => {
    const netlist = chain(true);
    netlist.drivers[1]!.comp.on = false;
    expect(ways(netlist)).toEqual([0, 0]);
  });
});

describe("horloge", () => {
  /** Un diviseur par deux tout en NAND : sa sortie change à chaque cycle d'horloge. */
  function divider() {
    let count = 2;
    const transistors: Netlist["transistors"] = [];
    const net = () => count++;
    const nand = (a: number, b: number, y = net()) => {
      const mid = net();
      transistors.push({ kind: "pmos", gate: a, a: 0, b: y }, { kind: "pmos", gate: b, a: 0, b: y });
      transistors.push({ kind: "nmos", gate: a, a: y, b: mid }, { kind: "nmos", gate: b, a: mid, b: 1 });
      return y;
    };
    const [clk, reset] = [net(), net()];
    const latch = (d: number, enable: number) => {
      const [q, nq] = [net(), net()];
      const set = nand(d, enable);
      const clear = nand(set, enable);
      nand(set, nq, q);
      nand(clear, q, nq);
      return q;
    };
    const back = net();
    const notD = nand(back, reset);
    const master = latch(nand(notD, notD), nand(clk, clk));
    const out = latch(master, clk);
    nand(out, out, back);
    const release = comp("switch");
    const netlist = new Netlist({
      netCount: count,
      transistors,
      drivers: [
        { net: 0, comp: comp("switch", 0, true) },
        { net: 1, comp: comp("switch") },
        { net: clk, comp: comp("clock") },
        { net: reset, comp: release },
      ],
    });
    const sim = new Simulation();
    sim.netlist = netlist;
    sim.values = netlist.blank();
    sim.speed = "hz10";
    return { sim, release, out };
  }

  it("un diviseur par deux piloté par l'horloge : la sortie change à chaque cycle", () => {
    const { sim, release, out } = divider();
    const cycle = () => {
      for (let i = 0; i < 2; i++) sim.tick(100);
      sim.tick(0); // propage le dernier front
      return sim.values[out];
    };
    cycle();
    cycle(); // remise à zéro maintenue pendant deux cycles
    release.on = true;
    const seen = [cycle(), cycle(), cycle(), cycle()];
    expect(seen.every((v) => v === 0 || v === 1)).toBe(true);
    expect(seen[1]).not.toBe(seen[0]);
    expect(seen[2]).toBe(seen[0]);
    expect(seen[3]).toBe(seen[1]);
  });

  it("à 10 Hz, une seconde de battements fait vingt fronts", () => {
    const { sim } = divider();
    let fronts = 0;
    for (let i = 0; i < 26; i++) {
      const before = sim.clock;
      sim.tick(40);
      if (sim.clock !== before) fronts++;
    }
    expect(fronts).toBeGreaterThanOrEqual(19);
    expect(fronts).toBeLessThanOrEqual(21);
  });

  it("à la vitesse Max, la phase vue change d'un battement à l'autre", () => {
    const { sim } = divider();
    sim.speed = "max";
    sim.tick(40);
    for (let i = 0; i < 8; i++) {
      const before = sim.clock;
      sim.tick(40);
      expect(sim.clock).not.toBe(before);
    }
  });

  it("en pause rien ne bouge, un pas donne un seul front", () => {
    const { sim } = divider();
    sim.running = false;
    for (let i = 0; i < 5; i++) sim.tick(1000);
    expect(sim.clock).toBe(false);
    sim.stepClock();
    sim.tick(1000);
    expect(sim.clock).toBe(true);
  });

  it("l'horloge attend que les fils soient stables", () => {
    const { sim } = divider();
    sim.speed = "slow";
    sim.tick(1000); // les fils changent : pas de front, même après une longue attente
    expect(sim.clock).toBe(false);
    for (let i = 0; i < 40 && !sim.clock; i++) sim.tick(1000);
    expect(sim.clock).toBe(true);
  });

  it("un composant à horloge posé deux fois suit la même phase", () => {
    const inner = new Circuit();
    inner.placeComp(0, 1, comp("clock"));
    inner.layWire(0, 1, 2, 1);
    inner.placeComp(2, 1, { ...comp("output"), name: "S" });
    const foot: Footprint = { name: "H", w: 4, h: 2, pins: [{ name: "S", kind: "output", side: 1, offset: 1 }] };
    const top = new Circuit();
    for (const y of [0, 5]) top.placeComp(0, y, { ...comp("chip"), ref: "h", foot });
    const sim = new Simulation();
    sim.rebuild(top, () => inner);
    const read = () => ["0,0:S", "0,5:S"].map((key) => sim.pin(key));
    sim.running = false;
    sim.tick();
    expect(read()).toEqual([0, 0]);
    sim.stepClock();
    sim.tick();
    expect(read()).toEqual([1, 1]);
  });
});

describe("bus", () => {
  const input = (value: bigint | number, bits = 8, name = "A"): Comp => ({ ...comp("input"), name, bits, value: BigInt(value) });
  const display = (bits = 8, name = "S"): Comp => ({ ...comp("output"), name, bits });
  const split = (bits = 8, dir: Side = 0): Comp => ({ ...comp("split", dir), bits, foot: splitterFootprint(dir, bits) });
  const run = (c: Circuit, resolve?: (ref: string) => Circuit) => {
    const sim = new Simulation();
    sim.rebuild(c, resolve ?? (() => null));
    sim.tick();
    return sim;
  };
  /** Entrée, peigne, une piste par bit, peigne, afficheur. */
  function through(bits: number, value: bigint) {
    const c = new Circuit();
    c.placeComp(0, 0, input(value, bits));
    c.placeComp(3, 0, split(bits));
    c.placeComp(7, 0, split(bits));
    c.layWire(0, 0, 3, 0);
    for (let bit = 0; bit < bits; bit++) c.layWire(3, bit + 1, 7, bit + 1);
    c.layWire(7, 0, 10, 0);
    c.placeComp(10, 0, display(bits));
    return c;
  }

  it("le peigne tient dans une colonne et tourne dans les quatre sens", () => {
    const at = (dir: Side) => splitterFootprint(dir, 3).pins.map((p) => `${p.name}@${p.side === 0 ? "x" : "y"}${p.offset}`);
    expect(splitterFootprint(0, 3)).toMatchObject({ w: 0, h: 3 });
    expect(splitterFootprint(1, 3)).toMatchObject({ w: 3, h: 0 });
    expect(at(0)).toEqual(["0@y1", "1@y2", "2@y3", "bus@y0"]);
    expect(at(1)).toEqual(["0@x2", "1@x1", "2@x0", "bus@x3"]);
    expect(at(2)).toEqual(["0@y2", "1@y1", "2@y0", "bus@y3"]);
    expect(at(3)).toEqual(["0@x1", "1@x2", "2@x3", "bus@x0"]);
  });

  for (const bits of [2, 16, 64, 256]) {
    it(`${bits} bits : le nombre traverse deux peignes, bit de poids fort compris`, () => {
      const value = (1n << BigInt(bits - 1)) | 1n;
      const c = through(bits, value);
      const saved = c.serialize();
      const back = Circuit.parse(JSON.parse(JSON.stringify(saved)))!;
      expect(back.serialize()).toEqual(saved);
      const sim = run(back);
      expect(sim.bus("10,0")).toBe(value);
      expect(sim.netlist.clashes.size).toBe(0);
      expect(sim.edge(`4,${bits},h`)).toBe(1);
    });
  }

  it("à plat : des interrupteurs rassemblés par un peigne font un nombre", () => {
    const c = new Circuit();
    c.placeComp(4, 0, split(4));
    for (let bit = 0; bit < 4; bit++) {
      c.placeComp(0, bit + 1, comp("switch", 0, bit === 0 || bit === 2));
      c.layWire(0, bit + 1, 4, bit + 1);
    }
    c.layWire(4, 0, 8, 0);
    c.placeComp(8, 0, display(4));
    expect(run(c).bus("8,0")).toBe(5n);
  });

  it("une piste simple ou une autre largeur sur un bus reste débranchée et se signale", () => {
    for (const other of [comp("switch"), input(0, 4, "B")]) {
      const c = new Circuit();
      c.placeComp(0, 0, input(255));
      c.placeComp(4, 0, display());
      c.layWire(0, 0, 4, 0);
      c.layWire(2, 0, 2, 2);
      c.placeComp(2, 2, other);
      const sim = run(c);
      expect(sim.bus("4,0")).toBe(255n);
      expect(sim.halted).toBe(false);
      expect(sim.netlist.clashes.size).toBeGreaterThan(0);
    }
  });

  it("élargir un peigne garde les pistes dont le bit ne bouge pas, le tourner les débranche", () => {
    const c = through(4, 9n);
    expect(c.reshape("3,0", 0, 6)).toBe(true);
    expect(c.wires.has("3,1,h")).toBe(true);
    // Couché, il buterait dans le second peigne : il reste debout.
    expect(c.rotateComp("3,0")).toBe(false);
    c.comps.delete("7,0");
    expect(c.rotateComp("3,0")).toBe(true);
    expect(c.comps.get("3,0")!.foot).toMatchObject({ w: 6, h: 0 });
    expect(c.wires.has("3,1,h")).toBe(false);
  });

  it("un peigne refuse de s'élargir sur un autre bloc", () => {
    const c = new Circuit();
    c.placeComp(0, 0, split(4));
    c.placeComp(0, 8, split(4));
    expect(c.reshape("0,0", 0, 16)).toBe(false);
    expect(c.comps.get("0,0")!.bits).toBe(4);
  });

  it("la première forme des blocs 8 bits est relue", () => {
    const old = { wires: [], points: [], comps: [["0,0", "input", 0, false, "A", 173], ["5,0", "split", 0, false]] };
    const c = Circuit.parse(old)!;
    expect(c.comps.get("0,0")).toMatchObject({ bits: 8, value: 173n });
    expect(c.comps.get("5,0")).toMatchObject({ bits: 8 });
  });
});
