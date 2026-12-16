// Modèle du circuit, sans aucun accès au navigateur (testable).
//
// Tout vit sur les intersections du quadrillage (coordonnées entières) :
// - une piste est un segment d'une case, posé sur une ligne du quadrillage ;
// - un transistor est centré sur une intersection, ses trois broches rejoignent
//   les intersections voisines ; aucune piste ne touche son centre ;
// - les autres blocs (interrupteur, poussoir, input, output) occupent une seule
//   intersection et se relient à toutes les pistes qui y arrivent ;
// - un composant posé (« chip ») est un rectangle : son coin haut-gauche est sa clé, ses
//   broches sont des intersections de son bord, et aucune piste n'entre dedans ;
// - un point relie deux pistes qui se croisent.

// Côtés : 0 = haut, 1 = droite, 2 = bas, 3 = gauche.
export type Side = 0 | 1 | 2 | 3;
export const SIDES: readonly Side[] = [0, 1, 2, 3];
export const DX = [0, 1, 0, -1] as const;
export const DY = [-1, 0, 1, 0] as const;
export const opposite = (side: Side): Side => ((side + 2) % 4) as Side;
export const quarterTurn = (side: Side): Side => ((side + 1) % 4) as Side;

export const KINDS = ["nmos", "pmos", "switch", "button", "input", "output", "clock", "split", "chip"] as const;
export type Kind = (typeof KINDS)[number];
/** Les blocs qu'un outil de la barre peut poser. Un composant se glisse depuis l'arborescence. */
export const TOOL_KINDS = KINDS.filter((kind): kind is Exclude<Kind, "chip"> => kind !== "chip");

export interface Pin {
  name: string;
  kind: "input" | "output";
  side: Side;
  /** Distance au coin haut-gauche le long du côté, en cases (les coins sont exclus). */
  offset: number;
  /** Broche de bus : son nombre de bits. Absent : un seul. */
  bits?: number;
}

/** La forme d'un composant vu de dehors. */
export interface Footprint {
  name: string;
  w: number;
  h: number;
  pins: Pin[];
}

/** Donne la forme d'un composant, ou null s'il n'existe pas ou ne peut pas être posé ici. */
export type Footprints = (ref: string) => Footprint | null;

export interface Comp {
  kind: Kind;
  /** Côté de la grille (transistors uniquement). */
  dir: Side;
  /** État de l'entrée : interrupteur ou input basculé, ou poussoir enfoncé. */
  on: boolean;
  /** Nom de la broche (input et output uniquement), unique dans le circuit. */
  name?: string;
  /** Répartiteur, input ou output de bus : le nombre de bits. Une piste qui le touche devient un bus. */
  bits?: number;
  /** Nombre porté par un input de bus. */
  value?: bigint;
  /** Composant posé : identifiant de sa définition, et sa forme au moment de la lecture. */
  ref?: string;
  foot?: Footprint;
}

export const NAME_MAX = 8;
export const BUS_MIN = 2;
export const BUS_MAX = 256;
/** Largeur d'un bloc de bus posé sans réglage, et celle des premiers enregistrements. */
export const BUS_DEFAULT = 8;
export const clampBits = (bits: number) => Math.min(BUS_MAX, Math.max(BUS_MIN, Math.round(bits) || BUS_DEFAULT));
/** Le nombre ramené sur `bits` bits. */
export const maskValue = (value: bigint, bits: number) => BigInt.asUintN(bits, value);

/**
 * Le répartiteur sépare un bus en pistes, ou les rassemble : un peigne d'une seule colonne.
 * Le bus entre à un bout, puis il y a une piste par case, à prendre d'un côté ou de l'autre,
 * le bit 0 près du bus. `dir` est le côté où entre le bus.
 */
export function splitterFootprint(dir: Side, bits = BUS_DEFAULT): Footprint {
  const upright = dir === 0 || dir === 2;
  const busFirst = dir === 0 || dir === 3;
  const side: Side = upright ? 3 : 0;
  const at = (step: number) => (busFirst ? step : bits - step);
  const pins: Pin[] = Array.from({ length: bits }, (_, bit) => ({ name: String(bit), kind: "output", side, offset: at(bit + 1) }));
  pins.push({ name: "bus", kind: "input", side, offset: at(0), bits });
  return { name: "", w: upright ? 0 : bits, h: upright ? bits : 0, pins };
}

export const isPort = (comp: Comp | undefined): boolean => comp?.kind === "input" || comp?.kind === "output";





/** Un composant posé et l'endroit où il se trouve. */
export interface ChipHit {
  key: string;
  comp: Comp;
  foot: Footprint;
  x: number;
  y: number;
}

export interface Selection {
  wires: Set<string>;
  comps: Set<string>;
  points: Set<string>;
}

export type Hit = { type: "wire" | "comp" | "point"; key: string };

export const emptySelection = (): Selection => ({ wires: new Set(), comps: new Set(), points: new Set() });

export const isTransistor = (comp: Comp | undefined): boolean => comp?.kind === "nmos" || comp?.kind === "pmos";
/** Côtés où un transistor a une broche : tous sauf l'opposé de la grille. */
export const pinSides = (comp: Comp): Side[] => SIDES.filter((side) => side !== opposite(comp.dir));

// ---------- Clés ----------

export const vertexKey = (x: number, y: number) => `${x},${y}`;

export function parseVertex(key: string) {
  const [xs, ys] = key.split(",");
  return { x: Number(xs), y: Number(ys) };
}

/** Clé du segment entre deux intersections voisines. */
export function edgeKey(x0: number, y0: number, x1: number, y1: number): string {
  return y0 === y1 ? `${Math.min(x0, x1)},${y0},h` : `${x0},${Math.min(y0, y1)},v`;
}

export function wireEnds(key: string) {
  const [xs, ys, dir] = key.split(",");
  const x0 = Number(xs);
  const y0 = Number(ys);
  return dir === "h" ? { x0, y0, x1: x0 + 1, y1: y0 } : { x0, y0, x1: x0, y1: y0 + 1 };
}

// ---------- Composants posés ----------

export function pinPosition(x: number, y: number, foot: Footprint, pin: { side: Side; offset: number }) {
  if (pin.side === 0) return { x: x + pin.offset, y };
  if (pin.side === 2) return { x: x + pin.offset, y: y + foot.h };
  return { x: pin.side === 3 ? x : x + foot.w, y: y + pin.offset };
}


const isPinAt = (chip: ChipHit, x: number, y: number) =>
  chip.foot.pins.some((pin) => {
    const at = pinPosition(chip.x, chip.y, chip.foot, pin);
    return at.x === x && at.y === y;
  });




// ---------- Lecture ----------






// ---------- Modification ----------





const neighbours = (x: number, y: number) => SIDES.map((side) => ({ x: x + DX[side], y: y + DY[side] }));









// ---------- Sélection, déplacement, copie ----------

const setOf = (sel: Selection, type: Hit["type"]) =>
  type === "wire" ? sel.wires : type === "comp" ? sel.comps : sel.points;

export const selectionHas = (sel: Selection, hit: Hit) => setOf(sel, hit.type).has(hit.key);
export const selectionAdd = (sel: Selection, hit: Hit) => void setOf(sel, hit.type).add(hit.key);
export const selectionSize = (sel: Selection) => sel.wires.size + sel.comps.size + sel.points.size;


/** Un morceau de circuit copié, avec son coin haut-gauche comme origine. */
export interface Clip {
  wires: string[];
  comps: [string, Comp][];
  points: string[];
  x: number;
  y: number;
}




// ---------- Enregistrement ----------

export interface Saved {
  version: 2;
  wires: string[];
  /**
   * La cinquième valeur est le nom d'un input ou output, le composant posé, ou la largeur d'un
   * répartiteur. Un input ou output de bus ajoute son nombre (en texte) puis sa largeur.
   */
  comps: [string, Kind, Side, boolean, string?, string?, number?][];
  points: string[];
}


const VERTEX_RE = /^-?\d+,-?\d+$/;
const EDGE_RE = /^-?\d+,-?\d+,[hv]$/;
const isSide = (value: unknown): value is Side => value === 0 || value === 1 || value === 2 || value === 3;
const isKind = (value: unknown): value is Kind => (KINDS as readonly unknown[]).includes(value);
const isVertex = (value: unknown): value is string => typeof value === "string" && VERTEX_RE.test(value);

/** Le dessin : des pistes, des blocs et des points posés sur les intersections du quadrillage. */
export class Circuit {
  /** "x,y,h" relie (x,y) à (x+1,y) ; "x,y,v" relie (x,y) à (x,y+1). */
  wires = new Set<string>();
  /** Blocs, par intersection "x,y". */
  comps = new Map<string, Comp>();
  /** Points de jonction, par intersection "x,y". */
  points = new Set<string>();

  /** Copie le contenu de `source` dans ce circuit (copie profonde). */
  replaceWith(source: Circuit): this {
    this.wires = new Set(source.wires);
    this.points = new Set(source.points);
    this.comps = new Map([...source.comps].map(([key, comp]) => [key, { ...comp }]));
    return this;
  }

  clone(): Circuit {
    return new Circuit().replaceWith(this);
  }

  /** Le composant posé dont le rectangle couvre cette intersection. */
  chipAt(x: number, y: number) {
    for (const [key, comp] of this.comps) {
      if (!comp.foot) continue;
      const at = parseVertex(key);
      if (x >= at.x && x <= at.x + comp.foot.w && y >= at.y && y <= at.y + comp.foot.h) {
        return { key, comp, foot: comp.foot, ...at };
      }
    }
    return null;
  }

  /** Un composant ne se pose que sur une place libre, et aucun bloc ne se pose sur un composant. */
  canPlace(x: number, y: number, comp: Comp): boolean {
    return this.overlapping(x, y, comp).length === 0;
  }

  /**
   * Les quatre bras d'une intersection (haut, droite, bas, gauche) : la clé du segment
   * s'il y a une piste ou une broche de transistor de ce côté, sinon null.
   */
  armsAt(x: number, y: number): (string | null)[] {
    return SIDES.map((side) => {
      const nx = x + DX[side];
      const ny = y + DY[side];
      const key = edgeKey(x, y, nx, ny);
      if (this.wires.has(key)) return key;
      const neighbour = this.comps.get(vertexKey(nx, ny));
      // Le voisin nous présente son côté opposé à `side` : il y a une broche sauf si c'est le dos de sa grille.
      return neighbour && isTransistor(neighbour) && side !== neighbour.dir ? key : null;
    });
  }

  /**
   * Vrai s'il y a déjà de quoi se raccorder ici : un bloc, une broche, une piste ou un point.
   * Une pose de piste qui y arrive est terminée.
   */
  isConnection(x: number, y: number): boolean {
    const key = vertexKey(x, y);
    // Sur un composant posé, seules les broches comptent : le reste du rectangle refuse les pistes.
    const chip = this.chipAt(x, y);
    if (chip) return isPinAt(chip, x, y);
    return this.comps.has(key) || this.points.has(key) || this.armsAt(x, y).some((arm) => arm !== null);
  }

  /**
   * Toutes les cases du même fil : on suit la piste, coudes compris, jusqu'à un bloc, une
   * broche, une jonction ou un bout libre. Un croisement sans point se traverse tout droit.
   */
  wireRun(start: string): string[] {
    const run = new Set([start]);
    const todo = [start];
    while (todo.length > 0) {
      const { x0, y0, x1, y1 } = wireEnds(todo.pop()!);
      for (const [x, y, fromX, fromY] of [
        [x0, y0, x1, y1],
        [x1, y1, x0, y0],
      ] as const) {
        const key = vertexKey(x, y);
        if (this.comps.has(key) || this.points.has(key) || this.chipAt(x, y)) continue;
        const arms = this.armsAt(x, y);
        const count = arms.filter((arm) => arm !== null).length;
        const next =
          count === 2
            ? arms.find((arm) => arm !== null && !run.has(arm))
            : count === 4
              ? arms[SIDES.find((side) => x + DX[side] === 2 * x - fromX && y + DY[side] === 2 * y - fromY)!]
              : null;
        // Un bras sans piste est une broche de transistor : le fil s'arrête là.
        if (next && this.wires.has(next) && !run.has(next)) {
          run.add(next);
          todo.push(next);
        }
      }
    }
    return [...run];
  }

  /** Clé de la piste existante la plus proche d'un point (en cases), si elle est à portée. */
  wireAt(wx: number, wy: number): string | null {
    const rx = Math.round(wx);
    const ry = Math.round(wy);
    const candidates = [
      { key: `${Math.floor(wx)},${ry},h`, dist: Math.abs(wy - ry) },
      { key: `${rx},${Math.floor(wy)},v`, dist: Math.abs(wx - rx) },
    ].sort((a, b) => a.dist - b.dist);
    for (const { key, dist } of candidates) {
      if (dist <= 0.35 && this.wires.has(key)) return key;
    }
    return null;
  }

  /** Ce qui se trouve sous un point (en cases) : un bloc, sinon un point de jonction, sinon une piste. */
  hitAt(wx: number, wy: number): Hit | null {
    const x = Math.round(wx);
    const y = Math.round(wy);
    const key = vertexKey(x, y);
    const reach = Math.max(Math.abs(wx - x), Math.abs(wy - y));
    const comp = this.comps.get(key);
    if (comp && !comp.foot && reach <= (isTransistor(comp) ? 0.5 : 0.4)) return { type: "comp", key };
    for (const [chipKey, chip] of this.comps) {
      if (!chip.foot) continue;
      const at = parseVertex(chipKey);
      if (wx >= at.x - 0.2 && wx <= at.x + chip.foot.w + 0.2 && wy >= at.y - 0.2 && wy <= at.y + chip.foot.h + 0.2) {
        return { type: "comp", key: chipKey };
      }
    }
    if (this.points.has(key) && reach <= 0.3) return { type: "point", key };
    const wire = this.wireAt(wx, wy);
    return wire === null ? null : { type: "wire", key: wire };
  }

  /** Ajoute une piste entre deux intersections voisines. Refusée si elle touche le centre d'un transistor. */
  addWire(x0: number, y0: number, x1: number, y1: number): boolean {
    if (isTransistor(this.comps.get(vertexKey(x0, y0))) || isTransistor(this.comps.get(vertexKey(x1, y1)))) return false;
    if (!this.wireAllowed(x0, y0, x1, y1)) return false;
    this.wires.add(edgeKey(x0, y0, x1, y1));
    return true;
  }

  /**
   * Trace des pistes d'une intersection à une autre en suivant le quadrillage.
   * Les deux extrémités sont des endroits visés par l'utilisateur : si l'une devient
   * un croisement à quatre bras, un point y est posé. Les intersections simplement
   * traversées restent des croisements sans contact.
   */
  layWire(x0: number, y0: number, x1: number, y1: number) {
    const dx = Math.abs(x1 - x0);
    const dy = Math.abs(y1 - y0);
    const sx = x0 < x1 ? 1 : -1;
    const sy = y0 < y1 ? 1 : -1;
    let err = dx - dy;
    let x = x0;
    let y = y0;
    const path = [{ x, y }];
    while (x !== x1 || y !== y1) {
      // Un seul axe par pas : on reste toujours sur une ligne du quadrillage.
      if (2 * err > -dy) {
        err -= dy;
        x += sx;
      } else {
        err += dx;
        y += sy;
      }
      path.push({ x, y });
    }
    this.layPath(path);
  }

  /** Pose les pistes d'un chemin, d'intersections voisines. Seules ses deux extrémités sont visées. */
  layPath(path: { x: number; y: number }[]) {
    this.keepingJoins(path, () => {
      for (let i = 1; i < path.length; i++) this.addWire(path[i - 1]!.x, path[i - 1]!.y, path[i]!.x, path[i]!.y);
    });
    for (const end of [path[0]!, path[path.length - 1]!]) this.joinIfCrossing(end.x, end.y);
  }

  /** Pose un bloc. Il remplace ce qu'il recouvre. Un T sur lequel arrive une broche reste relié. */
  placeComp(x: number, y: number, comp: Comp): boolean {
    if (!this.canPlace(x, y, comp)) return false;
    this.keepingJoins(neighbours(x, y), () => this.putComp(x, y, comp));
    return true;
  }

  /** Tourne un transistor d'un quart de tour, sur place. Un T sur lequel arrive une broche reste relié. */
  /** Renvoie faux si le bloc ne peut pas tourner : rien à tourner, ou pas la place. */
  rotateComp(key: string): boolean {
    const comp = this.comps.get(key);
    if (comp?.kind === "split") {
      return this.reshape(key, quarterTurn(comp.dir), comp.bits!);
    }
    if (!comp || !isTransistor(comp)) return false;
    const { x, y } = parseVertex(key);
    this.keepingJoins(neighbours(x, y), () => {
      comp.dir = quarterTurn(comp.dir);
    });
    return true;
  }

  /**
   * Change l'orientation ou la largeur d'un répartiteur. Les pistes dont la broche change de place
   * sont débranchées. Refusé si la nouvelle forme n'a pas la place.
   */
  reshape(key: string, dir: Side, bits: number): boolean {
    const comp = this.comps.get(key);
    if (comp?.kind !== "split") return false;
    const { x, y } = parseVertex(key);
    const next: Comp = { ...comp, dir, bits, foot: splitterFootprint(dir, bits) };
    if (this.overlapping(x, y, next).some((other) => other !== key)) return false;
    const places = (foot: Footprint) =>
      new Map(foot.pins.map((pin) => {
        const at = pinPosition(x, y, foot, pin);
        return [vertexKey(at.x, at.y), pin.name];
      }));
    const after = places(next.foot!);
    const moved = new Set([...places(comp.foot!)].flatMap(([vertex, name]) => (after.get(vertex) === name ? [] : [vertex])));
    for (const wire of this.wires) {
      const { x0, y0, x1, y1 } = wireEnds(wire);
      if (moved.has(vertexKey(x0, y0)) || moved.has(vertexKey(x1, y1))) this.wires.delete(wire);
    }
    this.putComp(x, y, next);
    return true;
  }

  /** Ajoute un point de jonction. Refusé sur le centre d'un transistor. */
  addPoint(x: number, y: number): boolean {
    const key = vertexKey(x, y);
    if (isTransistor(this.comps.get(key)) || this.chipAt(x, y)) return false;
    this.points.add(key);
    return true;
  }

  togglePoint(x: number, y: number) {
    if (!this.points.delete(vertexKey(x, y))) this.addPoint(x, y);
  }

  erase(hit: Hit) {
    if (hit.type === "wire") for (const key of this.wireRun(hit.key)) this.wires.delete(key);
    else if (hit.type === "comp") this.comps.delete(hit.key);
    else this.points.delete(hit.key);
  }

  /** Ce que couvre une zone : les blocs et points dont le centre est dedans, les pistes entièrement dedans. */
  selectInZone(left: number, top: number, right: number, bottom: number): Selection {
    const sel = emptySelection();
    const inside = (x: number, y: number) => x >= left && x <= right && y >= top && y <= bottom;
    for (const key of this.comps.keys()) {
      const { x, y } = parseVertex(key);
      const foot = this.comps.get(key)!.foot;
      if (inside(x, y) && (!foot || inside(x + foot.w, y + foot.h))) sel.comps.add(key);
    }
    for (const key of this.points) {
      const { x, y } = parseVertex(key);
      if (inside(x, y)) sel.points.add(key);
    }
    for (const key of this.wires) {
      const { x0, y0, x1, y1 } = wireEnds(key);
      if (inside(x0, y0) && inside(x1, y1)) sel.wires.add(key);
    }
    return sel;
  }

  extract(sel: Selection): Clip {
    const clip: Clip = { wires: [], comps: [], points: [], x: Infinity, y: Infinity };
    const reach = (x: number, y: number) => {
      clip.x = Math.min(clip.x, x);
      clip.y = Math.min(clip.y, y);
    };
    for (const key of sel.wires) {
      if (!this.wires.has(key)) continue;
      clip.wires.push(key);
      const { x0, y0 } = wireEnds(key);
      reach(x0, y0);
    }
    for (const key of sel.comps) {
      const comp = this.comps.get(key);
      if (!comp) continue;
      clip.comps.push([key, { ...comp }]);
      const { x, y } = parseVertex(key);
      reach(x, y);
    }
    for (const key of sel.points) {
      if (!this.points.has(key)) continue;
      clip.points.push(key);
      const { x, y } = parseVertex(key);
      reach(x, y);
    }
    return clip;
  }

  removeSelection(sel: Selection) {
    for (const key of sel.wires) this.wires.delete(key);
    for (const key of sel.comps) this.comps.delete(key);
    for (const key of sel.points) this.points.delete(key);
  }

  /** Insère un morceau décalé de (dx, dy) et renvoie la sélection de ce qui a réellement été posé. */
  insertClip(clip: Clip, dx: number, dy: number): Selection {
    const sel = emptySelection();
    const comps = clip.comps.map(([key, comp]) => ({ ...parseVertex(key), comp }));
    const wires = clip.wires.map(wireEnds);
    // Tout ce que le morceau peut toucher à l'arrivée : un T déjà en place doit rester relié.
    const touched = [
      ...comps.flatMap(({ x, y }) => neighbours(x + dx, y + dy)),
      ...wires.flatMap(({ x0, y0, x1, y1 }) => [
        { x: x0 + dx, y: y0 + dy },
        { x: x1 + dx, y: y1 + dy },
      ]),
    ];
    this.keepingJoins(touched, () => {
      // Les blocs d'abord : ce sont eux qui décident où une piste a le droit de passer.
      for (const { x, y, comp } of comps) {
        this.putComp(x + dx, y + dy, comp);
        sel.comps.add(vertexKey(x + dx, y + dy));
      }
      for (const { x0, y0, x1, y1 } of wires) {
        if (this.addWire(x0 + dx, y0 + dy, x1 + dx, y1 + dy)) sel.wires.add(edgeKey(x0 + dx, y0 + dy, x1 + dx, y1 + dy));
      }
      for (const key of clip.points) {
        const { x, y } = parseVertex(key);
        if (this.addPoint(x + dx, y + dy)) sel.points.add(vertexKey(x + dx, y + dy));
      }
    });
    return sel;
  }

  /** Renomme une broche. Refusé si le nom est vide, trop long ou déjà pris. */
  renamePort(key: string, name: string): boolean {
    const comp = this.comps.get(key);
    const next = name.trim();
    if (!comp || !isPort(comp) || next === "" || next.length > NAME_MAX || this.nameTaken(next, key)) return false;
    comp.name = next;
    return true;
  }

  /** Forme enregistrable, triée pour que deux circuits identiques donnent le même texte. */
  serialize(): Saved {
    return {
      version: 2,
      wires: [...this.wires].sort(),
      comps: [...this.comps]
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([key, comp]) => {
          const on = (comp.kind === "switch" || comp.kind === "input") && comp.on;
          if (comp.kind === "chip") return [key, comp.kind, comp.dir, on, comp.ref];
          if (comp.kind === "split") return [key, comp.kind, comp.dir, on, String(comp.bits)];
          if (!isPort(comp)) return [key, comp.kind, comp.dir, on];
          if (!comp.bits) return [key, comp.kind, comp.dir, on, comp.name];
          return [key, comp.kind, comp.dir, false, comp.name, String(comp.value ?? 0n), comp.bits];
        }),
      points: [...this.points].sort(),
    };
  }

  /** Une piste ne passe ni à l'intérieur ni le long d'un composant : elle n'y touche que ses broches. */
  wireAllowed(x0: number, y0: number, x1: number, y1: number): boolean {
    const a = this.chipAt(x0, y0);
    const b = this.chipAt(x1, y1);
    if (a && b && a.key === b.key) return false;
    return (!a || isPinAt(a, x0, y0)) && (!b || isPinAt(b, x1, y1));
  }

  /** Les blocs qui occupent une partie de la place qu'un bloc prendrait en (x, y). */
  overlapping(x: number, y: number, comp: Comp): string[] {
    const w = comp.foot?.w ?? 0;
    const h = comp.foot?.h ?? 0;
    return [...this.comps]
      .filter(([key, other]) => {
        // Deux blocs d'une seule intersection se gênent seulement s'ils sont au même endroit :
        // c'est le cas géré par le remplacement habituel.
        if (!comp.foot && !other.foot) return false;
        const at = parseVertex(key);
        return at.x <= x + w && at.x + (other.foot?.w ?? 0) >= x && at.y <= y + h && at.y + (other.foot?.h ?? 0) >= y;
      })
      .map(([key]) => key);
  }

  private armCount(x: number, y: number) {
    return this.armsAt(x, y).filter((arm) => arm !== null).length;
  }

  /** Pose un point quand quatre bras se rejoignent, pour que l'intersection reste reliée. */
  private joinIfCrossing(x: number, y: number) {
    if (this.armCount(x, y) === 4) this.points.add(vertexKey(x, y));
  }

  /**
   * Exécute une action de l'utilisateur sans défaire un T existant : une intersection qui
   * avait 3 bras (donc reliée) et en a 4 après l'action reçoit un point, sinon l'ajout
   * d'un bras la transformerait en croisement sans contact.
   * Se juge sur l'action entière, pas piste par piste : tracer un croisement passe
   * forcément par un état à 3 bras, qui ne doit pas compter.
   */
  private keepingJoins(vertices: { x: number; y: number }[], action: () => void) {
    const tees = vertices.filter(({ x, y }) => this.armCount(x, y) === 3);
    action();
    for (const { x, y } of tees) this.joinIfCrossing(x, y);
  }

  /** `replace` à faux pour la relecture, qui n'efface jamais un bloc au profit d'un composant. */
  private putComp(x: number, y: number, comp: Comp, replace = true) {
    const key = vertexKey(x, y);
    // Un composant, ou ce qui arrive sur un composant (déplacement, collage), remplace ce qu'il couvre.
    if (replace) for (const other of this.overlapping(x, y, comp)) this.comps.delete(other);
    if (comp.foot) {
      this.comps.set(key, { ...comp });
      for (const wire of this.wires) {
        const { x0, y0, x1, y1 } = wireEnds(wire);
        if (!this.wireAllowed(x0, y0, x1, y1)) this.wires.delete(wire);
      }
      for (const point of this.points) {
        const at = parseVertex(point);
        if (this.chipAt(at.x, at.y)) this.points.delete(point);
      }
      return;
    }
    if (isTransistor(comp)) {
      // Un transistor couvre son centre et ses voisins : il remplace les transistors qu'il chevaucherait.
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const near = vertexKey(x + dx, y + dy);
          if (isTransistor(this.comps.get(near))) this.comps.delete(near);
        }
      }
      for (const side of SIDES) this.wires.delete(edgeKey(x, y, x + DX[side], y + DY[side]));
      this.points.delete(key);
    }
    const placed = { ...comp };
    // Une broche sans nom, ou dont le nom est déjà pris (collage), en reçoit un libre.
    if (isPort(placed) && (!placed.name || this.nameTaken(placed.name, key))) placed.name = this.freeName(placed.kind, key);
    this.comps.set(key, placed);
  }

  private nameTaken(name: string, except: string) {
    return [...this.comps].some(([key, comp]) => key !== except && isPort(comp) && comp.name === name);
  }

  /** Premier nom libre : A, B, C… pour les inputs ; S, S1, S2… pour les outputs. */
  private freeName(kind: Kind, except: string): string {
    for (let i = 0; ; i++) {
      const name =
        kind === "output"
          ? `S${i || ""}`
          : `${String.fromCharCode(65 + (i % 18))}${Math.floor(i / 18) || ""}`; // A à R : S est aux outputs
      if (!this.nameTaken(name, except)) return name;
    }
  }

  /**
   * Relit un circuit enregistré (stockage du navigateur ou fichier importé).
   * Tout passe par les fonctions du modèle, donc un fichier trafiqué ne peut pas
   * produire un circuit incohérent. Renvoie null si ce n'est pas un circuit.
   */
  static parse(data: unknown, footprints: Footprints = () => null): Circuit | null {
    if (typeof data !== "object" || data === null) return null;
    const record = data as Record<string, unknown>;
    if (!Array.isArray(record.wires)) return null;
    const c = new Circuit();

    if (Array.isArray(record.comps)) {
      for (const entry of record.comps) {
        if (!Array.isArray(entry)) continue;
        let [key, kind, dir, on, name, value, bits] = entry as unknown[];
        // Les anciens blocs « toujours 1 » et « toujours 0 » deviennent des interrupteurs.
        if (kind === "source" || kind === "ground") [kind, on] = ["switch", kind === "source"];
        if (!isVertex(key) || !isKind(kind) || !isSide(dir)) continue;
        const { x, y } = parseVertex(key);
        // Un poussoir n'est enfoncé que le temps d'un clic : il est toujours relâché à la relecture.
        const comp: Comp = { kind, dir, on: (kind === "switch" || kind === "input") && on === true };
        if (isPort(comp) && typeof name === "string") comp.name = name.trim().slice(0, NAME_MAX);
        if (isPort(comp) && (typeof value === "number" || typeof value === "string")) {
          // Les premiers blocs de bus n'avaient pas de largeur et écrivaient un nombre : 8 bits.
          const width = typeof bits === "number" ? clampBits(bits) : BUS_DEFAULT;
          const number = /^\d{1,80}$/.test(String(value)) ? BigInt(value) : 0n;
          Object.assign(comp, { on: false, bits: width, value: maskValue(number, width) });
        }
        if (kind === "split") {
          const width = typeof name === "string" ? clampBits(Number(name)) : BUS_DEFAULT;
          c.putComp(x, y, { ...comp, bits: width, foot: splitterFootprint(dir, width) }, false);
          continue;
        }
        if (kind === "chip") {
          // La forme est toujours relue de la définition. La relecture n'efface rien : si le
          // composant a grandi, ce qu'il recouvre désormais est conservé.
          const foot = typeof name === "string" ? footprints(name) : null;
          if (foot) c.comps.set(key, { ...comp, ref: name as string, foot });
          continue;
        }
        c.putComp(x, y, comp, false);
      }
    }
    // Ancien format : uniquement des transistors, tous de type N.
    if (Array.isArray(record.transistors)) {
      for (const entry of record.transistors) {
        if (!Array.isArray(entry)) continue;
        const [key, dir] = entry as unknown[];
        if (!isVertex(key) || !isSide(dir)) continue;
        const { x, y } = parseVertex(key);
        c.putComp(x, y, { kind: "nmos", dir, on: false });
      }
    }
    for (const key of record.wires) {
      if (typeof key !== "string" || !EDGE_RE.test(key)) continue;
      const { x0, y0, x1, y1 } = wireEnds(key);
      // Pas addWire : une piste qu'un composant agrandi recouvre ne doit pas disparaître.
      if (!isTransistor(c.comps.get(vertexKey(x0, y0))) && !isTransistor(c.comps.get(vertexKey(x1, y1)))) c.wires.add(key);
    }
    if (Array.isArray(record.points)) {
      for (const key of record.points) {
        if (!isVertex(key)) continue;
        const { x, y } = parseVertex(key);
        c.addPoint(x, y);
      }
    }
    return c;
  }
}
