// Interface : vue, dessin, outils, mémoire du navigateur, historique, fichiers.
// Les règles du circuit sont dans model.ts, la simulation dans sim.ts.

import {
  armsAt,
  cloneCircuit,
  createCircuit,
  DX,
  DY,
  edgeKey,
  emptySelection,
  erase,
  extract,
  hitAt,
  insertClip,
  isTransistor,
  KINDS,
  layWire,
  parse,
  parseVertex,
  pinSides,
  placeComp,
  quarterTurn,
  removeSelection,
  rotateComp,
  replaceCircuit,
  selectInZone,
  selectionAdd,
  selectionHas,
  selectionSize,
  serialize,
  SIDES,
  togglePoint,
  vertexKey,
  wireEnds,
  type Circuit,
  type Clip,
  type Comp,
  type Hit,
  type Kind,
  type Selection,
  type Side,
} from "./model";
import { advance, blankValues, buildNetlist, type Netlist, type Value } from "./sim";

type Tool = "select" | "wire" | "point" | Kind;
const TOOLS: readonly Tool[] = ["select", "wire", "point", ...KINDS];
const isTool = (value: unknown): value is Tool => (TOOLS as readonly unknown[]).includes(value);

const COLOR = {
  background: "#12161c",
  grid: "#1a2028",
  gridMajor: "#2b333f", // réticule : une ligne marquée toutes les 8 cases
  floating: "#56606e", // null : fil non alimenté
  low: "#a3acb8", // 0
  high: "#3ddc84", // 1
  error: "#e5484d", // court-circuit
  selection: "#ffffff",
  moduleFill: "#1c222b",
  raised: "#2a323d",
  moduleInk: "#cfd6df",
};

const valueColor = (value: Value) =>
  value === 1 ? COLOR.high : value === 0 ? COLOR.low : value === "error" ? COLOR.error : COLOR.floating;

const STORAGE_KEY = "microship:v1";
const MIN_SCALE = 6;
const MAX_SCALE = 96;
const MAJOR_EVERY = 8;
const TICK_MS = 40;
const HISTORY_LIMIT = 200;

// ---------- État ----------

const circuit: Circuit = createCircuit();
let netlist: Netlist = buildNetlist(circuit);
let values: Value[] = [];
/** Un court-circuit arrête la simulation jusqu'à la prochaine modification. */
let halted = false;

let tool: Tool = "wire";
let nextDir: Side = 0;
/** Coin haut-gauche de la vue, en cases. */
const cam = { x: -2, y: -2 };
/** Pixels par case. */
let scale = 24;

let selection: Selection = emptySelection();
let clipboard: Clip | null = null;
/** Pose de piste en cours : le dernier point posé, d'où part le prochain segment. */
let anchor: { x: number; y: number } | null = null;

type Stroke =
  | { kind: "erase"; wx: number; wy: number } // dernière position, en cases
  | { kind: "pan"; sx: number; sy: number } // dernière position, en pixels
  | { kind: "marquee"; x0: number; y0: number; wx: number; wy: number } // zone de sélection, en cases
  | {
      kind: "move"; // déplacement de la sélection
      base: Circuit; // le circuit au début du geste
      origin: Selection;
      clip: Clip;
      vx: number;
      vy: number;
      dx: number;
      dy: number;
      hit: Hit;
      moved: boolean;
    }
  | { kind: "none" };
let stroke: Stroke | null = null;
let hover: { wx: number; wy: number } | null = null;
let spaceHeld = false;
let notice = "";
let noticeTimer: number | undefined;

const canvas = document.querySelector<HTMLCanvasElement>("#board")!;
const ctx = canvas.getContext("2d")!;
const statusEl = document.querySelector<HTMLElement>("#status")!;
const fileInput = document.querySelector<HTMLInputElement>("#file")!;
const toolButtons = [...document.querySelectorAll<HTMLButtonElement>("[data-tool]")];

// ---------- Simulation ----------

function updateStatus() {
  statusEl.textContent = halted
    ? "Court-circuit : simulation arrêtée. Corrige le fil en rouge pour la relancer."
    : notice;
  statusEl.dataset.error = String(halted);
}

function flash(message: string) {
  notice = message;
  window.clearTimeout(noticeTimer);
  noticeTimer = window.setTimeout(() => {
    notice = "";
    updateStatus();
  }, 4000);
  updateStatus();
}

/** Le circuit a changé : on recalcule les fils et la simulation repart de zéro. */
function rebuild() {
  netlist = buildNetlist(circuit);
  values = blankValues(netlist);
  halted = false;
  updateStatus();
}

/** À appeler après toute modification du circuit. */
function touch() {
  rebuild();
  save();
}

function tick() {
  if (halted) return;
  const result = advance(netlist, values);
  values = result.values;
  if (result.halted) {
    halted = true;
    updateStatus();
  }
  if (result.changed || result.halted) draw();
}

const edgeValue = (key: string): Value => values[netlist.netOfEdge.get(key) ?? -1] ?? null;

// ---------- Mémoire du navigateur ----------

let saveTimer: number | undefined;

function saveNow() {
  window.clearTimeout(saveTimer);
  const data = { circuit: serialize(circuit), cam, scale, tool, nextDir };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch {
    // Stockage indisponible ou plein : le dessin reste utilisable, il ne sera juste pas mémorisé.
  }
}

function save() {
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(saveNow, 200);
}
// Un rechargement juste après une action ne doit rien perdre.
window.addEventListener("pagehide", saveNow);

function load() {
  let data: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null");
    if (typeof parsed !== "object" || parsed === null) return;
    data = parsed as Record<string, unknown>;
  } catch {
    return;
  }
  // Les premières versions rangeaient le circuit à la racine, sans la clé "circuit".
  const saved = parse(data.circuit ?? data);
  if (saved) replaceCircuit(circuit, saved);

  const savedCam = data.cam as { x?: unknown; y?: unknown } | undefined;
  if (savedCam && Number.isFinite(savedCam.x) && Number.isFinite(savedCam.y)) {
    cam.x = savedCam.x as number;
    cam.y = savedCam.y as number;
  }
  if (typeof data.scale === "number" && Number.isFinite(data.scale)) {
    scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, data.scale));
  }
  if (isTool(data.tool)) tool = data.tool;
  else if (data.tool === "transistor") tool = "nmos";
  const dir = data.nextDir ?? data.nextGate;
  if (dir === 0 || dir === 1 || dir === 2 || dir === 3) nextDir = dir;
}

// ---------- Historique (annuler, rétablir) ----------

const history: string[] = [];
let historyIndex = -1;
const snapshot = () => JSON.stringify(serialize(circuit));

/** Enregistre l'état courant comme une étape, s'il diffère de la précédente. */
function commit() {
  const current = snapshot();
  if (current === history[historyIndex]) return;
  history.length = historyIndex + 1;
  history.push(current);
  if (history.length > HISTORY_LIMIT) history.shift();
  historyIndex = history.length - 1;
}

function travel(delta: -1 | 1) {
  const target = history[historyIndex + delta];
  if (target === undefined) return;
  const restored = parse(JSON.parse(target));
  if (!restored) return;
  historyIndex += delta;
  replaceCircuit(circuit, restored);
  selection = emptySelection();
  anchor = null;
  touch();
  draw();
}

// ---------- Fichiers ----------

function exportFile() {
  const blob = new Blob([JSON.stringify(serialize(circuit), null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "circuit.microship.json";
  link.click();
  // Libérée un peu plus tard : certains navigateurs annulent le téléchargement sinon.
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

fileInput.addEventListener("change", async () => {
  const file = fileInput.files?.[0];
  fileInput.value = "";
  if (!file) return;
  let loaded: Circuit | null = null;
  try {
    loaded = parse(JSON.parse(await file.text()));
  } catch {
    // JSON invalide : traité comme un fichier illisible ci-dessous.
  }
  if (!loaded) {
    flash("Fichier illisible : ce n'est pas un circuit MicroShip.");
    return;
  }
  replaceCircuit(circuit, loaded);
  selection = emptySelection();
  anchor = null;
  touch();
  commit();
  draw();
});

// ---------- Dessin ----------

const toScreenX = (x: number) => (x - cam.x) * scale;
const toScreenY = (y: number) => (y - cam.y) * scale;
const wireWidth = () => Math.max(2, scale * 0.12);

function resize() {
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(canvas.clientWidth * dpr);
  canvas.height = Math.round(canvas.clientHeight * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  draw();
}

function segment(x0: number, y0: number, x1: number, y1: number, color: string, width: number) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1, y1);
  ctx.stroke();
}

function disc(x: number, y: number, radius: number, color: string) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fill();
}

function drawTransistor(x: number, y: number, comp: Comp, placed: boolean) {
  const cx = toScreenX(x);
  const cy = toScreenY(y);
  const s = scale;
  const gx = DX[comp.dir];
  const gy = DY[comp.dir];
  // Axe du canal : perpendiculaire à la grille.
  const ax = -gy;
  const ay = gx;

  // Broches : du bord du module jusqu'à l'intersection voisine, à la couleur de leur fil.
  ctx.lineCap = "round";
  for (const side of pinSides(comp)) {
    const px = x + DX[side];
    const py = y + DY[side];
    const color = valueColor(placed ? edgeValue(edgeKey(x, y, px, py)) : null);
    segment(cx + DX[side] * s * 0.5, cy + DY[side] * s * 0.5, toScreenX(px), toScreenY(py), color, wireWidth());
    disc(toScreenX(px), toScreenY(py), Math.max(2.5, s * 0.11), color);
  }

  // Boîtier.
  ctx.fillStyle = COLOR.moduleFill;
  ctx.strokeStyle = COLOR.moduleInk;
  ctx.lineWidth = Math.max(1, s * 0.05);
  ctx.beginPath();
  ctx.rect(cx - s * 0.5, cy - s * 0.5, s, s);
  ctx.fill();
  ctx.stroke();

  // Symbole : le canal traverse le boîtier, la grille s'arrête sur une plaque juste avant.
  // C'est la plaque qui indique le côté de la grille. Le type P porte en plus un petit rond.
  ctx.lineCap = "butt";
  const thin = Math.max(1.5, s * 0.08);
  segment(cx - ax * s * 0.5, cy - ay * s * 0.5, cx + ax * s * 0.5, cy + ay * s * 0.5, COLOR.moduleInk, thin);
  const plateX = cx + gx * s * 0.2;
  const plateY = cy + gy * s * 0.2;
  segment(plateX - ax * s * 0.25, plateY - ay * s * 0.25, plateX + ax * s * 0.25, plateY + ay * s * 0.25, COLOR.moduleInk, thin);
  if (comp.kind === "pmos") {
    segment(cx + gx * s * 0.5, cy + gy * s * 0.5, cx + gx * s * 0.4, cy + gy * s * 0.4, COLOR.moduleInk, thin);
    ctx.lineWidth = Math.max(1, s * 0.05);
    ctx.beginPath();
    ctx.arc(cx + gx * s * 0.3, cy + gy * s * 0.3, s * 0.085, 0, Math.PI * 2);
    ctx.stroke();
  } else {
    segment(cx + gx * s * 0.5, cy + gy * s * 0.5, plateX, plateY, COLOR.moduleInk, thin);
  }
}

/** Distance du centre d'un bloc à ses ronds de connexion, en cases (0 s'il n'en a pas). */
function portReach(comp: Comp | undefined): number {
  if (!comp || isTransistor(comp)) return 0;
  return comp.kind === "output" ? 0.38 : comp.kind === "switch" || comp.kind === "button" ? 0.4 : 0.34;
}

/**
 * Point d'où une piste part visuellement de l'intersection (x, y) quand elle va vers (tx, ty) :
 * le rond de connexion du bloc tourné vers la cible, ou l'intersection elle-même s'il n'y a pas de bloc.
 */
function portToward(x: number, y: number, tx: number, ty: number) {
  const reach = portReach(circuit.comps.get(vertexKey(x, y)));
  const dx = tx - x;
  const dy = ty - y;
  if (reach === 0 || (dx === 0 && dy === 0)) return { x, y };
  return Math.abs(dx) >= Math.abs(dy) ? { x: x + Math.sign(dx) * reach, y } : { x, y: y + Math.sign(dy) * reach };
}

function drawComp(x: number, y: number, comp: Comp, placed: boolean) {
  if (isTransistor(comp)) {
    drawTransistor(x, y, comp, placed);
    return;
  }
  const cx = toScreenX(x);
  const cy = toScreenY(y);
  const s = scale;

  // Ronds de connexion : un par côté, sur le bord, là où une piste peut partir.
  // Dès qu'un côté est relié, seuls les côtés reliés gardent leur rond.
  // Ils prennent la couleur du fil du bloc.
  const arms = placed ? armsAt(circuit, x, y) : [];
  const linked = arms.some((arm) => arm !== null);
  const wire = placed ? (values[netlist.netOfComp.get(vertexKey(x, y)) ?? -1] ?? null) : null;
  const isInput = comp.kind === "switch" || comp.kind === "button";
  const half = portReach(comp);
  const drawPorts = () => {
    for (const side of SIDES) {
      if (linked && arms[side] === null) continue;
      disc(cx + DX[side] * s * half, cy + DY[side] * s * half, Math.max(2, s * 0.09), valueColor(wire));
      ctx.strokeStyle = COLOR.background;
      ctx.lineWidth = Math.max(1, s * 0.04);
      ctx.stroke();
    }
  };

  if (comp.kind === "output") {
    // Sortie : un voyant à la couleur de son fil (null, 0, 1 ou erreur).
    const value = placed ? (values[netlist.netOfComp.get(vertexKey(x, y)) ?? -1] ?? null) : null;
    disc(cx, cy, s * 0.38, valueColor(value));
    ctx.strokeStyle = COLOR.moduleInk;
    ctx.lineWidth = Math.max(1, s * 0.05);
    ctx.stroke();
    drawPorts();
    return;
  }

  // Source, masse, interrupteur, poussoir : un boîtier avec la valeur imposée.
  const value: Value = comp.kind === "source" || (isInput && comp.on) ? 1 : 0;
  ctx.beginPath();
  if (isInput) {
    // Interrupteur et poussoir sont arrondis et relevés : ce sont les boîtiers sur lesquels on clique.
    ctx.roundRect(cx - s * 0.4, cy - s * 0.4, s * 0.8, s * 0.8, s * 0.2);
    ctx.fillStyle = COLOR.raised;
    ctx.strokeStyle = COLOR.moduleInk;
    ctx.lineWidth = Math.max(1.5, s * 0.07);
  } else {
    ctx.rect(cx - s * 0.34, cy - s * 0.34, s * 0.68, s * 0.68);
    ctx.fillStyle = COLOR.moduleFill;
    ctx.strokeStyle = valueColor(value);
    ctx.lineWidth = Math.max(1, s * 0.05);
  }
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = valueColor(value);
  ctx.font = `500 ${Math.round(s * 0.48)}px ui-monospace, "SF Mono", Menlo, monospace`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(String(value), cx, cy + s * 0.03);
  if (comp.kind === "button") {
    // Le poussoir porte en plus un anneau, comme la tête d'un bouton.
    ctx.strokeStyle = COLOR.moduleInk;
    ctx.lineWidth = Math.max(1, s * 0.04);
    ctx.beginPath();
    ctx.arc(cx, cy, s * 0.3, 0, Math.PI * 2);
    ctx.stroke();
  }
  drawPorts();
}

function draw() {
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  const left = Math.floor(cam.x) - 1;
  const top = Math.floor(cam.y) - 1;
  const right = Math.ceil(cam.x + width / scale) + 1;
  const bottom = Math.ceil(cam.y + height / scale) + 1;
  const visible = (x: number, y: number) => x >= left && x <= right && y >= top && y <= bottom;

  ctx.globalAlpha = 1;
  ctx.fillStyle = COLOR.background;
  ctx.fillRect(0, 0, width, height);

  // Réticule : lignes fines à chaque case (masquées quand on dézoome trop), ligne marquée toutes les 8.
  ctx.lineWidth = 1;
  ctx.lineCap = "butt";
  for (const major of [false, true]) {
    if (!major && scale < 10) continue;
    ctx.strokeStyle = major ? COLOR.gridMajor : COLOR.grid;
    ctx.beginPath();
    for (let x = left; x <= right; x++) {
      if ((x % MAJOR_EVERY === 0) !== major) continue;
      ctx.moveTo(toScreenX(x), 0);
      ctx.lineTo(toScreenX(x), height);
    }
    for (let y = top; y <= bottom; y++) {
      if ((y % MAJOR_EVERY === 0) !== major) continue;
      ctx.moveTo(0, toScreenY(y));
      ctx.lineTo(width, toScreenY(y));
    }
    ctx.stroke();
  }

  // Pistes, un tracé par valeur. Les fils alimentés passent par-dessus les fils à null.
  const paths = new Map<Value, Path2D>();
  for (const key of circuit.wires) {
    const { x0, y0, x1, y1 } = wireEnds(key);
    if (!visible(x0, y0)) continue;
    const value = edgeValue(key);
    let path = paths.get(value);
    if (!path) paths.set(value, (path = new Path2D()));
    path.moveTo(toScreenX(x0), toScreenY(y0));
    path.lineTo(toScreenX(x1), toScreenY(y1));
  }
  ctx.lineWidth = wireWidth();
  ctx.lineCap = "round";
  for (const value of [null, 0, 1, "error"] as const) {
    const path = paths.get(value);
    if (!path) continue;
    ctx.strokeStyle = valueColor(value);
    ctx.stroke(path);
  }

  // Jonctions : les T et les points posés.
  for (const dot of netlist.dots) {
    if (visible(dot.x, dot.y)) {
      disc(toScreenX(dot.x), toScreenY(dot.y), Math.max(3, scale * 0.17), valueColor(values[dot.net] ?? null));
    }
  }

  for (const [key, comp] of circuit.comps) {
    const { x, y } = parseVertex(key);
    if (visible(x, y)) drawComp(x, y, comp, true);
  }

  // Sélection : pistes reprises en blanc, blocs encadrés, points cerclés.
  ctx.strokeStyle = COLOR.selection;
  ctx.lineWidth = wireWidth();
  ctx.lineCap = "round";
  ctx.beginPath();
  for (const key of selection.wires) {
    if (!circuit.wires.has(key)) continue;
    const { x0, y0, x1, y1 } = wireEnds(key);
    ctx.moveTo(toScreenX(x0), toScreenY(y0));
    ctx.lineTo(toScreenX(x1), toScreenY(y1));
  }
  ctx.stroke();
  ctx.lineWidth = 1.5;
  for (const key of selection.comps) {
    const comp = circuit.comps.get(key);
    if (!comp) continue;
    const { x, y } = parseVertex(key);
    const half = isTransistor(comp) ? 0.7 : 0.52;
    ctx.strokeRect(toScreenX(x - half), toScreenY(y - half), scale * half * 2, scale * half * 2);
  }
  for (const key of selection.points) {
    if (!circuit.points.has(key)) continue;
    const { x, y } = parseVertex(key);
    ctx.beginPath();
    ctx.arc(toScreenX(x), toScreenY(y), Math.max(5, scale * 0.28), 0, Math.PI * 2);
    ctx.stroke();
  }
  if (stroke?.kind === "marquee") {
    const x = toScreenX(Math.min(stroke.x0, stroke.wx));
    const y = toScreenY(Math.min(stroke.y0, stroke.wy));
    const w = Math.abs(stroke.wx - stroke.x0) * scale;
    const h = Math.abs(stroke.wy - stroke.y0) * scale;
    ctx.lineWidth = 1;
    ctx.globalAlpha = 0.06;
    ctx.fillStyle = COLOR.selection;
    ctx.fillRect(x, y, w, h);
    ctx.globalAlpha = 0.6;
    ctx.strokeRect(x, y, w, h);
    ctx.globalAlpha = 1;
  }

  // Pose en cours : le dernier point posé et le segment qui sera ajouté au prochain clic.
  // Sur un bloc, la piste part de son rond de connexion, pas de son centre.
  if (anchor) {
    let start = { x: anchor.x, y: anchor.y };
    if (hover) {
      const next = nextWaypoint(anchor, hover.wx, hover.wy);
      start = portToward(anchor.x, anchor.y, hover.wx, hover.wy);
      const still = next.x === anchor.x && next.y === anchor.y;
      const end = still ? start : portToward(next.x, next.y, anchor.x, anchor.y);
      ctx.globalAlpha = 0.6;
      ctx.lineCap = "round";
      segment(toScreenX(start.x), toScreenY(start.y), toScreenX(end.x), toScreenY(end.y), COLOR.low, wireWidth());
      ctx.globalAlpha = 1;
    }
    disc(toScreenX(start.x), toScreenY(start.y), Math.max(3, scale * 0.14), COLOR.moduleInk);
  }

  // Aperçu sous le curseur de ce que le prochain clic posera.
  if (hover && !stroke && !spaceHeld && !anchor && tool !== "select") {
    const x = Math.round(hover.wx);
    const y = Math.round(hover.wy);
    ctx.globalAlpha = 0.45;
    if (tool === "wire") {
      // Au-dessus d'un bloc, l'aperçu se cale sur le rond de connexion le plus proche du curseur.
      const port = portToward(x, y, hover.wx, hover.wy);
      disc(toScreenX(port.x), toScreenY(port.y), Math.max(3, scale * 0.14), COLOR.low);
    }
    else if (tool === "point") disc(toScreenX(x), toScreenY(y), Math.max(3, scale * 0.17), COLOR.low);
    else drawComp(x, y, { kind: tool, dir: nextDir, on: false }, false);
    ctx.globalAlpha = 1;
  }
}

// ---------- Outils ----------

function updateCursor() {
  canvas.style.cursor =
    stroke?.kind === "pan" ? "grabbing" : spaceHeld ? "grab" : tool === "select" ? "default" : "crosshair";
}

function selectTool(next: Tool, keepSelection = false) {
  tool = next;
  anchor = null;
  if (!keepSelection) selection = emptySelection();
  for (const button of toolButtons) button.setAttribute("aria-pressed", String(button.dataset.tool === tool));
  updateCursor();
  save();
  draw();
}

/** Prochain point de la pose : le curseur ramené sur la ligne droite qui part du dernier point. */
function nextWaypoint(from: { x: number; y: number }, wx: number, wy: number) {
  return Math.abs(wx - from.x) >= Math.abs(wy - from.y)
    ? { x: Math.round(wx), y: from.y }
    : { x: from.x, y: Math.round(wy) };
}

/** Efface ce qui se trouve sous un point. Renvoie vrai si quelque chose a été effacé. */
function eraseAt(wx: number, wy: number): boolean {
  const hit = hitAt(circuit, wx, wy);
  if (hit) erase(circuit, hit);
  return hit !== null;
}

/** Enfonce ou relâche un poussoir. Ce n'est jamais une étape d'historique. */
function pressButton(comp: Comp, down: boolean) {
  comp.on = down;
  halted = false;
  updateStatus();
}

function toggleSwitch(comp: Comp) {
  comp.on = !comp.on;
  // Basculer relance une simulation arrêtée, sans effacer l'état des bascules.
  halted = false;
  updateStatus();
  // Une bascule d'interrupteur n'est pas une étape d'historique : elle rejoint l'étape courante.
  history[historyIndex] = snapshot();
  save();
}

function copySelection(): boolean {
  if (selectionSize(selection) === 0) return false;
  clipboard = extract(circuit, selection);
  return true;
}

function deleteSelection() {
  if (selectionSize(selection) === 0) return;
  removeSelection(circuit, selection);
  selection = emptySelection();
  touch();
  commit();
}

function paste() {
  if (!clipboard) return;
  // Le coin haut-gauche de la copie arrive sous le curseur, ou au centre de la vue.
  const wx = hover ? hover.wx : cam.x + canvas.clientWidth / scale / 2;
  const wy = hover ? hover.wy : cam.y + canvas.clientHeight / scale / 2;
  const pasted = insertClip(circuit, clipboard, Math.round(wx) - clipboard.x, Math.round(wy) - clipboard.y);
  selectTool("select", true);
  selection = pasted;
  touch();
  commit();
}

function rotate() {
  // Avec une sélection, R tourne chaque transistor sélectionné d'un quart de tour, sur place.
  const selected = [...selection.comps].filter((key) => isTransistor(circuit.comps.get(key)));
  const hoveredKey = hover ? vertexKey(Math.round(hover.wx), Math.round(hover.wy)) : "";
  const hovered = circuit.comps.get(hoveredKey);
  if (selected.length > 0) {
    for (const key of selected) rotateComp(circuit, key);
  } else if (hovered && isTransistor(hovered)) {
    // Sinon, le transistor sous le curseur ; le prochain posé prendra la même orientation.
    rotateComp(circuit, hoveredKey);
    nextDir = hovered.dir;
  } else {
    nextDir = quarterTurn(nextDir);
    save();
    return;
  }
  touch();
  commit();
}

// ---------- Souris ----------

function pointerPosition(event: PointerEvent | WheelEvent) {
  const rect = canvas.getBoundingClientRect();
  const sx = event.clientX - rect.left;
  const sy = event.clientY - rect.top;
  return { sx, sy, wx: cam.x + sx / scale, wy: cam.y + sy / scale };
}

canvas.addEventListener("pointerdown", (event) => {
  if (stroke) return;
  const { sx, sy, wx, wy } = pointerPosition(event);
  const vx = Math.round(wx);
  const vy = Math.round(wy);
  const left = event.button === 0;

  if (event.button === 1 || (left && spaceHeld)) {
    stroke = { kind: "pan", sx, sy };
  } else if (event.button === 2 && anchor) {
    // Clic droit pendant une pose de piste : on arrête la pose (les segments déjà posés
    // restent) et on garde l'outil piste, pour enchaîner sur une autre piste.
    stroke = { kind: "none" };
    anchor = null;
  } else if (event.button === 2 && tool !== "select" && tool !== "wire") {
    // Clic droit avec un outil de pose de bloc ou de point : retour à l'outil Sélection.
    stroke = { kind: "none" };
    selectTool("select");
  } else if (event.button === 2) {
    stroke = { kind: "erase", wx, wy };
    if (eraseAt(wx, wy)) touch();
  } else if (!left) {
    return;
  } else if (tool === "select") {
    const hit = hitAt(circuit, wx, wy);
    if (hit) {
      // Sur un élément : on le sélectionne s'il ne l'est pas, et le glisser déplace la sélection.
      if (!selectionHas(selection, hit)) {
        selection = emptySelection();
        selectionAdd(selection, hit);
      }
      stroke = {
        kind: "move",
        base: cloneCircuit(circuit),
        origin: selection,
        clip: extract(circuit, selection),
        vx,
        vy,
        dx: 0,
        dy: 0,
        hit,
        moved: false,
      };
      // Un poussoir vaut 1 tant que le clic est maintenu. Le circuit de départ a été copié
      // juste avant : si le geste devient un déplacement, le poussoir repart relâché.
      const pressed = hit.type === "comp" ? circuit.comps.get(hit.key) : undefined;
      if (pressed?.kind === "button") pressButton(pressed, true);
    } else {
      stroke = { kind: "marquee", x0: wx, y0: wy, wx, wy };
    }
  } else if (tool === "wire") {
    stroke = { kind: "none" };
    if (anchor) {
      // Point de passage : on pose le segment et la pose repart de ce point.
      const next = nextWaypoint(anchor, wx, wy);
      layWire(circuit, anchor.x, anchor.y, next.x, next.y);
      anchor = next;
      touch();
    } else {
      anchor = { x: vx, y: vy };
    }
  } else if (tool === "point") {
    stroke = { kind: "none" };
    togglePoint(circuit, vx, vy);
    touch();
  } else {
    stroke = { kind: "none" };
    placeComp(circuit, vx, vy, { kind: tool, dir: nextDir, on: false });
    touch();
  }
  event.preventDefault();
  canvas.setPointerCapture(event.pointerId);
  updateCursor();
  draw();
});

canvas.addEventListener("pointermove", (event) => {
  const { sx, sy, wx, wy } = pointerPosition(event);
  hover = { wx, wy };
  if (stroke?.kind === "pan") {
    cam.x -= (sx - stroke.sx) / scale;
    cam.y -= (sy - stroke.sy) / scale;
    stroke.sx = sx;
    stroke.sy = sy;
    save();
  } else if (stroke?.kind === "marquee") {
    stroke.wx = wx;
    stroke.wy = wy;
  } else if (stroke?.kind === "move") {
    const dx = Math.round(wx) - stroke.vx;
    const dy = Math.round(wy) - stroke.vy;
    if (dx !== stroke.dx || dy !== stroke.dy) {
      // On repart du circuit d'origine à chaque pas : ce que la sélection survole n'est pas abîmé.
      stroke.dx = dx;
      stroke.dy = dy;
      stroke.moved = true;
      replaceCircuit(circuit, stroke.base);
      removeSelection(circuit, stroke.origin);
      selection = insertClip(circuit, stroke.clip, dx, dy);
      rebuild();
    }
  } else if (stroke?.kind === "erase") {
    // On échantillonne le trajet pour ne rien sauter en glissant vite.
    const steps = Math.max(1, Math.ceil(Math.hypot(wx - stroke.wx, wy - stroke.wy) / 0.2));
    let erased = false;
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      if (eraseAt(stroke.wx + (wx - stroke.wx) * t, stroke.wy + (wy - stroke.wy) * t)) erased = true;
    }
    stroke.wx = wx;
    stroke.wy = wy;
    if (erased) touch();
  }
  draw();
});

function endStroke() {
  if (stroke?.kind === "marquee") {
    selection = selectInZone(
      circuit,
      Math.min(stroke.x0, stroke.wx),
      Math.min(stroke.y0, stroke.wy),
      Math.max(stroke.x0, stroke.wx),
      Math.max(stroke.y0, stroke.wy),
    );
  } else if (stroke?.kind === "move") {
    if (stroke.moved) {
      save();
    } else if (stroke.hit.type === "comp") {
      // Un simple clic sur un interrupteur le bascule.
      const comp = circuit.comps.get(stroke.hit.key);
      if (comp?.kind === "switch") toggleSwitch(comp);
      else if (comp?.kind === "button") pressButton(comp, false);
    }
  }
  stroke = null;
  commit();
  updateCursor();
  draw();
}
canvas.addEventListener("pointerup", endStroke);
canvas.addEventListener("pointercancel", endStroke);
canvas.addEventListener("pointerleave", () => {
  hover = null;
  draw();
});
canvas.addEventListener("contextmenu", (event) => event.preventDefault());
// Empêche le défilement automatique du navigateur au clic molette.
canvas.addEventListener("mousedown", (event) => {
  if (event.button === 1) event.preventDefault();
});

canvas.addEventListener(
  "wheel",
  (event) => {
    event.preventDefault();
    const { sx, sy, wx, wy } = pointerPosition(event);
    // Le pincement au trackpad arrive comme une molette avec Ctrl, avec de petits deltas.
    const speed = event.ctrlKey ? 0.01 : 0.0015;
    scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale * Math.exp(-event.deltaY * speed)));
    // Le point sous le curseur reste sous le curseur.
    cam.x = wx - sx / scale;
    cam.y = wy - sy / scale;
    save();
    draw();
  },
  { passive: false },
);

// ---------- Clavier ----------

window.addEventListener("keydown", (event) => {
  const key = event.key.toLowerCase();

  if (event.metaKey || event.ctrlKey) {
    if (event.altKey || stroke) return;
    if (key === "z") travel(event.shiftKey ? 1 : -1);
    else if (key === "y") travel(1);
    else if (key === "a") {
      // Tout sélectionner, en passant à l'outil Sélection.
      selectTool("select");
      selection = selectInZone(circuit, -Infinity, -Infinity, Infinity, Infinity);
    } else if (key === "c") copySelection();
    else if (key === "x") {
      if (copySelection()) deleteSelection();
    } else if (key === "v") paste();
    else return;
    event.preventDefault();
    draw();
    return;
  }
  if (event.altKey) return;

  if (event.code === "Space") {
    event.preventDefault();
    spaceHeld = true;
    updateCursor();
  } else if (key === "escape") {
    anchor = null;
    selection = emptySelection();
  } else if (stroke) {
    return; // pas de modification au clavier pendant un geste à la souris
  } else if (key === "delete" || key === "backspace") {
    deleteSelection();
  } else if (key === "r") {
    rotate();
  } else {
    return;
  }
  draw();
});

window.addEventListener("keyup", (event) => {
  if (event.code !== "Space") return;
  spaceHeld = false;
  updateCursor();
  draw();
});
window.addEventListener("blur", () => {
  spaceHeld = false;
  updateCursor();
});

// ---------- Barre d'outils ----------

for (const button of toolButtons) {
  button.addEventListener("click", () => {
    if (isTool(button.dataset.tool)) selectTool(button.dataset.tool);
    button.blur(); // sinon Espace (déplacement) réactiverait le bouton
  });
}
document.querySelector<HTMLButtonElement>("#export")!.addEventListener("click", (event) => {
  exportFile();
  (event.currentTarget as HTMLButtonElement).blur();
});
document.querySelector<HTMLButtonElement>("#import")!.addEventListener("click", (event) => {
  fileInput.click();
  (event.currentTarget as HTMLButtonElement).blur();
});
window.addEventListener("resize", resize);

// ---------- Démarrage ----------

load();
rebuild();
commit();
selectTool(tool);
resize();
window.setInterval(tick, TICK_MS);
