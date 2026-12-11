import { describe, expect, it } from "vitest";
import {
  addWire,
  createCircuit,
  emptySelection,
  extract,
  hitAt,
  insertClip,
  layWire,
  parse,
  placeComp,
  removeSelection,
  selectInZone,
  serialize,
  type Comp,
} from "./model";

const nmos = (dir: Comp["dir"] = 0): Comp => ({ kind: "nmos", dir, on: false });

describe("règles de pose", () => {
  it("aucune piste ne touche le centre d'un transistor", () => {
    const c = createCircuit();
    placeComp(c, 0, 0, nmos());
    expect(addWire(c, 0, 0, 1, 0)).toBe(false);
    expect(addWire(c, 1, 0, 2, 0)).toBe(true);
    expect([...c.wires]).toEqual(["1,0,h"]);
  });

  it("poser un transistor retire les pistes qui touchaient son centre", () => {
    const c = createCircuit();
    layWire(c, -2, 0, 2, 0);
    placeComp(c, 0, 0, nmos());
    expect([...c.wires].sort()).toEqual(["-2,0,h", "1,0,h"]);
  });

  it("un transistor remplace celui qu'il chevauche", () => {
    const c = createCircuit();
    placeComp(c, 0, 0, nmos());
    placeComp(c, 1, 0, nmos());
    expect([...c.comps.keys()]).toEqual(["1,0"]);
  });
});

describe("cible sous le curseur", () => {
  it("trouve le bloc, puis la piste, puis rien", () => {
    const c = createCircuit();
    layWire(c, 0, 0, 3, 0);
    placeComp(c, 0, 0, { kind: "source", dir: 0, on: false });
    expect(hitAt(c, 0.1, -0.1)).toEqual({ type: "comp", key: "0,0" });
    expect(hitAt(c, 1.5, 0.1)).toEqual({ type: "wire", key: "1,0,h" });
    expect(hitAt(c, 1.5, 0.45)).toBeNull();
  });

  it("trouve une piste verticale même tout près d'une intersection", () => {
    const c = createCircuit();
    layWire(c, 0, 0, 0, 1);
    expect(hitAt(c, 0.2, 0.1)).toEqual({ type: "wire", key: "0,0,v" });
  });
});

describe("sélection, déplacement et copie", () => {
  function sample() {
    const c = createCircuit();
    layWire(c, 0, 0, 2, 0);
    placeComp(c, 2, 0, { kind: "switch", dir: 0, on: true });
    layWire(c, 0, 5, 2, 5); // hors de la zone
    return c;
  }

  it("la zone prend les blocs dedans et les pistes entièrement dedans", () => {
    const sel = selectInZone(sample(), -0.5, -0.5, 2.5, 0.5);
    expect([...sel.wires].sort()).toEqual(["0,0,h", "1,0,h"]);
    expect([...sel.comps]).toEqual(["2,0"]);
  });

  it("déplacer : retirer puis réinsérer décalé garde le même contenu", () => {
    const c = sample();
    const sel = selectInZone(c, -0.5, -0.5, 2.5, 0.5);
    const clip = extract(c, sel);
    removeSelection(c, sel);
    const moved = insertClip(c, clip, 3, 1);
    expect([...moved.wires].sort()).toEqual(["3,1,h", "4,1,h"]);
    expect(c.comps.get("5,1")).toEqual({ kind: "switch", dir: 0, on: true });
    expect(c.comps.has("2,0")).toBe(false);
    expect(c.wires.has("0,5,h")).toBe(true);
  });

  it("coller ne modifie pas l'original et donne des blocs indépendants", () => {
    const c = sample();
    const clip = extract(c, selectInZone(c, -0.5, -0.5, 2.5, 0.5));
    expect([clip.x, clip.y]).toEqual([0, 0]);
    insertClip(c, clip, 0, 2);
    c.comps.get("2,2")!.on = false;
    expect(c.comps.get("2,0")!.on).toBe(true);
    expect(c.wires.has("0,0,h")).toBe(true);
  });

  it("une sélection vide ne copie rien", () => {
    expect(extract(sample(), emptySelection())).toMatchObject({ wires: [], comps: [], points: [] });
  });
});

describe("enregistrement", () => {
  it("un export puis un import redonne le même circuit", () => {
    const c = createCircuit();
    placeComp(c, 0, 0, { kind: "pmos", dir: 3, on: false });
    placeComp(c, 4, 4, { kind: "switch", dir: 0, on: true });
    layWire(c, -3, 0, -1, 0);
    layWire(c, -2, -2, -2, 2);
    c.points.add("-2,0");
    const text = JSON.stringify(serialize(c));
    expect(JSON.stringify(serialize(parse(JSON.parse(text))!))).toBe(text);
  });

  it("un poussoir enfoncé est enregistré et relu relâché, un interrupteur garde son état", () => {
    const c = createCircuit();
    placeComp(c, 0, 0, { kind: "button", dir: 0, on: true });
    placeComp(c, 2, 0, { kind: "switch", dir: 0, on: true });
    const reloaded = parse(JSON.parse(JSON.stringify(serialize(c))))!;
    expect(reloaded.comps.get("0,0")!.on).toBe(false);
    expect(reloaded.comps.get("2,0")!.on).toBe(true);
  });

  it("relit un ancien enregistrement : les transistors deviennent des transistors N", () => {
    const c = parse({ wires: ["0,0,h"], transistors: [["5,5", 1]] })!;
    expect(c.comps.get("5,5")).toEqual({ kind: "nmos", dir: 1, on: false });
    expect(c.wires.has("0,0,h")).toBe(true);
  });

  it("refuse ce qui n'est pas un circuit et ignore les entrées invalides", () => {
    expect(parse(null)).toBeNull();
    expect(parse({ foo: 1 })).toBeNull();
    const c = parse({
      wires: ["0,0,h", "pas une piste", 42, "5,5,h"],
      comps: [["5,5", "nmos", 0, false], ["x", "nmos", 0, false], ["1,1", "laser", 0, false]],
      points: ["5,5", "9,9"],
    })!;
    // La piste "5,5,h" touche le centre du transistor, et le point "5,5" est dessus : refusés.
    expect([...c.wires]).toEqual(["0,0,h"]);
    expect([...c.comps.keys()]).toEqual(["5,5"]);
    expect([...c.points]).toEqual(["9,9"]);
  });
});
