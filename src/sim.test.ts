import { describe, expect, it } from "vitest";
import {
  addPoint,
  createCircuit,
  edgeKey,
  layWire,
  placeComp,
  rotateComp,
  type Circuit,
  type Comp,
  type Kind,
  type Side,
} from "./model";
import { advance, blankValues, buildNetlist, flowDirections, hasError, settle, type Netlist, type Value } from "./sim";

const comp = (kind: Kind, dir: Side = 0, on = false): Comp => ({ kind, dir, on });

/** Valeur stabilisée d'un segment (piste ou broche) du circuit. */
function edgeValue(c: Circuit, x0: number, y0: number, x1: number, y1: number): Value {
  const netlist = buildNetlist(c);
  const values = settle(netlist, blankValues(netlist));
  return values[netlist.netOfEdge.get(edgeKey(x0, y0, x1, y1))!]!;
}

describe("valeur d'un fil", () => {
  it("un fil non alimenté vaut null", () => {
    const c = createCircuit();
    layWire(c, 0, 0, 3, 0);
    expect(edgeValue(c, 0, 0, 1, 0)).toBeNull();
  });

  it("un interrupteur fermé donne 1, ouvert donne 0", () => {
    const c = createCircuit();
    layWire(c, 0, 0, 3, 0);
    placeComp(c, 0, 0, comp("switch", 0, true));
    layWire(c, 0, 2, 3, 2);
    placeComp(c, 3, 2, comp("switch"));
    expect(edgeValue(c, 2, 0, 3, 0)).toBe(1);
    expect(edgeValue(c, 0, 2, 1, 2)).toBe(0);
  });

  it("un 1 et un 0 sur le même fil donnent une erreur, qui disparaît une fois corrigée", () => {
    const c = createCircuit();
    layWire(c, 0, 0, 3, 0);
    placeComp(c, 0, 0, comp("switch", 0, true));
    placeComp(c, 3, 0, comp("switch"));
    const netlist = buildNetlist(c);
    expect(hasError(settle(netlist, blankValues(netlist)))).toBe(true);
    expect(edgeValue(c, 1, 0, 2, 0)).toBe("error");

    c.comps.delete("3,0");
    expect(edgeValue(c, 1, 0, 2, 0)).toBe(1);
  });
});

describe("input", () => {
  it("vaut 0, puis 1 une fois basculé", () => {
    const c = createCircuit();
    layWire(c, 0, 0, 3, 0);
    placeComp(c, 0, 0, comp("input"));
    expect(edgeValue(c, 2, 0, 3, 0)).toBe(0);
    c.comps.get("0,0")!.on = true;
    expect(edgeValue(c, 2, 0, 3, 0)).toBe(1);
  });
});

describe("poussoir", () => {
  it("vaut 1 tant qu'il est enfoncé, 0 une fois relâché", () => {
    const c = createCircuit();
    layWire(c, 0, 0, 3, 0);
    placeComp(c, 0, 0, comp("button"));
    expect(edgeValue(c, 2, 0, 3, 0)).toBe(0);
    c.comps.get("0,0")!.on = true;
    expect(edgeValue(c, 2, 0, 3, 0)).toBe(1);
  });
});

describe("jonctions", () => {
  /** Une piste horizontale alimentée et une piste verticale qui la traverse en (0,0). */
  function cross(): Circuit {
    const c = createCircuit();
    layWire(c, -2, 0, 2, 0);
    placeComp(c, -2, 0, comp("switch", 0, true));
    layWire(c, 0, -2, 0, 2);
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
    addPoint(c, 0, 0);
    expect(edgeValue(c, 0, 1, 0, 2)).toBe(1);
  });

  it("un T se relie tout seul et affiche un point", () => {
    const c = createCircuit();
    layWire(c, -2, 0, 2, 0);
    placeComp(c, -2, 0, comp("switch", 0, true));
    layWire(c, 0, 0, 0, 2);
    expect(edgeValue(c, 0, 1, 0, 2)).toBe(1);
    expect(buildNetlist(c).dots).toMatchObject([{ x: 0, y: 0 }]);
  });

  it("une piste qui se termine sur le côté libre d'un T pose un point, le T reste relié", () => {
    const c = createCircuit();
    layWire(c, -2, 0, 2, 0);
    placeComp(c, -2, 0, comp("switch", 0, true));
    layWire(c, 0, 0, 0, 2);
    layWire(c, 0, -2, 0, 0);
    expect(c.points.has("0,0")).toBe(true);
    expect(edgeValue(c, 0, 1, 0, 2)).toBe(1);
    expect(edgeValue(c, 0, -2, 0, -1)).toBe(1);
  });

  it("une broche de transistor compte comme un bras", () => {
    // Transistor en (0,0), grille en haut : sa broche arrive en (0,-1).
    const c = createCircuit();
    placeComp(c, 0, 0, comp("nmos", 0));
    layWire(c, -2, -1, 2, -1);
    placeComp(c, -2, -1, comp("switch", 0, true));
    // Trois bras en (0,-1) : la broche est reliée à la piste.
    expect(edgeValue(c, 0, 0, 0, -1)).toBe(1);

    // Un quatrième bras en face de la broche : la piste horizontale ne fait plus que croiser.
    c.wires.add(edgeKey(0, -1, 0, -2));
    expect(edgeValue(c, 0, 0, 0, -1)).toBeNull();
    addPoint(c, 0, -1);
    expect(edgeValue(c, 0, 0, 0, -1)).toBe(1);
  });
});

describe("un T déjà relié le reste quand un quatrième bras arrive", () => {
  /** Une barre alimentée de (-2,-1) à (2,-1) et un pied qui monte depuis (0,-1). */
  function tee(): Circuit {
    const c = createCircuit();
    layWire(c, -2, -1, 2, -1);
    placeComp(c, -2, -1, comp("switch", 0, true));
    layWire(c, 0, -1, 0, -3);
    return c;
  }
  const footIsPowered = (c: Circuit) => edgeValue(c, 0, -2, 0, -3) === 1;

  it("une piste tracée à travers le T, dans l'axe du pied", () => {
    const c = tee();
    layWire(c, 0, -3, 0, 2);
    expect(c.points.has("0,-1")).toBe(true);
    expect(footIsPowered(c)).toBe(true);
    expect(edgeValue(c, 0, 1, 0, 2)).toBe(1);
  });

  it("une broche de transistor posée sur le T", () => {
    const c = tee();
    placeComp(c, 0, 0, comp("nmos", 0));
    expect(c.points.has("0,-1")).toBe(true);
    expect(footIsPowered(c)).toBe(true);
    expect(edgeValue(c, 0, 0, 0, -1)).toBe(1);
  });

  it("une broche qui arrive sur le T en tournant le transistor", () => {
    const c = tee();
    placeComp(c, 0, 0, comp("nmos", 2)); // grille en bas : pas de broche vers le T
    expect(c.points.has("0,-1")).toBe(false);
    rotateComp(c, "0,0");
    expect(c.points.has("0,-1")).toBe(true);
    expect(footIsPowered(c)).toBe(true);
  });
});

describe("arrêt sur court-circuit", () => {
  it("s'arrête, puis s'arrête de nouveau si on relance sans avoir corrigé", () => {
    const c = createCircuit();
    layWire(c, 0, 0, 4, 0);
    placeComp(c, 0, 0, comp("switch", 0, true));
    placeComp(c, 4, 0, comp("switch"));
    placeComp(c, 2, 0, comp("switch"));
    const netlist = buildNetlist(c);

    const first = advance(netlist, blankValues(netlist));
    expect(first.halted).toBe(true);

    // Basculer l'interrupteur relance la simulation, mais le court-circuit est toujours là :
    // les valeurs ne changent pas et l'arrêt doit quand même revenir.
    c.comps.get("2,0")!.on = true;
    const second = advance(netlist, first.values);
    expect(second.changed).toBe(false);
    expect(second.halted).toBe(true);
  });

  it("repart une fois le court-circuit retiré", () => {
    const c = createCircuit();
    layWire(c, 0, 0, 4, 0);
    placeComp(c, 0, 0, comp("switch", 0, true));
    placeComp(c, 4, 0, comp("switch"));
    expect(advance(buildNetlist(c), [null]).halted).toBe(true);

    c.comps.delete("4,0");
    const netlist = buildNetlist(c);
    const fixed = advance(netlist, blankValues(netlist));
    expect(fixed.halted).toBe(false);
    expect(fixed.values).toEqual([1]);
  });
});

describe("inverseur dessiné sur la grille", () => {
  // P en (0,0) et N en (0,2), grilles à gauche. Sortie sur la broche commune (0,1).
  function inverter(on: boolean): Value {
    const c = createCircuit();
    placeComp(c, 0, 0, comp("pmos", 3));
    placeComp(c, 0, 2, comp("nmos", 3));
    placeComp(c, 0, -1, comp("switch", 0, true));
    placeComp(c, 0, 3, comp("switch"));
    layWire(c, -1, 0, -1, 2);
    layWire(c, -2, 1, -1, 1);
    placeComp(c, -2, 1, comp("switch", 0, on));
    layWire(c, 0, 1, 2, 1);
    placeComp(c, 2, 1, comp("output"));
    const netlist = buildNetlist(c);
    return settle(netlist, blankValues(netlist))[netlist.netOfComp.get("2,1")!]!;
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
  const make = (netCount: number, extra: Pick<Netlist, "drivers" | "transistors">): Netlist => ({
    netCount,
    netOfEdge: new Map(),
    netOfComp: new Map(),
    netOfPin: new Map(),
    dots: [],
    ...extra,
  });

  it("une grille à null ne fait conduire ni le type N ni le type P", () => {
    const [gate, out] = [2, 3];
    for (const kind of ["nmos", "pmos"] as const) {
      const netlist = make(4, { drivers: power(), transistors: [{ kind, gate, a: VDD, b: out }] });
      expect(settle(netlist, blankValues(netlist))[out]).toBeNull();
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
      expect(settle(netlist, blankValues(netlist))[y]).toBe(expected);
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

    let values = blankValues(netlist);
    const run = () => (values = settle(netlist, values));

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
  const chain = (level: boolean): Netlist => ({
    netCount: 4,
    netOfEdge: new Map(),
    netOfComp: new Map(),
    netOfPin: new Map(),
    dots: [],
    drivers: [
      { net: 0, comp: comp("switch", 0, level) },
      { net: 3, comp: comp("switch", 0, true) },
    ],
    transistors: [
      { kind: "nmos", gate: 3, a: 0, b: 1 },
      { kind: "nmos", gate: 3, a: 2, b: 1 },
    ],
  });
  const ways = (netlist: Netlist) => flowDirections(netlist, settle(netlist, blankValues(netlist)));

  it("un 1 s'éloigne de ce qui l'impose", () => expect(ways(chain(true))).toEqual([1, -1]));
  it("un 0 y retourne", () => expect(ways(chain(false))).toEqual([-1, 1]));
  it("rien ne circule dans un transistor bloqué", () => {
    const netlist = chain(true);
    netlist.drivers[1]!.comp.on = false;
    expect(ways(netlist)).toEqual([0, 0]);
  });
});
