import { describe, expect, it } from "vitest";
import { Circuit, emptySelection, splitterFootprint, type Comp, parseVertex, pinPosition, pinSides, DX, DY, isTransistor, vertexKey, type Selection } from "./model";
import { drawPath, moveSelection, route } from "./route";
import { Netlist } from "./sim";

const sw = (): Comp => ({ kind: "switch", dir: 0, on: false });
const out = (): Comp => ({ kind: "output", dir: 0, on: false });
const nmos = (dir: 0 | 1 | 2 | 3 = 3): Comp => ({ kind: "nmos", dir, on: false });

/**
 * Qui est relié à qui : les broches des blocs, regroupées par net. Chaque broche est nommée
 * par son bloc (dans l'ordre d'enregistrement avant déplacement) pour rester comparable.
 */
function partition(c: Circuit, names: Map<string, string>): string {
  const parent = new Map<string, string>();
  const find = (a: string): string => {
    const p = parent.get(a) ?? a;
    if (p === a) return a;
    const root = find(p);
    parent.set(a, root);
    return root;
  };
  const union = (a: string, b: string) => parent.set(find(a), find(b));
  for (const key of c.wires) {
    const [xs, ys, dir] = key.split(",");
    const [x, y] = [Number(xs), Number(ys)];
    const ends = dir === "h" ? [[x, y], [x + 1, y]] : [[x, y], [x, y + 1]];
    const axis = dir!;
    const node = (px: number, py: number) => {
      const k = vertexKey(px, py);
      const arms = c.armsAt(px, py).filter(Boolean).length;
      // Croisement sans point : les deux axes restent séparés.
      return arms === 4 && !c.points.has(k) && !c.comps.has(k) ? `${k}:${axis}` : k;
    };
    union(node(ends[0]![0]!, ends[0]![1]!), node(ends[1]![0]!, ends[1]![1]!));
  }
  const pins: [string, string][] = [];
  for (const [key, comp] of c.comps) {
    const { x, y } = parseVertex(key);
    const at = comp.foot
      ? comp.foot.pins.map((pin) => pinPosition(x, y, comp.foot!, pin))
      : isTransistor(comp)
        ? pinSides(comp).map((side) => ({ x: x + DX[side], y: y + DY[side] }))
        : [{ x, y }];
    at.forEach((v, i) => {
      // Sur un croisement sans point, la broche d'un transistor n'est reliée que sur son axe.
      const k = vertexKey(v.x, v.y);
      const split = isTransistor(comp) && c.armsAt(v.x, v.y).filter(Boolean).length === 4 && !c.points.has(k) && !c.comps.has(k);
      pins.push([`${names.get(key)}.${i}`, split ? `${k}:${v.y === y ? "h" : "v"}` : k]);
    });
  }
  const nets = new Map<string, string[]>();
  for (const [pin, vertex] of pins) {
    const root = find(vertex);
    nets.set(root, [...(nets.get(root) ?? []), pin]);
  }
  return [...nets.values()].map((net) => net.sort().join(" ")).sort().join(" | ");
}

/** Les nets d'au moins deux broches, réduits aux broches qui étaient déjà branchées. */
function links(partitioned: string, wired: Set<string>): string {
  return partitioned
    .split(" | ")
    .map((net) => net.split(" ").filter((pin) => wired.has(pin)))
    .filter((net) => net.length > 1)
    .map((net) => net.join(" "))
    .sort()
    .join(" | ");
}

/**
 * Essaie tous les décalages : chaque déplacement accepté garde les mêmes liaisons. Une broche
 * qui était en l'air peut s'enficher en arrivant ; celles qui étaient branchées ne gagnent rien.
 */
function sweep(c: Circuit, selection: Selection, range = 6) {
  const names = new Map([...c.comps.keys()].map((key, i) => [key, `c${i}`]));
  const before = partition(c, names);
  const wired = new Set(before.split(" | ").filter((net) => net.includes(" ")).flatMap((net) => net.split(" ")));
  let accepted = 0;
  for (let dy = -range; dy <= range; dy++) {
    for (let dx = -range; dx <= range; dx++) {
      const result = moveSelection(c, selection, dx, dy);
      if (!result) continue;
      accepted++;
      const renamed = new Map<string, string>();
      for (const [key, name] of names) {
        const { x, y } = parseVertex(key);
        renamed.set(selection.comps.has(key) ? vertexKey(x + dx, y + dy) : key, name);
      }
      expect(links(partition(result.circuit, renamed), wired), `décalage ${dx},${dy} choix ${JSON.stringify([[...selection.comps], [...selection.wires]])} noms ${JSON.stringify([...names])}`).toBe(links(before, wired));
      expect(result.circuit.comps.size, `blocs ${dx},${dy}`).toBe(c.comps.size);
    }
  }
  return accepted;
}

const pick = (comps: string[] = [], points: string[] = [], wires: string[] = []): Selection => ({
  comps: new Set(comps),
  points: new Set(points),
  wires: new Set(wires),
});

describe("route", () => {
  it("fait un seul angle, en commençant par l'axe demandé", () => {
    const c = new Circuit();
    const corner = (axis: "h" | "v") => route(c, { x: 0, y: 0 }, { x: 3, y: 2 }, axis)!;
    expect(corner("h")[3]).toEqual({ x: 3, y: 0 });
    expect(corner("v")[2]).toEqual({ x: 0, y: 2 });
  });

  it("l'angle ne se pose pas sur une piste existante", () => {
    const c = new Circuit();
    c.layWire(3, -2, 3, 0); // finit là où serait le coude
    const path = route(c, { x: 0, y: 0 }, { x: 5, y: 2 }, "h")!;
    expect(path.map((v) => vertexKey(v.x, v.y))).not.toContain("3,0");
  });

  it("contourne un composant", () => {
    const c = new Circuit();
    c.placeComp(2, -2, { kind: "chip", dir: 0, on: false, ref: "x", foot: { name: "x", w: 2, h: 4, pins: [] } });
    const path = drawPath(c, { x: 0, y: 0 }, { x: 5, y: 0 }, "h")!;
    expect(path.length).toBeGreaterThan(6);
    for (let i = 1; i < path.length; i++) {
      expect(c.wireAllowed(path[i - 1]!.x, path[i - 1]!.y, path[i]!.x, path[i]!.y)).toBe(true);
    }
  });
});

describe("déplacement", () => {
  it("la piste suit le bloc déplacé", () => {
    const c = new Circuit();
    c.placeComp(0, 0, sw());
    c.placeComp(5, 0, out());
    c.layWire(0, 0, 5, 0);
    const moved = moveSelection(c, pick(["5,0"]), 0, 3)!;
    expect(moved.circuit.wires.size).toBe(8);
    expect(sweep(c, pick(["5,0"]))).toBeGreaterThan(100);
  });

  it("chaque point d'accroche garde son côté", () => {
    const c = new Circuit();
    c.placeComp(0, 0, sw());
    c.placeComp(5, 0, out());
    c.layWire(0, 0, 5, 0); // part à droite de l'interrupteur, arrive à gauche de la sortie
    let accepted = 0;
    for (let dy = -6; dy <= 6; dy++) {
      for (let dx = -12; dx <= 6; dx++) {
        const moved = moveSelection(c, pick(["5,0"]), dx, dy)?.circuit;
        if (!moved) continue;
        accepted++;
        expect(moved.armsAt(0, 0).map(Boolean), `${dx},${dy}`).toEqual([false, true, false, false]);
        expect(moved.armsAt(5 + dx, dy).map(Boolean), `${dx},${dy}`).toEqual([false, false, false, true]);
      }
    }
    expect(accepted).toBeGreaterThan(150);
  });

  it("un transistor garde ses trois branchements", () => {
    const c = new Circuit();
    c.placeComp(4, 4, nmos());
    c.placeComp(0, 4, sw());
    c.placeComp(4, 0, sw());
    c.placeComp(4, 9, out());
    c.layWire(0, 4, 3, 4);
    c.layWire(4, 0, 4, 3);
    c.layWire(4, 5, 4, 9);
    expect(sweep(c, pick(["4,4"]))).toBeGreaterThan(50);
  });

  it("un bloc au milieu d'une dérivation, un point et un croisement", () => {
    const c = new Circuit();
    c.placeComp(0, 0, sw());
    c.placeComp(8, 0, out());
    c.placeComp(4, 4, out());
    c.layWire(0, 0, 8, 0);
    c.layWire(4, 0, 4, 4); // T
    c.layWire(6, -3, 6, 3); // croise sans toucher
    c.placeComp(6, -3, sw());
    c.placeComp(6, 3, out());
    expect(sweep(c, pick(["4,4"]))).toBeGreaterThan(50);
    expect(sweep(c, pick(["0,0"]))).toBeGreaterThan(50);
  });

  it("deux blocs collés sans piste restent reliés", () => {
    const c = new Circuit();
    c.placeComp(3, 3, nmos());
    c.placeComp(2, 3, sw());
    expect(sweep(c, pick(["2,3"]), 4)).toBeGreaterThan(20);
  });

  it("refuse de poser un bloc sur un autre", () => {
    const c = new Circuit();
    c.placeComp(0, 0, sw());
    c.placeComp(3, 0, out());
    expect(moveSelection(c, pick(["0,0"]), 3, 0)).toBeNull();
    c.placeComp(8, 0, nmos());
    expect(moveSelection(c, pick(["0,0"]), 8, 0)).toBeNull();
  });

  it("recalcule la piste qu'un composant recouvre, et laisse les autres", () => {
    const c = new Circuit();
    c.placeComp(0, 0, sw());
    c.placeComp(9, 0, out());
    c.layWire(0, 0, 9, 0);
    c.layWire(0, 9, 9, 9);
    c.placeComp(3, 3, nmos());
    const moved = moveSelection(c, pick(["3,3"]), 0, -3)!;
    expect(moved.circuit.wires.has("3,0,h")).toBe(false);
    for (let x = 0; x < 9; x++) expect(moved.circuit.wires.has(`${x},9,h`)).toBe(true);
    sweep(c, pick(["3,3"]), 4);
  });

  it("un peigne de 16 pistes se déplace sans rien débrancher", () => {
    const c = new Circuit();
    const comb = (): Comp => ({ kind: "split", dir: 0, on: false, bits: 16, foot: splitterFootprint(0, 16) });
    c.placeComp(0, 0, comb());
    c.placeComp(6, 0, comb());
    for (let bit = 1; bit <= 16; bit++) c.layWire(0, bit, 6, bit);
    const accepted = sweep(c, pick(["6,0"]), 4);
    expect(accepted).toBeGreaterThan(5);
  }, 30_000);

  it("la simulation donne le même résultat après déplacement", () => {
    const c = new Circuit();
    c.placeComp(0, 0, { ...sw(), on: true });
    c.placeComp(5, 0, out());
    c.layWire(0, 0, 5, 0);
    const moved = moveSelection(c, pick(["0,0"]), 1, -4)!.circuit;
    const net = Netlist.build(moved, () => null);
    const nets = new Set([...moved.wires].map((key) => net.netOfEdge.get(key)));
    expect(nets.size).toBe(1); // le simulateur voit bien un seul fil entre les deux blocs
  });

  it("une sélection vide ne change rien", () => {
    const c = new Circuit();
    c.layWire(0, 0, 3, 0);
    expect([...moveSelection(c, emptySelection(), 2, 2)!.circuit.wires]).toEqual([...c.wires]);
  });
});

describe("déplacement au hasard", () => {
  it("ne coupe et ne court-circuite jamais rien", () => {
    const seeds = 150;
    for (let seed = 1; seed <= seeds; seed++) {
      let state = seed;
      const next = (n: number) => (state = (state * 48271) % 2147483647) % n;
      const c = new Circuit();
      for (let i = 0; i < 7; i++) {
        const dir = next(4) as 0 | 1 | 2 | 3;
        const split: Comp = { kind: "split", dir, on: false, bits: 3, foot: splitterFootprint(dir, 3) };
        const chip: Comp = {
          kind: "chip", dir: 0, on: false, ref: "x",
          foot: { name: "x", w: 2, h: 2, pins: [{ name: "a", kind: "input", side: 3, offset: 1 }, { name: "s", kind: "output", side: 1, offset: 1 }] },
        };
        const comp = [sw(), out(), nmos(dir), split, chip][next(5)]!;
        c.placeComp(next(12), next(12), comp);
      }
      const keys = [...c.comps.keys()];
      for (let i = 0; i < 6; i++) {
        const path = drawPath(c, parseVertex(keys[next(keys.length)]!), { x: next(12), y: next(12) }, next(2) ? "h" : "v");
        if (path && path.length > 1) c.layPath(path);
      }
      const all = [...c.comps.keys()];
      const zone = c.selectInZone(next(6), next(6), 6 + next(7), 6 + next(7));
      try {
        sweep(c, pick([all[next(all.length)]!]), 3);
        sweep(c, zone, 2);
      } catch (error) {
        throw new Error(`graine ${seed} : ${(error as Error).message} ${JSON.stringify(c.serialize())} ${JSON.stringify({ c: [...zone.comps], w: [...zone.wires], p: [...zone.points] })}`);
      }
    }
  }, 60_000);
});
