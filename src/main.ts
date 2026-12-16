// Interface : vue, dessin, outils, mémoire du navigateur, historique, fichiers.
// Les règles du circuit sont dans model.ts, la simulation dans sim.ts.

import {
  BUS_DEFAULT,
  BUS_MAX,
  BUS_MIN,
  Circuit,
  clampBits,
  type Clip,
  type Comp,
  DX,
  DY,
  edgeKey,
  emptySelection,
  type Footprint,
  type Hit,
  isPort,
  isTransistor,
  maskValue,
  type Kind,
  NAME_MAX,
  parseVertex,
  pinPosition,
  pinSides,
  quarterTurn,
  type Selection,
  selectionAdd,
  selectionHas,
  selectionSize,
  type Side,
  SIDES,
  splitterFootprint,
  TOOL_KINDS,
  vertexKey,
  wireEnds,
} from "./model";
import { type Axis, drawPath, moveSelection } from "./route";
import {
  footprint,
  Project,
  renamePin,
} from "./project";
import { createShapeEditor } from "./shape";
import { createTree } from "./tree";
import { conducts, Simulation, type Speed, SPEEDS, type Value } from "./sim";

type Tool = "select" | "wire" | "point" | "busin" | "busout" | Exclude<Kind, "chip">;
const TOOLS: readonly Tool[] = ["select", "wire", "point", "busin", "busout", ...TOOL_KINDS];
const isTool = (value: unknown): value is Tool => (TOOLS as readonly unknown[]).includes(value);

/** Le bloc que pose un outil. */
function newComp(of: Exclude<Tool, "select" | "wire" | "point">, dir: Side): Comp {
  if (of === "busin") return { kind: "input", dir, on: false, bits: nextBits, value: 0n };
  if (of === "busout") return { kind: "output", dir, on: false, bits: nextBits };
  if (of === "split") return { kind: of, dir, on: false, bits: nextBits, foot: splitterFootprint(dir, nextBits) };
  return { kind: of, dir, on: false };
}

const COLOR = {
  background: "#12161c",
  grid: "#1a2028",
  gridMajor: "#343e4c", // réticule : une ligne marquée toutes les 8 cases
  floating: "#6e7a8b", // null : fil non alimenté
  low: "#a3acb8", // 0
  high: "#3ddc84", // 1
  error: "#e5484d", // court-circuit
  selection: "#ffffff",
  moduleFill: "#1c222b",
  raised: "#2a323d",
  moduleInk: "#ffffff",
};

const busColor = (value: bigint | null | "error") =>
  value === "error" ? COLOR.error : value === null ? COLOR.floating : value === 0n ? COLOR.low : COLOR.high;

/** En décimal jusqu'à 32 bits ; au-delà, la fin en hexadécimal. */
function busText(value: bigint, bits: number) {
  if (bits <= 32) return String(value);
  const hex = value.toString(16).toUpperCase();
  return hex.length <= 8 ? `0x${hex}` : `…${hex.slice(-8)}`;
}

const valueColor = (value: Value) =>
  value === 1 ? COLOR.high : value === 0 ? COLOR.low : value === "error" ? COLOR.error : COLOR.floating;

const STORAGE_KEY = "microship:project";
/** L'ancien enregistrement d'un seul circuit : relu une fois, puis laissé tel quel. */
const LEGACY_KEY = "microship:v1";
const MIN_SCALE = 6;
const MAX_SCALE = 96;
const MAJOR_EVERY = 8;
const TICK_MS = 40;
const HISTORY_LIMIT = 200;

// ---------- État ----------

/** Le circuit du composant ouvert. */
const circuit: Circuit = new Circuit();
let project = new Project();
let openId = "";
let view: "circuit" | "shape" = "circuit";
/** Position de la vue dans chaque composant. */
let views: Record<string, { x: number; y: number; scale: number }> = {};
/** Composant tiré depuis l'arborescence, au-dessus du canvas. */
let incoming: { id: string; wx: number; wy: number } | null = null;
const sim = new Simulation();

let tool: Tool = "wire";
let nextDir: Side = 0;
/** Largeur du prochain bloc de bus posé. */
let nextBits = BUS_DEFAULT;
/** Coin haut-gauche de la vue, en cases. */
const cam = { x: -2, y: -2 };
/** Pixels par case. */
let scale = 24;

let selection: Selection = emptySelection();
let clipboard: Clip | null = null;
/** Pose de piste en cours : le dernier point posé, d'où part le prochain segment. */
let anchor: { x: number; y: number } | null = null;
/** L'axe par lequel le geste a quitté ce point : l'angle droit commence par là. */
let bendAxis: Axis | null = null;

type Stroke =
  | { kind: "erase"; wx: number; wy: number } // dernière position, en cases
  | { kind: "pan"; sx: number; sy: number; click: boolean } // dernière position, en pixels ; click : pas encore bougé
  | { kind: "marquee"; x0: number; y0: number; wx: number; wy: number } // zone de sélection, en cases
  | {
      kind: "move"; // déplacement de la sélection
      base: Circuit; // le circuit au début du geste
      origin: Selection;
      vx: number;
      vy: number;
      dx: number;
      dy: number;
      hit: Hit;
      /** Le curseur a quitté sa case : ce n'est plus un simple clic, même si tout est refusé. */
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
const nameInput = document.querySelector<HTMLInputElement>("#rename")!;
const shapeView = document.querySelector<HTMLElement>("#shape")!;
const titleEl = document.querySelector<HTMLElement>("#title")!;
const subtitleEl = document.querySelector<HTMLElement>("#subtitle")!;
const identity = document.querySelector<HTMLButtonElement>("#identity")!;
const saveButton = document.querySelector<HTMLButtonElement>("#save-draft")!;
const viewSwitch = document.querySelector<HTMLElement>("#views")!;
const toolbar = document.querySelector<HTMLElement>(".toolbar")!;
const tabs = [...document.querySelectorAll<HTMLButtonElement>("[data-view]")];
const toolButtons = [...document.querySelectorAll<HTMLButtonElement>("[data-tool]")];

// ---------- Simulation ----------

function updateStatus() {
  statusEl.textContent = sim.halted
    ? "Court-circuit : simulation arrêtée. Corrige le fil en rouge pour la relancer."
    : sim.netlist.clashes.size > 0
      ? "Deux largeurs différentes sur un même fil : passe par un répartiteur."
      : notice;
  statusEl.dataset.error = String(sim.halted || sim.netlist.clashes.size > 0);
  updateClockBar();
}

// ---------- Horloge ----------

const clockBar = document.querySelector<HTMLElement>("#clock")!;
const runButton = document.querySelector<HTMLButtonElement>("#clock-run")!;
const speedButtons = [...document.querySelectorAll<HTMLButtonElement>("[data-speed]")];
/** Sans horloge, le ralenti est un bouton de la barre d'outils : la barre du dessus disparaît. */
const slowTool = [...document.querySelectorAll<HTMLElement>("#slow, #slow-divider")];
const clockOnly = [...clockBar.querySelectorAll<HTMLElement>(":scope > button, :scope > .divider")];
const isSpeed = (value: unknown): value is Speed => typeof value === "string" && Object.hasOwn(SPEEDS, value);

// ---------- Largeur des bus ----------

const bitsField = document.querySelector<HTMLInputElement>("#bits")!;

/** Les blocs de bus sélectionnés. */
const selectedBuses = () => [...selection.comps].filter((key) => circuit.comps.get(key)?.bits);

/** Le champ « Bits » apparaît avec un outil de bus, ou quand un bloc de bus est sélectionné. */
function updateBitsField() {
  const selected = selectedBuses();
  const shown = view === "circuit" && (selected.length > 0 || tool === "split" || tool === "busin" || tool === "busout");
  for (const element of bitsField.parentElement!.children) {
    // Le filet sépare la largeur des commandes d'horloge : sans elles, il ne sépare rien.
    (element as HTMLElement).hidden = !shown || (element.className === "divider" && !sim.hasClock);
  }
  clockBar.hidden = view !== "circuit" || (!shown && !sim.hasClock);
  if (document.activeElement !== bitsField) bitsField.value = String(circuit.comps.get(selected[0] ?? "")?.bits ?? nextBits);
}

/** Change la largeur des blocs sélectionnés, et celle des prochains posés. */
function setBits(wanted: number) {
  nextBits = clampBits(wanted);
  let changed = false;
  let refused = false;
  for (const key of selectedBuses()) {
    const comp = circuit.comps.get(key)!;
    if (comp.bits === nextBits) continue;
    if (comp.kind === "split") {
      if (circuit.reshape(key, comp.dir, nextBits)) changed = true;
      else refused = true;
      continue;
    }
    comp.bits = nextBits;
    if (comp.value !== undefined) comp.value = maskValue(comp.value, nextBits);
    changed = true;
  }
  if (refused) flash("Pas assez de place pour cette largeur.");
  if (changed) {
    touch();
    commit();
  }
  save();
  draw();
}

function updateClockBar() {
  updateBitsField();
  runButton.textContent = sim.running ? "Pause" : "Lecture";
  for (const button of speedButtons) button.setAttribute("aria-pressed", String(button.dataset.speed === sim.speed));
  // Sans horloge, il ne reste que le ralenti, pour voir les signaux avancer d'étage en étage.
  for (const element of clockOnly) element.hidden = !sim.hasClock;
  for (const element of slowTool) element.hidden = sim.hasClock;
}

function toggleClock() {
  sim.running = !sim.running;
  updateClockBar();
}

function stepClock() {
  sim.stepClock();
  updateClockBar();
  draw();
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

/** Circuits des composants posés, relus une fois puis gardés tant qu'on reste dans le même composant. */
const children = new Map<string, Circuit>();
function resolve(ref: string): Circuit {
  let child = children.get(ref);
  if (!child) children.set(ref, (child = project.circuitOf(ref)));
  return child;
}

/** Le circuit a changé : on recalcule les fils. Ce qui n'a pas bougé garde sa valeur. */
function rebuild(keep = true) {
  sim.rebuild(circuit, resolve, keep);
  updateStatus();
}

/** Recopie le circuit ouvert dans sa définition, d'où le lisent les composants qui le posent. */
function sync() {
  const component = project.componentById(openId);
  if (component) component.circuit = circuit.serialize();
}

/** À appeler après toute modification du circuit. */
function touch() {
  sync();
  rebuild();
  save();
}

function tick() {
  const wasHalted = sim.halted;
  const redraw = sim.tick();
  if (sim.halted !== wasHalted) updateStatus();
  if (redraw) draw();
}

const edgeValue = (key: string): Value => sim.edge(key);

// ---------- Mémoire du navigateur ----------

let saveTimer: number | undefined;

function saveNow() {
  window.clearTimeout(saveTimer);
  sync();
  views[openId] = { ...cam, scale };
  const data = { project: project.serialize(), open: openId, views, tool, nextDir, speed: sim.speed, bits: nextBits };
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

function readJson(key: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(key) ?? "null");
    return typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function load() {
  const stored = readJson(STORAGE_KEY);
  const saved = stored && Project.parse(stored.project);
  // Un projet illisible est mis de côté avant d'être remplacé.
  if (stored && !saved) localStorage.setItem(`${STORAGE_KEY}:illisible`, JSON.stringify(stored));
  const data = stored ?? readJson(LEGACY_KEY) ?? {};

  if (saved) {
    project = saved;
    views = typeof data.views === "object" && data.views !== null ? (data.views as typeof views) : {};
    openId = project.componentById(String(data.open))?.id ?? project.draftOf().id;
    project.draftOf();
  } else {
    // Premier lancement du projet : l'ancien dessin devient le brouillon.
    // Les premières versions rangeaient le circuit à la racine, sans la clé "circuit".
    const old = Circuit.parse(data.circuit ?? data) ?? new Circuit();
    const draft = project.draftOf();
    draft.circuit = old.serialize();
    openId = draft.id;
    const oldCam = data.cam as { x?: number; y?: number } | undefined;
    if (oldCam) views[openId] = { x: oldCam.x!, y: oldCam.y!, scale: data.scale as number };
  }
  restoreView();
  circuit.replaceWith(project.circuitOf(openId));

  if (isSpeed(data.speed)) sim.speed = data.speed;
  if (typeof data.bits === "number") nextBits = clampBits(data.bits);
  if (isTool(data.tool)) tool = data.tool;
  else if (data.tool === "transistor") tool = "nmos";
  const dir = data.nextDir ?? data.nextGate;
  if (dir === 0 || dir === 1 || dir === 2 || dir === 3) nextDir = dir;
}

function restoreView() {
  const at = views[openId];
  const valid = at && Number.isFinite(at.x) && Number.isFinite(at.y) && Number.isFinite(at.scale);
  // Par défaut l'origine est à droite du panneau des composants.
  cam.x = valid ? at.x : -12;
  cam.y = valid ? at.y : -8;
  scale = valid ? Math.min(MAX_SCALE, Math.max(MIN_SCALE, at.scale)) : 24;
}

// ---------- Historique (annuler, rétablir), un par composant ----------

const histories = new Map<string, { steps: string[]; index: number }>();
const snapshot = () => JSON.stringify(circuit.serialize());

function historyOf(id: string) {
  let history = histories.get(id);
  if (!history) histories.set(id, (history = { steps: [], index: -1 }));
  return history;
}

/** Enregistre l'état courant comme une étape, s'il diffère de la précédente. */
function commit() {
  const history = historyOf(openId);
  const current = snapshot();
  if (current === history.steps[history.index]) return;
  history.steps.length = history.index + 1;
  history.steps.push(current);
  if (history.steps.length > HISTORY_LIMIT) history.steps.shift();
  history.index = history.steps.length - 1;
}

function travel(delta: -1 | 1) {
  const history = historyOf(openId);
  const target = history.steps[history.index + delta];
  if (target === undefined) return;
  const restored = Circuit.parse(JSON.parse(target), project.footprintsFor(openId));
  if (!restored) return;
  history.index += delta;
  circuit.replaceWith(restored);
  selection = emptySelection();
  anchor = null;
  touch();
  draw();
}

// ---------- Composants ----------

function openComponent(id: string) {
  if (!project.componentById(id)) return;
  if (id !== openId) {
    endRename(true);
    sync();
    if (project.componentById(openId)) views[openId] = { ...cam, scale };
    openId = id;
    children.clear();
    circuit.replaceWith(project.circuitOf(id));
    restoreView();
    selection = emptySelection();
    anchor = null;
    stroke = null;
    rebuild(false);
    commit();
    save();
  }
  showView("circuit");
}

function showView(next: typeof view) {
  view = next;
  endRename(true);
  shapeView.hidden = view !== "shape";
  for (const tab of tabs) tab.setAttribute("aria-pressed", String(tab.dataset.view === view));
  viewSwitch.dataset.active = view;
  toolbar.dataset.view = view;
  updateClockBar();
  if (view === "shape") {
    sync();
    shapeEditor.render();
  }
  tree.render();
  draw();
}

/** L'arborescence a changé : noms, rangement, création ou suppression. */
function projectChanged() {
  children.clear();
  if (!project.componentById(openId)) openComponent(project.components()[0]!.id);
  // Un composant renommé doit changer de nom sur les blocs déjà affichés.
  const footprints = project.footprintsFor(openId);
  for (const comp of circuit.comps.values()) if (comp.ref) comp.foot = footprints(comp.ref) ?? comp.foot;
  save();
  draw();
}

/** Où poserait-on le composant tiré : sa forme et son coin haut-gauche, centrés sur le curseur. */
function placement(id: string, wx: number, wy: number) {
  const component = project.componentById(id)!;
  const foot = footprint(component);
  const x = Math.round(wx - foot.w / 2);
  const y = Math.round(wy - foot.h / 2);
  const comp: Comp = { kind: "chip", dir: 0, on: false, ref: id, foot };
  return { x, y, comp, allowed: project.canContain(openId, id) && circuit.canPlace(x, y, comp) };
}

function overCanvas(clientX: number, clientY: number) {
  if (view !== "circuit" || document.elementFromPoint(clientX, clientY) !== canvas) return null;
  return { wx: cam.x + clientX / scale, wy: cam.y + clientY / scale };
}

function dropComponent(id: string, clientX: number, clientY: number) {
  const at = overCanvas(clientX, clientY);
  if (!at) return;
  if (!project.canContain(openId, id)) {
    flash("Un composant ne peut pas se contenir lui-même.");
    return;
  }
  const { x, y, comp } = placement(id, at.wx, at.wy);
  if (!circuit.placeComp(x, y, comp)) {
    flash("Pas assez de place ici.");
    return;
  }
  selectTool("select", true);
  selection = emptySelection();
  selection.comps.add(vertexKey(x, y));
  touch();
  commit();
  draw();
}

/** ⌘/Ctrl S : le brouillon rejoint l'arborescence, il ne reste qu'à le nommer. */
function saveCircuit() {
  endRename(true);
  sync();
  const saved = project.saveDraft(openId);
  if (!saved) {
    flash("Déjà enregistré : chaque changement est gardé automatiquement.");
    return;
  }
  project.draftOf();
  tree.rename(saved.id);
  saveNow();
}

// ---------- En-tête ----------

/** Le nom de ce qui est ouvert, et ses broches : ce qu'il montrera une fois posé ailleurs. */
function updateHeader() {
  const component = project.componentById(openId);
  if (!component) return;
  const count = (kind: Comp["kind"], word: string) => {
    const n = [...circuit.comps.values()].filter((comp) => comp.kind === kind).length;
    return n === 0 ? "" : `${n} ${word}${n > 1 ? "s" : ""}`;
  };
  const pins = [count("input", "entrée"), count("output", "sortie")].filter(Boolean).join(" · ");
  titleEl.textContent = component.name;
  subtitleEl.textContent = component.draft ? "Non enregistré" : pins || "Aucune broche";
  identity.title = component.draft ? component.name : `Renommer ${component.name}`;
  saveButton.hidden = !component.draft;
}

identity.addEventListener("click", () => {
  identity.blur();
  const component = project.componentById(openId);
  if (component && !component.draft) tree.rename(component.id);
});
saveButton.addEventListener("click", () => {
  saveButton.blur();
  saveCircuit();
  draw();
});

// ---------- Fichiers ----------

function exportFile() {
  sync();
  const blob = new Blob([JSON.stringify(project.serialize(), null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "projet.microship.json";
  link.click();
  // Libérée un peu plus tard : certains navigateurs annulent le téléchargement sinon.
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

fileInput.addEventListener("change", async () => {
  const file = fileInput.files?.[0];
  fileInput.value = "";
  if (!file) return;
  sync();
  let added = null;
  try {
    added = project.importData(JSON.parse(await file.text()));
  } catch {
    // JSON invalide : traité comme un fichier illisible ci-dessous.
  }
  if (!added) {
    flash("Fichier illisible : ce n'est ni un projet ni un circuit MicroShip.");
    return;
  }
  openComponent(added.id);
  save();
});

// ---------- Animation des transistors ----------

const LEVER_MS = 140;
/** Points qui circulent, en cases par seconde. */
const FLOW_SPEED = 1.4;
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

/** Fermeture du canal de chaque transistor posé : 0 ouvert, 1 fermé. */
const closure = new WeakMap<Comp, number>();
/** Sens du courant par transistor, recalculé à chaque dessin. */
let flows = new Map<string, { conducting: boolean; way: -1 | 0 | 1 }>();
let frame = 0;
let lastFrame = 0;
let elapsed = 0;

let flowsOf: { values: Value[]; halted: boolean } | null = null;

function readFlows() {
  // Le dessin tourne à chaque image pendant l'animation : on ne recalcule qu'au changement.
  if (flowsOf?.values === sim.values && flowsOf.halted === sim.halted) return;
  flowsOf = { values: sim.values, halted: sim.halted };
  const ways = sim.netlist.flows(sim.values, sim.clock);
  flows = new Map(
    sim.netlist.transistors.map(({ key, kind, gate }, i) => [
      key!,
      { conducting: conducts(kind, sim.value(gate)), way: sim.halted ? 0 : ways[i]! },
    ]),
  );
}

/** Une image de plus tant qu'un levier bouge ou que du courant circule. */
function animate(now: number) {
  frame = 0;
  elapsed = lastFrame === 0 ? 0 : Math.min(50, now - lastFrame);
  lastFrame = now;
  draw();
}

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

  // Symbole : le canal est un levier, ouvert quand le transistor bloque et fermé quand il
  // conduit. La grille s'arrête sur une plaque juste à côté : c'est elle qui indique son côté.
  // Le type P porte en plus un petit rond.
  const flow = placed ? flows.get(vertexKey(x, y)) : undefined;
  const target = flow?.conducting ? 1 : 0;
  let closed = placed ? (closure.get(comp) ?? target) : 0;
  if (placed) {
    const move = reducedMotion.matches ? 1 : elapsed / LEVER_MS;
    closed = target > closed ? Math.min(target, closed + move) : Math.max(target, closed - move);
    closure.set(comp, closed);
    if (closed !== target) moving = true;
  }
  ctx.lineCap = "butt";
  const thin = Math.max(1.5, s * 0.08);
  const reach = s * 0.24;
  for (const end of [-1, 1]) {
    const color = valueColor(placed ? edgeValue(edgeKey(x, y, x + ax * end, y + ay * end)) : null);
    segment(cx + ax * end * s * 0.5, cy + ay * end * s * 0.5, cx + ax * end * reach, cy + ay * end * reach, color, thin);
  }
  const angle = (1 - closed) * 0.65; // le levier s'écarte du côté opposé à la grille
  const fromX = cx - ax * reach;
  const fromY = cy - ay * reach;
  const toX = fromX + (ax * Math.cos(angle) - gx * Math.sin(angle)) * reach * 2;
  const toY = fromY + (ay * Math.cos(angle) - gy * Math.sin(angle)) * reach * 2;
  segment(fromX, fromY, toX, toY, COLOR.moduleInk, thin);
  disc(fromX, fromY, thin, COLOR.moduleInk);
  disc(cx + ax * reach, cy + ay * reach, thin, COLOR.moduleInk);
  const plateX = cx + gx * s * 0.2;
  const plateY = cy + gy * s * 0.2;
  segment(plateX - ax * s * 0.2, plateY - ay * s * 0.2, plateX + ax * s * 0.2, plateY + ay * s * 0.2, COLOR.moduleInk, thin);
  if (comp.kind === "pmos") {
    segment(cx + gx * s * 0.5, cy + gy * s * 0.5, cx + gx * s * 0.4, cy + gy * s * 0.4, COLOR.moduleInk, thin);
    ctx.lineWidth = Math.max(1, s * 0.05);
    ctx.beginPath();
    ctx.arc(cx + gx * s * 0.3, cy + gy * s * 0.3, s * 0.085, 0, Math.PI * 2);
    ctx.stroke();
  } else {
    segment(cx + gx * s * 0.5, cy + gy * s * 0.5, plateX, plateY, COLOR.moduleInk, thin);
  }

  // Courant : des points qui traversent le transistor, d'une broche à l'autre.
  if (flow && flow.way !== 0 && closed === 1 && !reducedMotion.matches) {
    moving = true;
    ctx.save();
    ctx.lineCap = "round";
    ctx.setLineDash([0, s / 3]);
    ctx.lineDashOffset = -((performance.now() / 1000) * FLOW_SPEED * s) % (s / 3);
    // Le côté a est à un quart de tour de la grille : (ax, ay) pointe vers lui.
    const w = flow.way;
    segment(cx + ax * w * s, cy + ay * w * s, cx - ax * w * s, cy - ay * w * s, COLOR.background, Math.max(2, s * 0.09));
    ctx.restore();
  }
}

/** Demi-largeur à l'écran du boîtier d'un nombre : il s'élargit avec ses chiffres. */
const busHalf = new WeakMap<Comp, number>();

/** Un répartiteur : une barre, le bus à un bout, une broche numérotée par case. */
function drawSplitter(x: number, y: number, foot: Footprint, placed: boolean) {
  const s = scale;
  ctx.lineCap = "round";
  segment(toScreenX(x), toScreenY(y), toScreenX(x + foot.w), toScreenY(y + foot.h), COLOR.moduleInk, Math.max(3, s * 0.2));
  const upright = foot.w === 0;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = `500 ${Math.round(Math.max(9, s * 0.3))}px ui-monospace, "SF Mono", Menlo, monospace`;
  for (const pin of foot.pins) {
    const at = pinPosition(x, y, foot, pin);
    const name = `${vertexKey(x, y)}:${pin.name}`;
    const px = toScreenX(at.x);
    const py = toScreenY(at.y);
    if (pin.bits) {
      disc(px, py, Math.max(4, s * 0.24), placed ? busColor(sim.bus(name)) : COLOR.floating);
      continue;
    }
    disc(px, py, Math.max(2.5, s * 0.12), valueColor(placed ? sim.pin(name) : null));
    if (s < 18) continue;
    // Le numéro du bit, à côté de la barre et au-dessus de la piste.
    const tx = px + (upright ? s * 0.32 : -s * 0.22);
    const ty = py - (upright ? s * 0.28 : s * 0.38);
    ctx.lineWidth = 3;
    ctx.lineJoin = "round";
    ctx.strokeStyle = COLOR.background;
    ctx.strokeText(pin.name, tx, ty);
    ctx.fillStyle = COLOR.moduleInk;
    ctx.fillText(pin.name, tx, ty);
  }
}

/** Un composant posé : un rectangle, son nom, et ses broches nommées sur le bord. */
function drawChip(x: number, y: number, foot: Footprint, placed: boolean) {
  const s = scale;
  ctx.fillStyle = COLOR.moduleFill;
  ctx.strokeStyle = COLOR.moduleInk;
  ctx.lineWidth = Math.max(1.5, s * 0.07);
  ctx.beginPath();
  ctx.roundRect(toScreenX(x), toScreenY(y), foot.w * s, foot.h * s, s * 0.2);
  ctx.fill();
  ctx.stroke();

  ctx.textBaseline = "middle";
  const text = s >= 14;
  if (text) {
    ctx.fillStyle = COLOR.moduleInk;
    ctx.textAlign = "center";
    ctx.font = `500 ${Math.round(Math.max(11, s * 0.45))}px system-ui, sans-serif`;
    ctx.fillText(foot.name, toScreenX(x + foot.w / 2), toScreenY(y + foot.h / 2), foot.w * s * 0.5);
    ctx.font = `500 ${Math.round(Math.max(9, s * 0.34))}px system-ui, sans-serif`;
  }
  for (const pin of foot.pins) {
    const at = pinPosition(x, y, foot, pin);
    const name = `${vertexKey(x, y)}:${pin.name}`;
    const px = toScreenX(at.x);
    const py = toScreenY(at.y);
    if (pin.bits) disc(px, py, Math.max(4, s * 0.22), placed ? busColor(sim.bus(name)) : COLOR.floating);
    else disc(px, py, Math.max(2.5, s * 0.13), valueColor(placed ? sim.pin(name) : null));
    if (!text) continue;
    ctx.fillStyle = COLOR.moduleInk;
    ctx.textAlign = pin.side === 3 ? "left" : pin.side === 1 ? "right" : "center";
    const dx = pin.side === 3 ? 0.25 : pin.side === 1 ? -0.25 : 0;
    const dy = pin.side === 0 ? 0.4 : pin.side === 2 ? -0.4 : 0;
    ctx.fillText(pin.name, px + dx * s, py + dy * s, s * 1.6);
  }
}

/** Distance du centre d'un bloc à ses ronds de connexion, en cases (0 s'il n'en a pas). */
function portReach(comp: Comp | undefined): number {
  if (!comp || comp.foot || isTransistor(comp)) return 0;
  return comp.kind === "output" ? 0.38 : 0.4;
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
  if (comp.foot) {
    if (comp.kind === "split") drawSplitter(x, y, comp.foot, placed);
    else drawChip(x, y, comp.foot, placed);
    return;
  }
  const cx = toScreenX(x);
  const cy = toScreenY(y);
  const s = scale;

  // Ronds de connexion : un par côté, sur le bord, là où une piste peut partir.
  // Dès qu'un côté est relié, seuls les côtés reliés gardent leur rond.
  // Ils prennent la couleur du fil du bloc.
  const arms = placed ? circuit.armsAt(x, y) : [];
  const linked = arms.some((arm) => arm !== null);
  const wire = placed ? sim.comp(vertexKey(x, y)) : null;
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

  // Nom d'une broche : au-dessus, ou en dessous si une piste arrive par le haut.
  const drawName = () => {
    if (!comp.name || s < 12) return;
    const ty = cy + (arms[0] && !arms[2] ? 0.72 : -0.68) * s;
    ctx.font = `500 ${Math.round(Math.max(11, s * 0.4))}px system-ui, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.lineWidth = 3;
    ctx.lineJoin = "round";
    ctx.strokeStyle = COLOR.background;
    ctx.strokeText(comp.name, cx, ty);
    ctx.fillStyle = COLOR.moduleInk;
    ctx.fillText(comp.name, cx, ty);
  };

  if (comp.bits) {
    // Un bus : le nombre qu'il porte. Celui d'un input se change par double clic.
    const value = comp.kind === "input" ? (comp.value ?? 0n) : placed ? sim.bus(vertexKey(x, y)) : null;
    const text = value === null ? "?" : value === "error" ? "!" : busText(value, comp.bits);
    ctx.font = `500 ${Math.round(s * 0.4)}px ui-monospace, "SF Mono", Menlo, monospace`;
    const half = Math.max(s * 0.45, ctx.measureText(text).width / 2 + s * 0.14);
    busHalf.set(comp, half);
    ctx.beginPath();
    ctx.roundRect(cx - half, cy - s * 0.36, half * 2, s * 0.72, comp.kind === "input" ? s * 0.08 : s * 0.36);
    ctx.fillStyle = COLOR.raised;
    ctx.fill();
    ctx.strokeStyle = COLOR.moduleInk;
    ctx.lineWidth = Math.max(1.5, s * 0.07);
    ctx.stroke();
    ctx.fillStyle = typeof value === "bigint" ? COLOR.moduleInk : busColor(value);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(text, cx, cy + s * 0.03);
    drawName();
    return;
  }

  if (comp.kind === "output") {
    // Sortie : un voyant à la couleur de son fil (null, 0, 1 ou erreur).
    const value = placed ? sim.comp(vertexKey(x, y)) : null;
    disc(cx, cy, s * 0.38, valueColor(value));
    ctx.strokeStyle = COLOR.moduleInk;
    ctx.lineWidth = Math.max(1, s * 0.05);
    ctx.stroke();
    drawPorts();
    drawName();
    return;
  }

  if (comp.kind === "clock") {
    // Horloge : un boîtier avec un créneau, à la couleur de la phase en cours.
    ctx.beginPath();
    ctx.roundRect(cx - s * 0.4, cy - s * 0.4, s * 0.8, s * 0.8, s * 0.2);
    ctx.fillStyle = COLOR.raised;
    ctx.fill();
    ctx.strokeStyle = COLOR.moduleInk;
    ctx.lineWidth = Math.max(1.5, s * 0.07);
    ctx.stroke();
    ctx.strokeStyle = valueColor(placed ? (sim.clock ? 1 : 0) : 0);
    ctx.lineWidth = Math.max(1.5, s * 0.08);
    ctx.lineJoin = "miter";
    ctx.beginPath();
    ctx.moveTo(cx - s * 0.26, cy + s * 0.16);
    for (const [dx, dy] of [[-0.26, -0.16], [0, -0.16], [0, 0.16], [0.26, 0.16], [0.26, -0.16]] as const) {
      ctx.lineTo(cx + s * dx, cy + s * dy);
    }
    ctx.stroke();
    drawPorts();
    return;
  }

  // Interrupteur, poussoir, input : un boîtier cliquable avec la valeur imposée.
  // L'input est une étiquette en pointe, les deux autres sont arrondis.
  const value: Value = comp.on ? 1 : 0;
  ctx.beginPath();
  if (comp.kind === "input") {
    ctx.moveTo(cx - s * 0.4, cy - s * 0.36);
    ctx.lineTo(cx + s * 0.14, cy - s * 0.36);
    ctx.lineTo(cx + s * 0.45, cy);
    ctx.lineTo(cx + s * 0.14, cy + s * 0.36);
    ctx.lineTo(cx - s * 0.4, cy + s * 0.36);
    ctx.closePath();
  } else {
    ctx.roundRect(cx - s * 0.4, cy - s * 0.4, s * 0.8, s * 0.8, s * 0.2);
  }
  ctx.fillStyle = COLOR.raised;
  ctx.strokeStyle = COLOR.moduleInk;
  ctx.lineWidth = Math.max(1.5, s * 0.07);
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
  drawName();
}

/** Vrai si le dessin en cours contient quelque chose qui bouge encore. */
let moving = false;

function draw() {
  moving = false;
  readFlows();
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
  const buses: string[] = [];
  for (const key of circuit.wires) {
    const { x0, y0, x1, y1 } = wireEnds(key);
    if (!visible(x0, y0)) continue;
    if (sim.netlist.netOfBus.has(key)) {
      buses.push(key);
      continue;
    }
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

  // Bus : une piste épaisse, à la couleur de ce qu'elle porte ; en rouge si une piste simple s'y colle.
  for (const key of buses) {
    const { x0, y0, x1, y1 } = wireEnds(key);
    const color = sim.netlist.clashes.has(key) ? COLOR.error : busColor(sim.bus(key));
    segment(toScreenX(x0), toScreenY(y0), toScreenX(x1), toScreenY(y1), color, wireWidth() * 2.4);
  }

  // Jonctions : les T et les points posés.
  for (const dot of sim.netlist.dots) {
    if (visible(dot.x, dot.y)) {
      const radius = Math.max(3, scale * (dot.wide ? 0.26 : 0.17));
      disc(toScreenX(dot.x), toScreenY(dot.y), radius, dot.wide ? COLOR.low : valueColor(sim.value(dot.net)));
    }
  }

  for (const [key, comp] of circuit.comps) {
    const { x, y } = parseVertex(key);
    const { w, h } = comp.foot ?? { w: 0, h: 0 };
    if (x + w >= left && x <= right && y + h >= top && y <= bottom) drawComp(x, y, comp, true);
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
    const half = isTransistor(comp) ? 0.7 : comp.foot ? 0.3 : 0.52;
    const { w, h } = comp.foot ?? { w: 0, h: 0 };
    const wide = Math.max(scale * half, comp.bits && !comp.foot ? (busHalf.get(comp) ?? 0) + 4 : 0);
    ctx.strokeRect(toScreenX(x) - wide, toScreenY(y - half), scale * w + wide * 2, scale * (h + half * 2));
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
    const path = hover && pendingPath(hover.wx, hover.wy);
    if (hover) start = portToward(anchor.x, anchor.y, hover.wx, hover.wy);
    if (path && path.length > 1) {
      const last = path.length - 1;
      start = portToward(anchor.x, anchor.y, path[1]!.x, path[1]!.y);
      const points = path.map((v, i) =>
        i === 0 ? start : i === last ? portToward(v.x, v.y, path[i - 1]!.x, path[i - 1]!.y) : v,
      );
      ctx.globalAlpha = 0.6;
      ctx.lineCap = "round";
      for (let i = 1; i < points.length; i++) {
        const [a, b] = [points[i - 1]!, points[i]!];
        segment(toScreenX(a.x), toScreenY(a.y), toScreenX(b.x), toScreenY(b.y), COLOR.low, wireWidth());
      }
      ctx.globalAlpha = 1;
    }
    disc(toScreenX(start.x), toScreenY(start.y), Math.max(3, scale * 0.14), COLOR.moduleInk);
  }

  // Composant tiré depuis l'arborescence : rouge là où il ne peut pas se poser.
  if (incoming) {
    const { x, y, comp, allowed } = placement(incoming.id, incoming.wx, incoming.wy);
    ctx.globalAlpha = 0.6;
    drawChip(x, y, comp.foot!, false);
    ctx.globalAlpha = 1;
    if (!allowed) {
      ctx.strokeStyle = COLOR.error;
      ctx.lineWidth = 2;
      ctx.strokeRect(toScreenX(x), toScreenY(y), comp.foot!.w * scale, comp.foot!.h * scale);
    }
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
    else drawComp(x, y, newComp(tool, nextDir), false);
    ctx.globalAlpha = 1;
  }

  updateBitsField();
  updateHeader();
  elapsed = 0; // le temps écoulé n'avance les leviers qu'une fois
  if (moving && frame === 0) frame = requestAnimationFrame(animate);
  else if (!moving && frame === 0) lastFrame = 0;
}

// ---------- Outils ----------

function updateCursor() {
  canvas.style.cursor =
    stroke?.kind === "pan"
      ? "grabbing"
      : spaceHeld
        ? "grab"
        : tool !== "select" || stroke?.kind === "marquee"
          ? "crosshair"
          : stroke?.kind === "move" || (hover && circuit.hitAt(hover.wx, hover.wy))
            ? "pointer"
            : "grab";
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

/** La piste que le prochain clic poserait, du dernier point jusqu'au curseur. */
function pendingPath(wx: number, wy: number) {
  const to = { x: Math.round(wx), y: Math.round(wy) };
  if (!anchor) return null;
  return drawPath(circuit, anchor, to, bendAxis ?? (Math.abs(wx - anchor.x) >= Math.abs(wy - anchor.y) ? "h" : "v"));
}

/** Efface ce qui se trouve sous un point. Renvoie vrai si quelque chose a été effacé. */
function eraseAt(wx: number, wy: number): boolean {
  const hit = circuit.hitAt(wx, wy);
  if (hit) circuit.erase(hit);
  return hit !== null;
}

/** Enfonce ou relâche un poussoir. Ce n'est jamais une étape d'historique. */
function pressButton(comp: Comp, down: boolean) {
  comp.on = down;
  sim.release();
  updateStatus();
}

function toggleSwitch(comp: Comp) {
  comp.on = !comp.on;
  // Basculer relance une simulation arrêtée, sans effacer l'état des bascules.
  sim.release();
  updateStatus();
  // Une bascule d'interrupteur n'est pas une étape d'historique : elle rejoint l'étape courante.
  const history = historyOf(openId);
  history.steps[history.index] = snapshot();
  sync();
  save();
}

function copySelection(): boolean {
  if (selectionSize(selection) === 0) return false;
  clipboard = circuit.extract(selection);
  return true;
}

function deleteSelection() {
  if (selectionSize(selection) === 0) return;
  circuit.removeSelection(selection);
  selection = emptySelection();
  touch();
  commit();
}

function paste() {
  if (!clipboard) return;
  // Le coin haut-gauche de la copie arrive sous le curseur, ou au centre de la vue.
  const wx = hover ? hover.wx : cam.x + canvas.clientWidth / scale / 2;
  const wy = hover ? hover.wy : cam.y + canvas.clientHeight / scale / 2;
  // Les composants copiés reprennent leur forme actuelle ; ceux qui ne peuvent pas entrer ici restent dehors.
  const footprints = project.footprintsFor(openId);
  const comps = clipboard.comps.flatMap(([key, comp]): Clip["comps"] => {
    if (comp.kind !== "chip") return [[key, comp]];
    const foot = footprints(comp.ref ?? "");
    return foot ? [[key, { ...comp, foot }]] : [];
  });
  if (comps.length < clipboard.comps.length) flash("Un composant ne peut pas se contenir lui-même.");
  const pasted = circuit.insertClip({ ...clipboard, comps }, Math.round(wx) - clipboard.x, Math.round(wy) - clipboard.y);
  selectTool("select", true);
  selection = pasted;
  touch();
  commit();
}

function rotate() {
  // Avec une sélection, R tourne chaque transistor sélectionné d'un quart de tour, sur place.
  const turns = (comp: Comp | undefined) => isTransistor(comp) || comp?.kind === "split";
  const selected = [...selection.comps].filter((key) => turns(circuit.comps.get(key)));
  const hoveredKey = hover ? vertexKey(Math.round(hover.wx), Math.round(hover.wy)) : "";
  const hovered = circuit.comps.get(hoveredKey);
  if (selected.length > 0) {
    const stuck = selected.filter((key) => !circuit.rotateComp(key));
    if (stuck.length > 0) flash("Pas assez de place pour tourner.");
    const split = circuit.comps.get(selected[0]!);
    if (split?.kind === "split") nextDir = split.dir;
  } else if (hovered && turns(hovered)) {
    // Sinon, le transistor sous le curseur ; le prochain posé prendra la même orientation.
    circuit.rotateComp(hoveredKey);
    nextDir = hovered.dir;
  } else {
    nextDir = quarterTurn(nextDir);
    save();
    return;
  }
  touch();
  commit();
}

// ---------- Nom des broches ----------

/** Broche en cours de saisie : son nom, ou sa valeur pour un input de 8 bits. */
let renaming: string | null = null;
let editingValue = false;

const startValue = (key: string) => startRename(key, true);

function startRename(key: string, value = false) {
  const comp = circuit.comps.get(key);
  if (!comp || !isPort(comp)) return;
  const { x, y } = parseVertex(key);
  renaming = key;
  editingValue = value;
  nameInput.value = value ? String(comp.value ?? 0n) : (comp.name ?? "");
  nameInput.maxLength = value ? 80 : NAME_MAX;
  nameInput.setAttribute("aria-label", value ? "Valeur" : "Nom de la broche");
  nameInput.style.left = `${toScreenX(x)}px`;
  nameInput.style.top = `${toScreenY(y)}px`;
  nameInput.hidden = false;
  nameInput.focus();
  nameInput.select();
}

function endRename(keep: boolean) {
  if (renaming === null) return;
  const key = renaming;
  renaming = null;
  nameInput.hidden = true;
  const name = nameInput.value.trim();
  if (editingValue) {
    const comp = circuit.comps.get(key);
    // Décimal, ou 0x… en hexadécimal et 0b… en binaire.
    const number = /^(\d+|0x[\da-f]+|0b[01]+)$/i.test(name) ? BigInt(name) : null;
    if (keep && comp?.bits && number !== null && number === maskValue(number, comp.bits)) {
      comp.value = number;
      // Comme un interrupteur : la simulation repart, et ce n'est pas une étape d'historique.
      sim.release();
      updateStatus();
      const history = historyOf(openId);
      history.steps[history.index] = snapshot();
      sync();
      save();
    } else if (keep) flash(`Valeur refusée : ce n'est pas un nombre de ${comp?.bits} bits.`);
    draw();
    return;
  }
  const old = circuit.comps.get(key)?.name;
  if (keep && name !== old) {
    // Renommer ne change pas les fils : la simulation continue, sans perdre l'état des bascules.
    if (circuit.renamePort(key, name)) {
      const component = project.componentById(openId);
      if (component && old) renamePin(component, old, name);
      sync();
      save();
      commit();
    } else flash("Nom refusé : il est vide ou déjà pris.");
  }
  draw();
}

nameInput.addEventListener("keydown", (event) => {
  event.stopPropagation(); // les raccourcis du circuit ne s'appliquent pas pendant la saisie
  if (event.key === "Enter") endRename(true);
  else if (event.key === "Escape") endRename(false);
});
nameInput.addEventListener("blur", () => endRename(true));

canvas.addEventListener("dblclick", (event) => {
  if (tool !== "select") return;
  const rect = canvas.getBoundingClientRect();
  const hit = circuit.hitAt(cam.x + (event.clientX - rect.left) / scale, cam.y + (event.clientY - rect.top) / scale);
  if (hit?.type !== "comp") return;
  const ref = circuit.comps.get(hit.key)?.ref;
  if (ref) openComponent(ref);
  else if (circuit.comps.get(hit.key)?.kind === "input" && circuit.comps.get(hit.key)?.bits) startValue(hit.key);
  else startRename(hit.key);
});

// ---------- Souris ----------

function pointerPosition(event: PointerEvent | WheelEvent) {
  const rect = canvas.getBoundingClientRect();
  const sx = event.clientX - rect.left;
  const sy = event.clientY - rect.top;
  return { sx, sy, wx: cam.x + sx / scale, wy: cam.y + sy / scale };
}

canvas.addEventListener("pointerdown", (event) => {
  if (stroke) return;
  endRename(true);
  bitsField.blur();
  const { sx, sy, wx, wy } = pointerPosition(event);
  const vx = Math.round(wx);
  const vy = Math.round(wy);
  const left = event.button === 0;

  if (event.button === 1 || (left && spaceHeld)) {
    stroke = { kind: "pan", sx, sy, click: false };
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
    const hit = circuit.hitAt(wx, wy);
    if (hit) {
      // Sur un élément : on le sélectionne s'il ne l'est pas, et le glisser déplace la sélection.
      if (!selectionHas(selection, hit)) {
        selection = emptySelection();
        if (hit.type === "wire") for (const key of circuit.wireRun(hit.key)) selection.wires.add(key);
        else selectionAdd(selection, hit);
      }
      stroke = {
        kind: "move",
        base: circuit.clone(),
        origin: selection,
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
    } else if (event.shiftKey) {
      stroke = { kind: "marquee", x0: wx, y0: wy, wx, wy };
    } else {
      // Sur le fond, on attrape la vue. Un simple clic, sans glisser, désélectionne.
      stroke = { kind: "pan", sx, sy, click: true };
    }
  } else if (tool === "wire") {
    stroke = { kind: "none" };
    if (anchor) {
      // Arrivée sur un point de connexion : la pose est finie, le prochain clic choisit un
      // nouveau départ. Dans le vide, la pose repart de là.
      const path = pendingPath(wx, wy);
      if (path) {
        const arrived = circuit.isConnection(vx, vy);
        if (path.length > 1) circuit.layPath(path);
        anchor = arrived ? null : { x: vx, y: vy };
        touch();
      } else {
        flash("Pas de chemin pour une piste jusqu'ici.");
      }
    } else {
      anchor = { x: vx, y: vy };
    }
    bendAxis = null;
  } else if (tool === "point") {
    stroke = { kind: "none" };
    circuit.togglePoint(vx, vy);
    touch();
  } else {
    stroke = { kind: "none" };
    circuit.placeComp(vx, vy, newComp(tool, nextDir));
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
  if (anchor) {
    // Le premier écart après le point posé décide par où part l'angle droit.
    const [ax, ay] = [Math.round(wx) - anchor.x, Math.round(wy) - anchor.y];
    if (ax === 0 && ay === 0) bendAxis = null;
    else bendAxis ??= Math.abs(ax) >= Math.abs(ay) ? "h" : "v";
  }
  if (stroke?.kind === "pan") {
    // Un tremblement de quelques pixels reste un clic.
    if (stroke.click && Math.hypot(sx - stroke.sx, sy - stroke.sy) < 4) return;
    stroke.click = false;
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
      // Revenu au départ : le circuit d'origine tel quel, sans rien recalculer. Place prise ou
      // piste sans chemin : la sélection reste à la dernière position possible.
      const result = dx === 0 && dy === 0 ? { circuit: stroke.base, selection: stroke.origin } : moveSelection(stroke.base, stroke.origin, dx, dy);
      if (result) {
        circuit.replaceWith(result.circuit);
        selection = result.selection;
        rebuild();
      }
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
  updateCursor();
  draw();
});

function endStroke() {
  if (stroke?.kind === "marquee") {
    selection = circuit.selectInZone(
      Math.min(stroke.x0, stroke.wx),
      Math.min(stroke.y0, stroke.wy),
      Math.max(stroke.x0, stroke.wx),
      Math.max(stroke.y0, stroke.wy),
    );
  } else if (stroke?.kind === "pan") {
    if (stroke.click) selection = emptySelection();
  } else if (stroke?.kind === "move") {
    if (stroke.moved) {
      sync();
      save();
    } else if (stroke.hit.type === "comp") {
      // Un simple clic sur un interrupteur le bascule.
      const comp = circuit.comps.get(stroke.hit.key);
      if (comp?.kind === "switch" || (comp?.kind === "input" && !comp.bits)) toggleSwitch(comp);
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
    endRename(true);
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
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
    event.preventDefault(); // sinon le navigateur propose d'enregistrer la page
    if (!stroke && !(event.target instanceof HTMLInputElement)) saveCircuit();
    return;
  }
  // La saisie d'un nom ne déclenche aucun raccourci.
  if (event.target instanceof HTMLInputElement) return;
  const key = event.key.toLowerCase();
  if (view === "shape") {
    if (key === "h") toggleHelp();
    else if (key === "escape") showView("circuit");
    return;
  }

  if (event.metaKey || event.ctrlKey) {
    if (event.altKey || stroke) return;
    if (key === "z") travel(event.shiftKey ? 1 : -1);
    else if (key === "y") travel(1);
    else if (key === "a") {
      // Tout sélectionner, en passant à l'outil Sélection.
      selectTool("select");
      selection = circuit.selectInZone(-Infinity, -Infinity, Infinity, Infinity);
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
  } else if (key === "h") {
    toggleHelp();
  } else if (key === "p" && sim.hasClock) {
    toggleClock();
  } else if (key === "n" && sim.hasClock) {
    stepClock();
  } else if (key === "escape") {
    toggleHelp(false);
  } else if (stroke) {
    return; // pas de modification au clavier pendant un geste à la souris
  } else if (key === "delete" || key === "backspace") {
    deleteSelection();
  } else if (key === "enter" && selection.comps.size === 1) {
    event.preventDefault();
    startRename([...selection.comps][0]!);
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

// Échap ramène toujours à l'outil Sélection, même depuis un champ de saisie ou un menu : en
// capture, pour passer avant ceux qui gardent la touche pour eux.
window.addEventListener(
  "keydown",
  (event) => {
    if (event.key === "Escape") selectTool("select");
  },
  true,
);

// ---------- Aide ----------

const help = document.querySelector<HTMLElement>("#help")!;
const helpButton = document.querySelector<HTMLButtonElement>("#help-button")!;

function toggleHelp(open = help.hidden) {
  help.hidden = !open;
  helpButton.setAttribute("aria-expanded", String(open));
}

helpButton.addEventListener("click", () => {
  toggleHelp();
  helpButton.blur();
});

// ---------- Arborescence et vue Forme ----------

const tree = createTree(document.querySelector<HTMLElement>("#tree")!, {
  project: () => project,
  current: () => openId,
  open: openComponent,
  changed: projectChanged,
  dragging: (at) => {
    const spot = at && overCanvas(at.x, at.y);
    incoming = at && spot ? { id: at.id, ...spot } : null;
    draw();
  },
  drop: dropComponent,
  save: saveCircuit,
  flash,
});
const shapeEditor = createShapeEditor(shapeView, {
  component: () => project.componentById(openId)!,
  changed: save,
});
for (const tab of tabs) {
  tab.addEventListener("click", () => {
    showView(tab.dataset.view === "shape" ? "shape" : "circuit");
    tab.blur();
  });
}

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
bitsField.min = String(BUS_MIN);
bitsField.max = String(BUS_MAX);
bitsField.addEventListener("change", () => setBits(Number(bitsField.value)));
bitsField.addEventListener("keydown", (event) => {
  if (event.key === "Enter" || event.key === "Escape") bitsField.blur();
});
runButton.addEventListener("click", () => {
  toggleClock();
  runButton.blur();
});
document.querySelector<HTMLButtonElement>("#clock-step")!.addEventListener("click", (event) => {
  stepClock();
  (event.currentTarget as HTMLButtonElement).blur();
});
for (const button of speedButtons) {
  button.addEventListener("click", () => {
    // Un second clic sur « Lent » revient à la vitesse normale.
    if (button.dataset.speed === "slow" && sim.speed === "slow") sim.speed = "hz1";
    else if (isSpeed(button.dataset.speed)) sim.speed = button.dataset.speed;
    button.blur();
    updateClockBar();
    save();
  });
}
window.addEventListener("resize", resize);

// ---------- Démarrage ----------

load();
rebuild(false);
commit();
selectTool(tool);
showView("circuit");
resize();
window.setInterval(tick, TICK_MS);
