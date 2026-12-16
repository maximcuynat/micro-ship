// Le projet : une arborescence de dossiers et de composants (testable, sans navigateur).
//
// Un composant est un circuit nommé. Posé dans un autre, c'est un rectangle dont les broches
// sont ses Inputs et ses Outputs. Les blocs posés ne gardent que son identifiant : modifier
// un composant change donc tous ses exemplaires.

import {
  Circuit,
  type Footprint,
  type Footprints,
  parseVertex,
  type Pin,
  type Saved,
  type Side,
} from "./model";

/** La forme choisie : taille du rectangle et place des broches, par nom. */
export interface Shape {
  w?: number;
  h?: number;
  pins: Record<string, { side: Side; offset: number }>;
}

export interface Folder {
  type: "folder";
  id: string;
  name: string;
  parent: string | null;
}

export interface Component {
  type: "component";
  id: string;
  name: string;
  parent: string | null;
  circuit: Saved;
  shape: Shape;
  /** Le canvas pas encore enregistré : ni rangé dans l'arborescence, ni posable. */
  draft?: boolean;
}

export type Item = Folder | Component;


export const ITEM_NAME_MAX = 32;
const MIN_SIDE = 2;
const MAX_SIDE = 32;
const DEFAULT_WIDTH = 4;

const newId = () => Math.random().toString(36).slice(2, 10);












/** Les composants posés directement dans un composant. */
const uses = (component: Component): string[] =>
  component.circuit.comps.flatMap(([, kind, , , ref]) => (kind === "chip" && ref ? [ref] : []));




// ---------- Forme ----------

/** Les Inputs et Outputs d'un composant, de haut en bas puis de gauche à droite. */
function portsOf(component: Component) {
  return component.circuit.comps
    .flatMap(([key, kind, , , name, , bits]) =>
      (kind === "input" || kind === "output") && name ? [{ name, kind, bits, ...parseVertex(key) }] : [],
    )
    .sort((a, b) => a.y - b.y || a.x - b.x);
}

const clampSide = (value: number) => Math.min(MAX_SIDE, Math.max(MIN_SIDE, Math.round(value)));

/**
 * La forme d'un composant vu de dehors. Par défaut les Inputs sont à gauche et les Outputs à
 * droite. Une place choisie est respectée si elle est libre et sur le rectangle ; le
 * rectangle s'allonge tout seul quand les broches ne tiennent pas.
 */
export function footprint(component: Component): Footprint {
  const ports = portsOf(component);
  const count = (kind: Pin["kind"]) => ports.filter((port) => port.kind === kind).length;
  let w = clampSide(component.shape.w ?? DEFAULT_WIDTH);
  let h = clampSide(component.shape.h ?? Math.max(count("input"), count("output")) + 1);
  const length = (side: Side) => (side === 0 || side === 2 ? w : h);
  const taken = new Set<string>();
  const pins = new Map<string, Pin>();
  const widths = new Map(ports.map((port) => [port.name, port.bits]));
  const put = (name: string, kind: Pin["kind"], side: Side, offset: number) => {
    taken.add(`${side}:${offset}`);
    const bits = widths.get(name);
    pins.set(name, { name, kind, side, offset, ...(bits && { bits }) });
  };

  for (const { name, kind } of ports) {
    const wanted = component.shape.pins[name];
    if (wanted && wanted.offset >= 1 && wanted.offset < length(wanted.side) && !taken.has(`${wanted.side}:${wanted.offset}`)) {
      put(name, kind, wanted.side, wanted.offset);
    }
  }
  for (const { name, kind } of ports) {
    if (pins.has(name)) continue;
    const side: Side = kind === "input" ? 3 : 1;
    let offset = 1;
    while (taken.has(`${side}:${offset}`)) offset++;
    if (offset >= h) h = offset + 1;
    put(name, kind, side, offset);
  }
  return { name: component.name, w, h, pins: ports.map(({ name }) => pins.get(name)!) };
}

/** Un Input ou un Output renommé garde sa place sur le rectangle. */
export function renamePin(component: Component, from: string, to: string) {
  const place = component.shape.pins[from];
  if (!place) return;
  delete component.shape.pins[from];
  component.shape.pins[to] = place;
}

// ---------- Lecture des circuits ----------



// ---------- Enregistrement ----------


const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;

function parseShape(data: unknown): Shape {
  const shape: Shape = { pins: {} };
  if (!isRecord(data)) return shape;
  if (typeof data.w === "number" && Number.isFinite(data.w)) shape.w = clampSide(data.w);
  if (typeof data.h === "number" && Number.isFinite(data.h)) shape.h = clampSide(data.h);
  if (isRecord(data.pins)) {
    for (const [name, place] of Object.entries(data.pins)) {
      if (!isRecord(place)) continue;
      const { side, offset } = place;
      if ((side === 0 || side === 1 || side === 2 || side === 3) && Number.isInteger(offset)) {
        shape.pins[name] = { side, offset: offset as number };
      }
    }
  }
  return shape;
}

/** Relit un circuit enregistré en gardant ses composants posés, quels qu'ils soient. */
function parseSaved(data: unknown): Saved | null {
  const anything: Footprints = () => ({ name: "", w: MIN_SIDE, h: MIN_SIDE, pins: [] });
  const circuit = Circuit.parse(data, anything);
  return circuit && circuit.serialize();
}

/** Le projet : des dossiers et des composants, rangés dans une arborescence. */
export class Project {
  items: Item[] = [];

  itemById(id: string): Item | undefined {
    return this.items.find((item) => item.id === id);
  }

  components(): Component[] {
    return this.items.filter((item): item is Component => item.type === "component");
  }

  /** Un composant ne peut se contenir ni directement ni à travers un autre. */
  canContain(host: string, ref: string): boolean {
    return host !== ref && this.componentById(ref)?.draft !== true && !!this.componentById(ref) && !this.contains(ref, host);
  }

  /** Les formes qu'on peut poser dans `host`. */
  footprintsFor(host: string): Footprints {
    return (ref) => (this.canContain(host, ref) ? footprint(this.componentById(ref)!) : null);
  }

  serialize() {
    return { version: 3, items: this.items };
  }

  componentById(id: string): Component | undefined {
    const item = this.itemById(id);
    return item?.type === "component" ? item : undefined;
  }

  /** « NAND », puis « NAND 2 »… parmi les éléments du même dossier. */
  private freeName(parent: string | null, wanted: string): string {
    const taken = new Set(this.items.filter((item) => item.parent === parent).map((item) => item.name));
    let name = wanted;
    for (let i = 2; taken.has(name); i++) name = `${wanted} ${i}`;
    return name;
  }

  addFolder(parent: string | null, name = "Dossier"): Folder {
    const folder: Folder = { type: "folder", id: newId(), name: this.freeName(parent, name), parent };
    this.items.push(folder);
    return folder;
  }

  addComponent(
    parent: string | null,
    name = "Composant",
    circuit: Circuit = new Circuit(),
  ): Component {
    const component: Component = {
      type: "component",
      id: newId(),
      name: this.freeName(parent, name),
      parent,
      circuit: circuit.serialize(),
      shape: { pins: {} },
    };
    this.items.push(component);
    return component;
  }

  /** Le brouillon du projet, créé s'il manque. */
  draftOf(): Component {
    let draft = this.components().find((component) => component.draft);
    if (!draft) {
      draft = this.addComponent(null, "Brouillon");
      draft.draft = true;
    }
    return draft;
  }

  /** Efface tout : il ne reste qu'un brouillon vide, qui est rendu. */
  clear(): Component {
    this.items = [];
    return this.draftOf();
  }

  /** Enregistre le brouillon : il devient un composant à la racine. */
  saveDraft(id: string): Component | null {
    const component = this.componentById(id);
    if (!component?.draft) return null;
    delete component.draft;
    component.name = this.freeName(null, "Composant");
    return component;
  }

  renameItem(id: string, name: string): boolean {
    const item = this.itemById(id);
    const next = name.trim().slice(0, ITEM_NAME_MAX);
    if (!item || next === "") return false;
    item.name = next;
    return true;
  }

  /** Vrai si `id` est le dossier `folder` ou se trouve quelque part dedans. */
  private isWithin(id: string | null, folder: string): boolean {
    const seen = new Set<string>();
    for (let current = id; current !== null && !seen.has(current); current = this.itemById(current)?.parent ?? null) {
      if (current === folder) return true;
      seen.add(current);
    }
    return false;
  }

  /** Range un élément dans un dossier (ou à la racine). Un dossier n'entre pas dans lui-même. */
  moveItem(id: string, parent: string | null): boolean {
    const item = this.itemById(id);
    if (!item || item.parent === parent) return false;
    if (parent !== null && (this.itemById(parent)?.type !== "folder" || this.isWithin(parent, id))) return false;
    item.name = this.freeName(parent, item.name);
    item.parent = parent;
    return true;
  }

  /** Vrai si `target` est posé dans `from`, directement ou à travers d'autres. */
  private contains(from: string, target: string, seen = new Set<string>()): boolean {
    if (seen.has(from)) return false;
    seen.add(from);
    const component = this.componentById(from);
    return !!component && uses(component).some((ref) => ref === target || this.contains(ref, target, seen));
  }

  /** Supprime un élément. Renvoie la raison du refus, ou null si c'est fait. */
  removeItem(id: string): string | null {
    const item = this.itemById(id);
    if (!item) return "Élément introuvable.";
    if (item.type === "folder" && this.items.some((other) => other.parent === id)) {
      return "Ce dossier n'est pas vide.";
    }
    if (item.type === "component") {
      const host = this.components().find((other) => other.id !== id && uses(other).includes(id));
      if (host) return `« ${item.name} » est utilisé dans « ${host.name} ».`;
      if (this.components().length === 1) return "Il faut garder au moins un composant.";
    }
    this.items = this.items.filter((other) => other.id !== id);
    return null;
  }

  /** Le circuit d'un composant, avec les formes à jour des composants qu'il contient. */
  circuitOf(id: string): Circuit {
    const component = this.componentById(id);
    return (component && Circuit.parse(component.circuit, this.footprintsFor(id))) || new Circuit();
  }

  /**
   * Ajoute au projet le contenu d'un fichier, sans rien écraser : un projet arrive dans un
   * nouveau dossier, un simple circuit devient un composant. Renvoie le composant à ouvrir,
   * ou null si le fichier n'est ni l'un ni l'autre.
   */
  importData(data: unknown): Component | null {
    const incoming = Project.parse(data);
    if (!incoming) {
      const circuit = Circuit.parse(data);
      return circuit && this.addComponent(null, "Circuit importé", circuit);
    }
    const folder = this.addFolder(null, "Import");
    const ids = new Map(incoming.items.map((item) => [item.id, newId()]));
    // Un brouillon vide n'apporte rien ; un brouillon dessiné arrive comme un composant.
    incoming.items = incoming.items.filter(
      (item) => item.type !== "component" || !item.draft || item.circuit.wires.length + item.circuit.comps.length > 0,
    );
    for (const item of incoming.items) {
      if (item.type === "component") delete item.draft;
      item.id = ids.get(item.id)!;
      item.parent = item.parent === null ? folder.id : ids.get(item.parent)!;
      if (item.type === "component") {
        item.circuit.comps = item.circuit.comps.map((entry) => {
          const [key, kind, dir, on, ref] = entry;
          return kind === "chip" ? [key, kind, dir, on, ids.get(ref ?? "")] : entry;
        });
      }
      this.items.push(item);
    }
    return incoming.components()[0] ?? null;
  }

  /** Relit un projet enregistré. Renvoie null si ce n'en est pas un. */
  static parse(data: unknown): Project | null {
    if (!isRecord(data) || data.version !== 3 || !Array.isArray(data.items)) return null;
    const p = new Project();
    for (const entry of data.items) {
      if (!isRecord(entry)) continue;
      const { type, id, name, parent } = entry;
      if (typeof id !== "string" || typeof name !== "string" || p.itemById(id)) continue;
      const base = { id, name: name.slice(0, ITEM_NAME_MAX), parent: typeof parent === "string" ? parent : null };
      if (type === "folder") p.items.push({ type, ...base });
      else if (type === "component") {
        const circuit = parseSaved(entry.circuit);
        if (!circuit) continue;
        const component: Component = { type, ...base, circuit, shape: parseShape(entry.shape) };
        if (entry.draft === true) component.draft = true;
        p.items.push(component);
      }
    }
    // Un parent disparu ou une boucle de dossiers ramène l'élément à la racine.
    for (const item of p.items) {
      if (item.parent !== null && p.itemById(item.parent)?.type !== "folder") item.parent = null;
      else if (item.parent !== null && item.type === "folder" && p.isWithin(item.parent, item.id)) item.parent = null;
    }
    return p.components().length > 0 ? p : null;
  }
}
