// Modèle du circuit, sans aucun accès au navigateur (testable).
//
// Tout vit sur les intersections du quadrillage (coordonnées entières) :
// - une piste est un segment d'une case, posé sur une ligne du quadrillage ;
// - un transistor est centré sur une intersection, ses trois broches rejoignent
//   les intersections voisines ; aucune piste ne touche son centre ;
// - les autres blocs (source, masse, interrupteur, poussoir, sortie) occupent une seule
//   intersection et se relient à toutes les pistes qui y arrivent ;
// - un point relie deux pistes qui se croisent.

// Côtés : 0 = haut, 1 = droite, 2 = bas, 3 = gauche.
export type Side = 0 | 1 | 2 | 3;
export const SIDES: readonly Side[] = [0, 1, 2, 3];
export const DX = [0, 1, 0, -1] as const;
export const DY = [-1, 0, 1, 0] as const;
export const opposite = (side: Side): Side => ((side + 2) % 4) as Side;
export const quarterTurn = (side: Side): Side => ((side + 1) % 4) as Side;

export const KINDS = ["nmos", "pmos", "source", "ground", "switch", "button", "output"] as const;
export type Kind = (typeof KINDS)[number];

export interface Comp {
  kind: Kind;
  /** Côté de la grille (transistors uniquement). */
  dir: Side;
  /** État de l'entrée : interrupteur basculé, ou poussoir enfoncé. */
  on: boolean;
}

export interface Circuit {
  /** "x,y,h" relie (x,y) à (x+1,y) ; "x,y,v" relie (x,y) à (x,y+1). */
  wires: Set<string>;
  /** Blocs, par intersection "x,y". */
  comps: Map<string, Comp>;
  /** Points de jonction, par intersection "x,y". */
  points: Set<string>;
}

export interface Selection {
  wires: Set<string>;
  comps: Set<string>;
  points: Set<string>;
}

export type Hit = { type: "wire" | "comp" | "point"; key: string };

export const createCircuit = (): Circuit => ({ wires: new Set(), comps: new Map(), points: new Set() });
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

// ---------- Lecture ----------

/**
 * Les quatre bras d'une intersection (haut, droite, bas, gauche) : la clé du segment
 * s'il y a une piste ou une broche de transistor de ce côté, sinon null.
 */
export function armsAt(c: Circuit, x: number, y: number): (string | null)[] {
  return SIDES.map((side) => {
    const nx = x + DX[side];
    const ny = y + DY[side];
    const key = edgeKey(x, y, nx, ny);
    if (c.wires.has(key)) return key;
    const neighbour = c.comps.get(vertexKey(nx, ny));
    // Le voisin nous présente son côté opposé à `side` : il y a une broche sauf si c'est le dos de sa grille.
    return neighbour && isTransistor(neighbour) && side !== neighbour.dir ? key : null;
  });
}

/** Clé de la piste existante la plus proche d'un point (en cases), si elle est à portée. */
export function wireAt(c: Circuit, wx: number, wy: number): string | null {
  const rx = Math.round(wx);
  const ry = Math.round(wy);
  const candidates = [
    { key: `${Math.floor(wx)},${ry},h`, dist: Math.abs(wy - ry) },
    { key: `${rx},${Math.floor(wy)},v`, dist: Math.abs(wx - rx) },
  ].sort((a, b) => a.dist - b.dist);
  for (const { key, dist } of candidates) {
    if (dist <= 0.35 && c.wires.has(key)) return key;
  }
  return null;
}

/** Ce qui se trouve sous un point (en cases) : un bloc, sinon un point de jonction, sinon une piste. */
export function hitAt(c: Circuit, wx: number, wy: number): Hit | null {
  const x = Math.round(wx);
  const y = Math.round(wy);
  const key = vertexKey(x, y);
  const reach = Math.max(Math.abs(wx - x), Math.abs(wy - y));
  const comp = c.comps.get(key);
  if (comp && reach <= (isTransistor(comp) ? 0.5 : 0.4)) return { type: "comp", key };
  if (c.points.has(key) && reach <= 0.3) return { type: "point", key };
  const wire = wireAt(c, wx, wy);
  return wire === null ? null : { type: "wire", key: wire };
}

// ---------- Modification ----------

/** Ajoute une piste entre deux intersections voisines. Refusée si elle touche le centre d'un transistor. */
export function addWire(c: Circuit, x0: number, y0: number, x1: number, y1: number): boolean {
  if (isTransistor(c.comps.get(vertexKey(x0, y0))) || isTransistor(c.comps.get(vertexKey(x1, y1)))) return false;
  c.wires.add(edgeKey(x0, y0, x1, y1));
  return true;
}

const armCount = (c: Circuit, x: number, y: number) => armsAt(c, x, y).filter((arm) => arm !== null).length;

/** Pose un point quand quatre bras se rejoignent, pour que l'intersection reste reliée. */
function joinIfCrossing(c: Circuit, x: number, y: number) {
  if (armCount(c, x, y) === 4) c.points.add(vertexKey(x, y));
}

/**
 * Exécute une action de l'utilisateur sans défaire un T existant : une intersection qui
 * avait 3 bras (donc reliée) et en a 4 après l'action reçoit un point, sinon l'ajout
 * d'un bras la transformerait en croisement sans contact.
 * Se juge sur l'action entière, pas piste par piste : tracer un croisement passe
 * forcément par un état à 3 bras, qui ne doit pas compter.
 */
function keepingJoins(c: Circuit, vertices: { x: number; y: number }[], action: () => void) {
  const tees = vertices.filter(({ x, y }) => armCount(c, x, y) === 3);
  action();
  for (const { x, y } of tees) joinIfCrossing(c, x, y);
}

const neighbours = (x: number, y: number) => SIDES.map((side) => ({ x: x + DX[side], y: y + DY[side] }));

/**
 * Trace des pistes d'une intersection à une autre en suivant le quadrillage.
 * Les deux extrémités sont des endroits visés par l'utilisateur : si l'une devient
 * un croisement à quatre bras, un point y est posé. Les intersections simplement
 * traversées restent des croisements sans contact.
 */
export function layWire(c: Circuit, x0: number, y0: number, x1: number, y1: number) {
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
  keepingJoins(c, path, () => {
    for (let i = 1; i < path.length; i++) addWire(c, path[i - 1]!.x, path[i - 1]!.y, path[i]!.x, path[i]!.y);
  });
  joinIfCrossing(c, x0, y0);
  joinIfCrossing(c, x1, y1);
}

/** Pose un bloc. Il remplace ce qu'il recouvre. Un T sur lequel arrive une broche reste relié. */
export function placeComp(c: Circuit, x: number, y: number, comp: Comp) {
  keepingJoins(c, neighbours(x, y), () => putComp(c, x, y, comp));
}

/** Tourne un transistor d'un quart de tour, sur place. Un T sur lequel arrive une broche reste relié. */
export function rotateComp(c: Circuit, key: string) {
  const comp = c.comps.get(key);
  if (!comp || !isTransistor(comp)) return;
  const { x, y } = parseVertex(key);
  keepingJoins(c, neighbours(x, y), () => {
    comp.dir = quarterTurn(comp.dir);
  });
}

function putComp(c: Circuit, x: number, y: number, comp: Comp) {
  const key = vertexKey(x, y);
  if (isTransistor(comp)) {
    // Un transistor couvre son centre et ses voisins : il remplace les transistors qu'il chevaucherait.
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const near = vertexKey(x + dx, y + dy);
        if (isTransistor(c.comps.get(near))) c.comps.delete(near);
      }
    }
    for (const side of SIDES) c.wires.delete(edgeKey(x, y, x + DX[side], y + DY[side]));
    c.points.delete(key);
  }
  c.comps.set(key, { ...comp });
}

/** Ajoute un point de jonction. Refusé sur le centre d'un transistor. */
export function addPoint(c: Circuit, x: number, y: number): boolean {
  const key = vertexKey(x, y);
  if (isTransistor(c.comps.get(key))) return false;
  c.points.add(key);
  return true;
}

export function togglePoint(c: Circuit, x: number, y: number) {
  if (!c.points.delete(vertexKey(x, y))) addPoint(c, x, y);
}

export function erase(c: Circuit, hit: Hit) {
  if (hit.type === "wire") c.wires.delete(hit.key);
  else if (hit.type === "comp") c.comps.delete(hit.key);
  else c.points.delete(hit.key);
}

/** Copie le contenu de `source` dans `target` (copie profonde). */
export function replaceCircuit(target: Circuit, source: Circuit): Circuit {
  target.wires = new Set(source.wires);
  target.points = new Set(source.points);
  target.comps = new Map([...source.comps].map(([key, comp]) => [key, { ...comp }]));
  return target;
}

export const cloneCircuit = (c: Circuit): Circuit => replaceCircuit(createCircuit(), c);

// ---------- Sélection, déplacement, copie ----------

const setOf = (sel: Selection, type: Hit["type"]) =>
  type === "wire" ? sel.wires : type === "comp" ? sel.comps : sel.points;

export const selectionHas = (sel: Selection, hit: Hit) => setOf(sel, hit.type).has(hit.key);
export const selectionAdd = (sel: Selection, hit: Hit) => void setOf(sel, hit.type).add(hit.key);
export const selectionSize = (sel: Selection) => sel.wires.size + sel.comps.size + sel.points.size;

/** Ce que couvre une zone : les blocs et points dont le centre est dedans, les pistes entièrement dedans. */
export function selectInZone(c: Circuit, left: number, top: number, right: number, bottom: number): Selection {
  const sel = emptySelection();
  const inside = (x: number, y: number) => x >= left && x <= right && y >= top && y <= bottom;
  for (const key of c.comps.keys()) {
    const { x, y } = parseVertex(key);
    if (inside(x, y)) sel.comps.add(key);
  }
  for (const key of c.points) {
    const { x, y } = parseVertex(key);
    if (inside(x, y)) sel.points.add(key);
  }
  for (const key of c.wires) {
    const { x0, y0, x1, y1 } = wireEnds(key);
    if (inside(x0, y0) && inside(x1, y1)) sel.wires.add(key);
  }
  return sel;
}

/** Un morceau de circuit copié, avec son coin haut-gauche comme origine. */
export interface Clip {
  wires: string[];
  comps: [string, Comp][];
  points: string[];
  x: number;
  y: number;
}

export function extract(c: Circuit, sel: Selection): Clip {
  const clip: Clip = { wires: [], comps: [], points: [], x: Infinity, y: Infinity };
  const reach = (x: number, y: number) => {
    clip.x = Math.min(clip.x, x);
    clip.y = Math.min(clip.y, y);
  };
  for (const key of sel.wires) {
    if (!c.wires.has(key)) continue;
    clip.wires.push(key);
    const { x0, y0 } = wireEnds(key);
    reach(x0, y0);
  }
  for (const key of sel.comps) {
    const comp = c.comps.get(key);
    if (!comp) continue;
    clip.comps.push([key, { ...comp }]);
    const { x, y } = parseVertex(key);
    reach(x, y);
  }
  for (const key of sel.points) {
    if (!c.points.has(key)) continue;
    clip.points.push(key);
    const { x, y } = parseVertex(key);
    reach(x, y);
  }
  return clip;
}

export function removeSelection(c: Circuit, sel: Selection) {
  for (const key of sel.wires) c.wires.delete(key);
  for (const key of sel.comps) c.comps.delete(key);
  for (const key of sel.points) c.points.delete(key);
}

/** Insère un morceau décalé de (dx, dy) et renvoie la sélection de ce qui a réellement été posé. */
export function insertClip(c: Circuit, clip: Clip, dx: number, dy: number): Selection {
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
  keepingJoins(c, touched, () => {
    // Les blocs d'abord : ce sont eux qui décident où une piste a le droit de passer.
    for (const { x, y, comp } of comps) {
      putComp(c, x + dx, y + dy, comp);
      sel.comps.add(vertexKey(x + dx, y + dy));
    }
    for (const { x0, y0, x1, y1 } of wires) {
      if (addWire(c, x0 + dx, y0 + dy, x1 + dx, y1 + dy)) sel.wires.add(edgeKey(x0 + dx, y0 + dy, x1 + dx, y1 + dy));
    }
    for (const key of clip.points) {
      const { x, y } = parseVertex(key);
      if (addPoint(c, x + dx, y + dy)) sel.points.add(vertexKey(x + dx, y + dy));
    }
  });
  return sel;
}

// ---------- Enregistrement ----------

export interface Saved {
  version: 2;
  wires: string[];
  comps: [string, Kind, Side, boolean][];
  points: string[];
}

/** Forme enregistrable, triée pour que deux circuits identiques donnent le même texte. */
export function serialize(c: Circuit): Saved {
  return {
    version: 2,
    wires: [...c.wires].sort(),
    comps: [...c.comps]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, comp]) => [key, comp.kind, comp.dir, comp.kind === "switch" && comp.on]),
    points: [...c.points].sort(),
  };
}

const VERTEX_RE = /^-?\d+,-?\d+$/;
const EDGE_RE = /^-?\d+,-?\d+,[hv]$/;
const isSide = (value: unknown): value is Side => value === 0 || value === 1 || value === 2 || value === 3;
const isKind = (value: unknown): value is Kind => (KINDS as readonly unknown[]).includes(value);
const isVertex = (value: unknown): value is string => typeof value === "string" && VERTEX_RE.test(value);

/**
 * Relit un circuit enregistré (stockage du navigateur ou fichier importé).
 * Tout passe par les fonctions du modèle, donc un fichier trafiqué ne peut pas
 * produire un circuit incohérent. Renvoie null si ce n'est pas un circuit.
 */
export function parse(data: unknown): Circuit | null {
  if (typeof data !== "object" || data === null) return null;
  const record = data as Record<string, unknown>;
  if (!Array.isArray(record.wires)) return null;
  const c = createCircuit();

  if (Array.isArray(record.comps)) {
    for (const entry of record.comps) {
      if (!Array.isArray(entry)) continue;
      const [key, kind, dir, on] = entry as unknown[];
      if (!isVertex(key) || !isKind(kind) || !isSide(dir)) continue;
      const { x, y } = parseVertex(key);
      // Un poussoir n'est enfoncé que le temps d'un clic : il est toujours relâché à la relecture.
      putComp(c, x, y, { kind, dir, on: kind === "switch" && on === true });
    }
  }
  // Ancien format : uniquement des transistors, tous de type N.
  if (Array.isArray(record.transistors)) {
    for (const entry of record.transistors) {
      if (!Array.isArray(entry)) continue;
      const [key, dir] = entry as unknown[];
      if (!isVertex(key) || !isSide(dir)) continue;
      const { x, y } = parseVertex(key);
      putComp(c, x, y, { kind: "nmos", dir, on: false });
    }
  }
  for (const key of record.wires) {
    if (typeof key !== "string" || !EDGE_RE.test(key)) continue;
    const { x0, y0, x1, y1 } = wireEnds(key);
    addWire(c, x0, y0, x1, y1);
  }
  if (Array.isArray(record.points)) {
    for (const key of record.points) {
      if (!isVertex(key)) continue;
      const { x, y } = parseVertex(key);
      addPoint(c, x, y);
    }
  }
  return c;
}
