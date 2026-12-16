import { describe, expect, it } from "vitest";
import {
  Circuit,
  type Comp,
  type Kind,
} from "./model";
import {
  type Component,
  footprint,
  Project,
  renamePin,
} from "./project";
import { Netlist, Simulation } from "./sim";

const block = (kind: Kind, on = false, name?: string): Comp => ({ kind, dir: 0, on, name });

/** Inverseur : entrée A à gauche, sortie S à droite, alimenté par deux interrupteurs internes. */
function inverter(): Circuit {
  const c = new Circuit();
  c.placeComp(0, 0, { kind: "pmos", dir: 3, on: false });
  c.placeComp(0, 2, { kind: "nmos", dir: 3, on: false });
  c.placeComp(0, -1, block("switch", true));
  c.placeComp(0, 3, block("switch"));
  c.layWire(-1, 0, -1, 2);
  c.layWire(-2, 1, -1, 1);
  c.placeComp(-2, 1, block("input", false, "A"));
  c.layWire(0, 1, 2, 1);
  c.placeComp(2, 1, block("output", false, "S"));
  return c;
}

function chip(p: Project, host: string, ref: Component): Comp {
  return { kind: "chip", dir: 0, on: false, ref: ref.id, foot: p.footprintsFor(host)(ref.id)! };
}

/** `count` inverseurs en série entre un input IN et un output OUT. */
function chain(count: number, on: boolean) {
  const p = new Project();
  const not = p.addComponent(null, "NOT", inverter());
  const main = p.addComponent(null, "Main");
  const c = new Circuit();
  c.placeComp(0, 1, block("input", on, "IN"));
  // Forme par défaut : 4 de large, 2 de haut, broches à mi-hauteur.
  for (let i = 0; i < count; i++) c.placeComp(2 + i * 6, 0, chip(p, main.id, not));
  c.layWire(0, 1, 2, 1);
  for (let i = 1; i < count; i++) c.layWire(i * 6, 1, 2 + i * 6, 1);
  c.layWire(count * 6, 1, count * 6 + 2, 1);
  c.placeComp(count * 6 + 2, 1, block("output", false, "OUT"));
  main.circuit = c.serialize();
  const netlist = Netlist.build(p.circuitOf(main.id), (ref) => p.circuitOf(ref));
  const values = netlist.settle(netlist.blank());
  return { p, not, main, netlist, out: values[netlist.netOfComp.get(`${count * 6 + 2},1`)!] };
}

describe("composants posés", () => {
  it("forme par défaut : inputs à gauche, outputs à droite", () => {
    const p = new Project();
    expect(footprint(p.addComponent(null, "NOT", inverter()))).toEqual({
      name: "NOT",
      w: 4,
      h: 2,
      pins: [
        { name: "A", kind: "input", side: 3, offset: 1 },
        { name: "S", kind: "output", side: 1, offset: 1 },
      ],
    });
  });

  it("un NOT posé inverse, deux en série redonnent l'entrée", () => {
    expect(chain(1, false).out).toBe(1);
    expect(chain(1, true).out).toBe(0);
    expect(chain(2, false).out).toBe(0);
    expect(chain(2, true).out).toBe(1);
  });

  it("un composant fait de composants : deux NOT imbriqués redonnent l'entrée", () => {
    for (const on of [false, true]) {
      const { p, main: twice } = chain(2, on); // « Main » contient ici deux NOT entre IN et OUT
      const top = p.addComponent(null, "Haut");
      const c = new Circuit();
      c.placeComp(0, 1, block("input", on, "X"));
      c.placeComp(2, 0, chip(p, top.id, twice));
      c.placeComp(8, 1, block("output", false, "Y"));
      c.layWire(0, 1, 2, 1);
      c.layWire(6, 1, 8, 1);
      top.circuit = c.serialize();
      const netlist = Netlist.build(p.circuitOf(top.id), (ref) => p.circuitOf(ref));
      expect(netlist.transistors).toHaveLength(4);
      expect(netlist.settle(netlist.blank())[netlist.netOfComp.get("8,1")!]).toBe(on ? 1 : 0);
    }
  });

  it("les transistors sont mis à plat et l'input interne ne pilote rien", () => {
    const { netlist } = chain(2, true);
    expect(netlist.transistors).toHaveLength(4);
    expect(netlist.drivers.filter(({ comp }) => comp.kind === "input")).toHaveLength(1);
  });

  it("deux exemplaires d'un composant ont des fils distincts", () => {
    const p = new Project();
    const not = p.addComponent(null, "NOT", inverter());
    const main = p.addComponent(null, "Main");
    const c = new Circuit();
    c.placeComp(0, 0, chip(p, main.id, not));
    c.placeComp(0, 10, chip(p, main.id, not));
    main.circuit = c.serialize();
    const netlist = Netlist.build(p.circuitOf(main.id), (ref) => p.circuitOf(ref));
    expect(netlist.netOfPin.get("0,0:S")).not.toBe(netlist.netOfPin.get("0,10:S"));
  });

  it("refuse de se contenir, directement ou non", () => {
    const { p, not, main } = chain(1, false);
    expect(p.canContain(not.id, not.id)).toBe(false);
    expect(p.canContain(not.id, main.id)).toBe(false);
    expect(p.footprintsFor(not.id)(main.id)).toBeNull();
    // Même un fichier trafiqué : la relecture retire le bloc qui fermerait la boucle.
    const loop = { wires: [], comps: [["0,0", "chip", 0, false, main.id]] };
    expect(Circuit.parse(loop, p.footprintsFor(not.id))!.comps.size).toBe(0);
  });

  it("aucune piste n'entre dans un composant, et on ne pose rien dessus", () => {
    const { p, main } = chain(1, false);
    const c = p.circuitOf(main.id);
    c.layWire(4, -2, 4, 4);
    expect(c.wires.has("4,0,v")).toBe(false);
    expect(c.placeComp(3, 1, block("switch"))).toBe(false);
  });

  it("seules les broches d'un composant terminent une pose", () => {
    const { p, main } = chain(1, false);
    const c = p.circuitOf(main.id);
    expect(c.isConnection(2, 1)).toBe(true);
    expect(c.isConnection(4, 0)).toBe(false);
  });

  it("modifier un composant change ses blocs sans effacer les pistes du parent", () => {
    const { p, not, main } = chain(1, false);
    not.shape.w = 8;
    const c = p.circuitOf(main.id);
    expect(c.comps.get("2,0")!.foot!.w).toBe(8);
    expect(c.wires.has("6,1,h")).toBe(true);
  });

  it("une broche renommée garde sa place", () => {
    const p = new Project();
    const not = p.addComponent(null, "NOT", inverter());
    not.shape.pins.A = { side: 0, offset: 2 };
    not.circuit.comps = not.circuit.comps.map((entry) => (entry[4] === "A" ? [entry[0], entry[1], 0, false, "IN"] : entry));
    renamePin(not, "A", "IN");
    expect(footprint(not).pins[0]).toEqual({ name: "IN", kind: "input", side: 0, offset: 2 });
  });
});

describe("arborescence", () => {
  it("un dossier n'entre pas dans son propre sous-dossier", () => {
    const p = new Project();
    const a = p.addFolder(null, "A");
    const b = p.addFolder(a.id, "B");
    expect(p.moveItem(a.id, b.id)).toBe(false);
    expect(p.moveItem(b.id, null)).toBe(true);
  });

  it("refuse de supprimer un composant utilisé ou un dossier plein", () => {
    const { p, not, main } = chain(1, false);
    const folder = p.addFolder(null);
    p.moveItem(not.id, folder.id);
    expect(p.removeItem(not.id)).toContain("utilisé");
    expect(p.removeItem(folder.id)).toContain("vide");
    expect(p.removeItem(main.id)).toBeNull();
    expect(p.removeItem(not.id)).toContain("au moins un");
  });

  it("un projet exporté puis importé arrive dans un dossier, avec ses liens", () => {
    const { p } = chain(1, true);
    const target = new Project();
    target.addComponent(null, "Existant");
    const data = JSON.parse(JSON.stringify(p.serialize()));
    expect(Project.parse(data)).not.toBeNull();
    target.importData(data);
    const main = target.items.find((item) => item.name === "Main")!;
    const not = target.items.find((item) => item.name === "NOT")!;
    expect(target.componentById(main.id)!.circuit.comps.some((entry) => entry[4] === not.id)).toBe(true);
    expect(target.items).toHaveLength(4);
  });

  it("le brouillon n'est posable qu'une fois enregistré", () => {
    const p = new Project();
    const draft = p.draftOf();
    const host = p.addComponent(null, "Main");
    expect(p.draftOf()).toBe(draft);
    expect(p.canContain(host.id, draft.id)).toBe(false);
    expect(p.saveDraft(draft.id)!.name).toBe("Composant");
    expect(p.canContain(host.id, draft.id)).toBe(true);
    expect(p.draftOf()).not.toBe(draft);
    expect(Project.parse(JSON.parse(JSON.stringify(p.serialize())))!.items.filter((i) => "draft" in i)).toHaveLength(1);
  });

  it("un fichier écrit avant la migration en classes se relit et se réécrit à l'identique", () => {
    const fixture = {
      version: 3,
      items: [
        {
          type: "component",
          id: "a1",
          name: "NOT",
          parent: null,
          circuit: {
            version: 2,
            wires: ["-1,0,v"],
            comps: [
              ["-2,1", "input", 0, false, "A"],
              ["0,0", "pmos", 3, false],
            ],
            points: [],
          },
          shape: { pins: { A: { side: 3, offset: 1 } }, w: 5 },
        },
      ],
    };
    expect(JSON.stringify(Project.parse(JSON.parse(JSON.stringify(fixture)))!.serialize())).toBe(JSON.stringify(fixture));
  });

  it("un ancien fichier d'un seul circuit devient un composant", () => {
    const p = new Project();
    const added = p.importData({ version: 2, wires: ["0,0,h"], comps: [], points: [] })!;
    expect(added.circuit.wires).toEqual(["0,0,h"]);
    expect(p.importData({ foo: 1 })).toBeNull();
  });
});

describe("tout effacer", () => {
  it("il ne reste qu'un brouillon vide", () => {
    const p = new Project();
    p.draftOf().circuit.wires.push("0,0,h");
    const folder = p.addFolder(null);
    p.addComponent(folder.id, "NOT", inverter());
    const draft = p.clear();
    expect(p.items).toEqual([draft]);
    expect(draft.draft).toBe(true);
    expect(draft.circuit).toEqual(new Circuit().serialize());
  });
});

describe("bus à travers les composants", () => {
  const port = (kind: Kind, name: string, value = 0): Comp => ({ ...block(kind, false, name), bits: 16, value: BigInt(value) });

  it("un composant à broches de 8 bits, posé puis imbriqué, transmet son nombre", () => {
    const p = new Project();
    const wire = new Circuit();
    wire.placeComp(0, 0, port("input", "A"));
    wire.placeComp(3, 0, port("output", "S"));
    wire.layWire(0, 0, 3, 0);
    const inner = p.addComponent(null, "FIL", wire);
    expect(footprint(inner).pins.map((pin) => pin.bits)).toEqual([16, 16]);

    /** Pose `ref` entre une entrée et un afficheur, dans un nouveau composant. */
    const around = (name: string, ref: Component, value: number) => {
      const host = p.addComponent(null, name);
      const c = new Circuit();
      c.placeComp(0, 1, port("input", "A", value));
      c.placeComp(2, 0, chip(p, host.id, ref));
      c.placeComp(8, 1, port("output", "S"));
      c.layWire(0, 1, 2, 1);
      c.layWire(6, 1, 8, 1);
      host.circuit = c.serialize();
      return host;
    };
    const middle = around("MILIEU", inner, 0);
    const top = around("HAUT", middle, 40_201);
    const sim = new Simulation();
    sim.rebuild(p.circuitOf(top.id), (ref) => p.circuitOf(ref));
    sim.tick();
    expect(sim.bus("8,1")).toBe(40_201n);
    expect(sim.netlist.clashes.size).toBe(0);
  });
});
