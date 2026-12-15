import { describe, expect, it } from "vitest";
import { createCircuit, isConnection, layWire, parse, placeComp, serialize, type Circuit, type Comp, type Kind } from "./model";
import {
  addComponent,
  addFolder,
  canContain,
  circuitOf,
  componentById,
  draftOf,
  saveDraft,
  footprint,
  footprintsFor,
  importData,
  moveItem,
  parseProject,
  removeItem,
  renamePin,
  serializeProject,
  type Component,
  type Project,
} from "./project";
import { blankValues, buildNetlist, settle } from "./sim";

const block = (kind: Kind, on = false, name?: string): Comp => ({ kind, dir: 0, on, name });

/** Inverseur : entrée A à gauche, sortie S à droite, alimenté par deux interrupteurs internes. */
function inverter(): Circuit {
  const c = createCircuit();
  placeComp(c, 0, 0, { kind: "pmos", dir: 3, on: false });
  placeComp(c, 0, 2, { kind: "nmos", dir: 3, on: false });
  placeComp(c, 0, -1, block("switch", true));
  placeComp(c, 0, 3, block("switch"));
  layWire(c, -1, 0, -1, 2);
  layWire(c, -2, 1, -1, 1);
  placeComp(c, -2, 1, block("input", false, "A"));
  layWire(c, 0, 1, 2, 1);
  placeComp(c, 2, 1, block("output", false, "S"));
  return c;
}

function chip(p: Project, host: string, ref: Component): Comp {
  return { kind: "chip", dir: 0, on: false, ref: ref.id, foot: footprintsFor(p, host)(ref.id)! };
}

/** `count` inverseurs en série entre un input IN et un output OUT. */
function chain(count: number, on: boolean) {
  const p: Project = { items: [] };
  const not = addComponent(p, null, "NOT", inverter());
  const main = addComponent(p, null, "Main");
  const c = createCircuit();
  placeComp(c, 0, 1, block("input", on, "IN"));
  // Forme par défaut : 4 de large, 2 de haut, broches à mi-hauteur.
  for (let i = 0; i < count; i++) placeComp(c, 2 + i * 6, 0, chip(p, main.id, not));
  layWire(c, 0, 1, 2, 1);
  for (let i = 1; i < count; i++) layWire(c, i * 6, 1, 2 + i * 6, 1);
  layWire(c, count * 6, 1, count * 6 + 2, 1);
  placeComp(c, count * 6 + 2, 1, block("output", false, "OUT"));
  main.circuit = serialize(c);
  const netlist = buildNetlist(circuitOf(p, main.id), (ref) => circuitOf(p, ref));
  const values = settle(netlist, blankValues(netlist));
  return { p, not, main, netlist, out: values[netlist.netOfComp.get(`${count * 6 + 2},1`)!] };
}

describe("composants posés", () => {
  it("forme par défaut : inputs à gauche, outputs à droite", () => {
    const p: Project = { items: [] };
    expect(footprint(addComponent(p, null, "NOT", inverter()))).toEqual({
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
      const top = addComponent(p, null, "Haut");
      const c = createCircuit();
      placeComp(c, 0, 1, block("input", on, "X"));
      placeComp(c, 2, 0, chip(p, top.id, twice));
      placeComp(c, 8, 1, block("output", false, "Y"));
      layWire(c, 0, 1, 2, 1);
      layWire(c, 6, 1, 8, 1);
      top.circuit = serialize(c);
      const netlist = buildNetlist(circuitOf(p, top.id), (ref) => circuitOf(p, ref));
      expect(netlist.transistors).toHaveLength(4);
      expect(settle(netlist, blankValues(netlist))[netlist.netOfComp.get("8,1")!]).toBe(on ? 1 : 0);
    }
  });

  it("les transistors sont mis à plat et l'input interne ne pilote rien", () => {
    const { netlist } = chain(2, true);
    expect(netlist.transistors).toHaveLength(4);
    expect(netlist.drivers.filter(({ comp }) => comp.kind === "input")).toHaveLength(1);
  });

  it("deux exemplaires d'un composant ont des fils distincts", () => {
    const p: Project = { items: [] };
    const not = addComponent(p, null, "NOT", inverter());
    const main = addComponent(p, null, "Main");
    const c = createCircuit();
    placeComp(c, 0, 0, chip(p, main.id, not));
    placeComp(c, 0, 10, chip(p, main.id, not));
    main.circuit = serialize(c);
    const netlist = buildNetlist(circuitOf(p, main.id), (ref) => circuitOf(p, ref));
    expect(netlist.netOfPin.get("0,0:S")).not.toBe(netlist.netOfPin.get("0,10:S"));
  });

  it("refuse de se contenir, directement ou non", () => {
    const { p, not, main } = chain(1, false);
    expect(canContain(p, not.id, not.id)).toBe(false);
    expect(canContain(p, not.id, main.id)).toBe(false);
    expect(footprintsFor(p, not.id)(main.id)).toBeNull();
    // Même un fichier trafiqué : la relecture retire le bloc qui fermerait la boucle.
    const loop = { wires: [], comps: [["0,0", "chip", 0, false, main.id]] };
    expect(parse(loop, footprintsFor(p, not.id))!.comps.size).toBe(0);
  });

  it("aucune piste n'entre dans un composant, et on ne pose rien dessus", () => {
    const { p, main } = chain(1, false);
    const c = circuitOf(p, main.id);
    layWire(c, 4, -2, 4, 4);
    expect(c.wires.has("4,0,v")).toBe(false);
    expect(placeComp(c, 3, 1, block("switch"))).toBe(false);
  });

  it("seules les broches d'un composant terminent une pose", () => {
    const { p, main } = chain(1, false);
    const c = circuitOf(p, main.id);
    expect(isConnection(c, 2, 1)).toBe(true);
    expect(isConnection(c, 4, 0)).toBe(false);
  });

  it("modifier un composant change ses blocs sans effacer les pistes du parent", () => {
    const { p, not, main } = chain(1, false);
    not.shape.w = 8;
    const c = circuitOf(p, main.id);
    expect(c.comps.get("2,0")!.foot!.w).toBe(8);
    expect(c.wires.has("6,1,h")).toBe(true);
  });

  it("une broche renommée garde sa place", () => {
    const p: Project = { items: [] };
    const not = addComponent(p, null, "NOT", inverter());
    not.shape.pins.A = { side: 0, offset: 2 };
    not.circuit.comps = not.circuit.comps.map((entry) => (entry[4] === "A" ? [entry[0], entry[1], 0, false, "IN"] : entry));
    renamePin(not, "A", "IN");
    expect(footprint(not).pins[0]).toEqual({ name: "IN", kind: "input", side: 0, offset: 2 });
  });
});

describe("arborescence", () => {
  it("un dossier n'entre pas dans son propre sous-dossier", () => {
    const p: Project = { items: [] };
    const a = addFolder(p, null, "A");
    const b = addFolder(p, a.id, "B");
    expect(moveItem(p, a.id, b.id)).toBe(false);
    expect(moveItem(p, b.id, null)).toBe(true);
  });

  it("refuse de supprimer un composant utilisé ou un dossier plein", () => {
    const { p, not, main } = chain(1, false);
    const folder = addFolder(p, null);
    moveItem(p, not.id, folder.id);
    expect(removeItem(p, not.id)).toContain("utilisé");
    expect(removeItem(p, folder.id)).toContain("vide");
    expect(removeItem(p, main.id)).toBeNull();
    expect(removeItem(p, not.id)).toContain("au moins un");
  });

  it("un projet exporté puis importé arrive dans un dossier, avec ses liens", () => {
    const { p } = chain(1, true);
    const target: Project = { items: [] };
    addComponent(target, null, "Existant");
    const data = JSON.parse(JSON.stringify(serializeProject(p)));
    expect(parseProject(data)).not.toBeNull();
    importData(target, data);
    const main = target.items.find((item) => item.name === "Main")!;
    const not = target.items.find((item) => item.name === "NOT")!;
    expect(componentById(target, main.id)!.circuit.comps.some((entry) => entry[4] === not.id)).toBe(true);
    expect(target.items).toHaveLength(4);
  });

  it("le brouillon n'est posable qu'une fois enregistré", () => {
    const p: Project = { items: [] };
    const draft = draftOf(p);
    const host = addComponent(p, null, "Main");
    expect(draftOf(p)).toBe(draft);
    expect(canContain(p, host.id, draft.id)).toBe(false);
    expect(saveDraft(p, draft.id)!.name).toBe("Composant");
    expect(canContain(p, host.id, draft.id)).toBe(true);
    expect(draftOf(p)).not.toBe(draft);
    expect(parseProject(JSON.parse(JSON.stringify(serializeProject(p))))!.items.filter((i) => "draft" in i)).toHaveLength(1);
  });

  it("un ancien fichier d'un seul circuit devient un composant", () => {
    const p: Project = { items: [] };
    const added = importData(p, { version: 2, wires: ["0,0,h"], comps: [], points: [] })!;
    expect(added.circuit.wires).toEqual(["0,0,h"]);
    expect(importData(p, { foo: 1 })).toBeNull();
  });
});
