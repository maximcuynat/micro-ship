// Le circuit vit sur les intersections du quadrillage (coordonnées entières).
// Une piste est un segment d'une case de long, posé SUR une ligne du quadrillage.
// Un transistor est un module centré sur une intersection, avec trois broches
// sur les intersections voisines.

// Côtés : 0 = haut, 1 = droite, 2 = bas, 3 = gauche.
type Side = 0 | 1 | 2 | 3;
const SIDES: readonly Side[] = [0, 1, 2, 3];
const DX = [0, 1, 0, -1] as const;
const DY = [-1, 0, 1, 0] as const;
const opposite = (side: Side): Side => ((side + 2) % 4) as Side;

type Tool = "wire" | "transistor";

const COLOR = {
  background: "#12161c",
  grid: "#1a2028",
  gridMajor: "#2b333f", // réticule : une ligne marquée toutes les 8 cases
  wireOff: "#8a94a0", // état 0
  wireOn: "#3ddc84", // état 1 (aucune piste n'est à 1 tant qu'il n'y a pas de simulation)
  moduleFill: "#1c222b",
  moduleInk: "#cfd6df", // boîtier et symbole : le vert reste la seule couleur vive de l'écran
};

const MAJOR_EVERY = 8;

const STORAGE_KEY = "microship:v1";
const MIN_SCALE = 6;
const MAX_SCALE = 96;

// ---------- État ----------

/** Pistes : "x,y,h" relie (x,y) à (x+1,y) ; "x,y,v" relie (x,y) à (x,y+1). */
const wires = new Set<string>();
/** Transistors : "x,y" (centre) vers le côté de la grille. */
const transistors = new Map<string, Side>();

let tool: Tool = "wire";
let nextGate: Side = 0;
/** Coin haut-gauche de la vue, en cases. */
const cam = { x: -2, y: -2 };
/** Pixels par case. */
let scale = 24;

type Stroke =
  | { kind: "erase"; wx: number; wy: number } // dernière position, en cases
  | { kind: "pan"; sx: number; sy: number } // dernière position, en pixels
  | { kind: "none" };
let stroke: Stroke | null = null;
let hover: { wx: number; wy: number } | null = null;
let spaceHeld = false;
/** Pose de piste en cours : le dernier point posé, d'où part le prochain segment. */
let anchor: { x: number; y: number } | null = null;

const canvas = document.querySelector<HTMLCanvasElement>("#board")!;
const ctx = canvas.getContext("2d")!;
const wireButton = document.querySelector<HTMLButtonElement>("#tool-wire")!;
const transistorButton = document.querySelector<HTMLButtonElement>("#tool-transistor")!;

// ---------- Modèle ----------

const vertexKey = (x: number, y: number) => `${x},${y}`;

/** Clé de la piste entre deux intersections voisines. */
function edgeKey(x0: number, y0: number, x1: number, y1: number): string {
  return y0 === y1 ? `${Math.min(x0, x1)},${y0},h` : `${x0},${Math.min(y0, y1)},v`;
}

function addWire(x0: number, y0: number, x1: number, y1: number) {
  // Le centre d'un transistor appartient au module : aucune piste ne le touche.
  if (transistors.has(vertexKey(x0, y0)) || transistors.has(vertexKey(x1, y1))) return;
  wires.add(edgeKey(x0, y0, x1, y1));
}

function placeTransistor(x: number, y: number, gate: Side) {
  // Un module couvre son centre et ses voisins : on remplace ceux qu'il chevaucherait.
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) transistors.delete(vertexKey(x + dx, y + dy));
  }
  for (const side of SIDES) wires.delete(edgeKey(x, y, x + DX[side], y + DY[side]));
  transistors.set(vertexKey(x, y), gate);
}

/** Efface ce qui se trouve sous un point (en cases) : la piste la plus proche ou le module. */
function eraseAt(wx: number, wy: number) {
  const rx = Math.round(wx);
  const ry = Math.round(wy);
  transistors.delete(vertexKey(rx, ry));
  const distH = Math.abs(wy - ry); // distance à la ligne horizontale la plus proche
  const distV = Math.abs(wx - rx);
  // Parmi les deux pistes candidates à portée, on efface la plus proche qui existe vraiment.
  const candidates = [
    { key: `${Math.floor(wx)},${ry},h`, dist: distH },
    { key: `${rx},${Math.floor(wy)},v`, dist: distV },
  ].sort((a, b) => a.dist - b.dist);
  for (const { key, dist } of candidates) {
    if (dist <= 0.35 && wires.delete(key)) return;
  }
}

/** Trace des pistes d'une intersection à une autre en suivant le quadrillage. */
function wireTo(from: { x: number; y: number }, x1: number, y1: number) {
  const dx = Math.abs(x1 - from.x);
  const dy = Math.abs(y1 - from.y);
  const sx = from.x < x1 ? 1 : -1;
  const sy = from.y < y1 ? 1 : -1;
  let err = dx - dy;
  let x = from.x;
  let y = from.y;
  while (x !== x1 || y !== y1) {
    const px = x;
    const py = y;
    // Un seul axe par pas : on reste toujours sur une ligne du quadrillage.
    if (2 * err > -dy) {
      err -= dy;
      x += sx;
    } else {
      err += dx;
      y += sy;
    }
    addWire(px, py, x, y);
  }
  from.x = x1;
  from.y = y1;
}

/** Prochain point de la pose : le curseur ramené sur la ligne droite qui part du dernier point. */
function nextWaypoint(from: { x: number; y: number }, wx: number, wy: number) {
  return Math.abs(wx - from.x) >= Math.abs(wy - from.y)
    ? { x: Math.round(wx), y: from.y }
    : { x: from.x, y: Math.round(wy) };
}

// ---------- Sauvegarde ----------

let saveTimer: number | undefined;

function saveNow() {
  window.clearTimeout(saveTimer);
  const data = { wires: [...wires], transistors: [...transistors], cam, scale, tool, nextGate };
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

const isSide = (value: unknown): value is Side => value === 0 || value === 1 || value === 2 || value === 3;

function load() {
  let data: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null");
    if (typeof parsed !== "object" || parsed === null) return;
    data = parsed as Record<string, unknown>;
  } catch {
    return;
  }
  if (Array.isArray(data.wires)) {
    for (const key of data.wires) {
      if (typeof key === "string" && /^-?\d+,-?\d+,[hv]$/.test(key)) wires.add(key);
    }
  }
  if (Array.isArray(data.transistors)) {
    for (const entry of data.transistors) {
      if (!Array.isArray(entry)) continue;
      const [key, gate] = entry as unknown[];
      if (typeof key === "string" && /^-?\d+,-?\d+$/.test(key) && isSide(gate)) transistors.set(key, gate);
    }
  }
  const savedCam = data.cam as { x?: unknown; y?: unknown } | undefined;
  if (savedCam && Number.isFinite(savedCam.x) && Number.isFinite(savedCam.y)) {
    cam.x = savedCam.x as number;
    cam.y = savedCam.y as number;
  }
  if (typeof data.scale === "number" && Number.isFinite(data.scale)) {
    scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, data.scale));
  }
  if (data.tool === "wire" || data.tool === "transistor") tool = data.tool;
  if (isSide(data.nextGate)) nextGate = data.nextGate;
}

// ---------- Rendu ----------

const toScreenX = (x: number) => (x - cam.x) * scale;
const toScreenY = (y: number) => (y - cam.y) * scale;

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

const wireWidth = () => Math.max(2, scale * 0.12);

function drawTransistor(x: number, y: number, gate: Side) {
  const cx = toScreenX(x);
  const cy = toScreenY(y);
  const s = scale;
  const gx = DX[gate];
  const gy = DY[gate];
  // Axe du canal : perpendiculaire à la grille.
  const ax = -gy;
  const ay = gx;

  // Broches : du bord du module jusqu'à l'intersection voisine, sur la ligne du quadrillage.
  ctx.lineCap = "round";
  for (const side of SIDES) {
    if (side === opposite(gate)) continue;
    const color = COLOR.wireOff;
    const px = cx + DX[side] * s;
    const py = cy + DY[side] * s;
    segment(cx + DX[side] * s * 0.5, cy + DY[side] * s * 0.5, px, py, color, wireWidth());
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(px, py, Math.max(2.5, s * 0.11), 0, Math.PI * 2);
    ctx.fill();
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
  // C'est cette plaque, et non une couleur, qui indique le côté de la grille.
  ctx.lineCap = "butt";
  const thin = Math.max(1.5, s * 0.08);
  segment(cx - ax * s * 0.5, cy - ay * s * 0.5, cx + ax * s * 0.5, cy + ay * s * 0.5, COLOR.moduleInk, thin);
  const plateX = cx + gx * s * 0.2;
  const plateY = cy + gy * s * 0.2;
  segment(cx + gx * s * 0.5, cy + gy * s * 0.5, plateX, plateY, COLOR.moduleInk, thin);
  segment(plateX - ax * s * 0.25, plateY - ay * s * 0.25, plateX + ax * s * 0.25, plateY + ay * s * 0.25, COLOR.moduleInk, thin);
}

function draw() {
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  const left = Math.floor(cam.x) - 1;
  const top = Math.floor(cam.y) - 1;
  const right = Math.ceil(cam.x + width / scale) + 1;
  const bottom = Math.ceil(cam.y + height / scale) + 1;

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

  // Pistes : toutes à l'état 0 pour l'instant.
  ctx.strokeStyle = COLOR.wireOff;
  ctx.lineWidth = wireWidth();
  ctx.lineCap = "round";
  ctx.beginPath();
  for (const key of wires) {
    const [xs, ys, dir] = key.split(",");
    const x = Number(xs);
    const y = Number(ys);
    if (x < left || x > right || y < top || y > bottom) continue;
    ctx.moveTo(toScreenX(x), toScreenY(y));
    if (dir === "h") ctx.lineTo(toScreenX(x + 1), toScreenY(y));
    else ctx.lineTo(toScreenX(x), toScreenY(y + 1));
  }
  ctx.stroke();

  for (const [key, gate] of transistors) {
    const [xs, ys] = key.split(",");
    const x = Number(xs);
    const y = Number(ys);
    if (x < left || x > right || y < top || y > bottom) continue;
    drawTransistor(x, y, gate);
  }

  // Pose en cours : le dernier point posé et le segment qui sera ajouté au prochain clic.
  if (anchor) {
    const ax = toScreenX(anchor.x);
    const ay = toScreenY(anchor.y);
    ctx.globalAlpha = 0.6;
    if (hover) {
      const next = nextWaypoint(anchor, hover.wx, hover.wy);
      ctx.lineCap = "round";
      segment(ax, ay, toScreenX(next.x), toScreenY(next.y), COLOR.wireOff, wireWidth());
    }
    ctx.globalAlpha = 1;
    ctx.fillStyle = COLOR.moduleInk;
    ctx.beginPath();
    ctx.arc(ax, ay, Math.max(3, scale * 0.14), 0, Math.PI * 2);
    ctx.fill();
  }

  // Aperçu sous le curseur : l'intersection visée, ou le module qui sera posé.
  if (hover && !stroke && !spaceHeld && !anchor) {
    const x = Math.round(hover.wx);
    const y = Math.round(hover.wy);
    ctx.globalAlpha = 0.45;
    if (tool === "transistor") {
      drawTransistor(x, y, nextGate);
    } else {
      ctx.fillStyle = COLOR.wireOff;
      ctx.beginPath();
      ctx.arc(toScreenX(x), toScreenY(y), Math.max(3, scale * 0.14), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
}

// ---------- Interaction ----------

function updateCursor() {
  canvas.style.cursor = stroke?.kind === "pan" ? "grabbing" : spaceHeld ? "grab" : "crosshair";
}

function selectTool(next: Tool) {
  tool = next;
  anchor = null;
  wireButton.setAttribute("aria-pressed", String(tool === "wire"));
  transistorButton.setAttribute("aria-pressed", String(tool === "transistor"));
  save();
  draw();
}

function pointerPosition(event: PointerEvent | WheelEvent) {
  const rect = canvas.getBoundingClientRect();
  const sx = event.clientX - rect.left;
  const sy = event.clientY - rect.top;
  return { sx, sy, wx: cam.x + sx / scale, wy: cam.y + sy / scale };
}

canvas.addEventListener("pointerdown", (event) => {
  if (stroke) return;
  const { sx, sy, wx, wy } = pointerPosition(event);
  const pan = event.button === 1 || (event.button === 0 && spaceHeld);
  if (pan) {
    stroke = { kind: "pan", sx, sy };
  } else if (event.button === 2 && anchor) {
    // Clic droit pendant une pose : on arrête la pose, les segments déjà posés restent.
    stroke = { kind: "none" };
    anchor = null;
  } else if (event.button === 2) {
    stroke = { kind: "erase", wx, wy };
    eraseAt(wx, wy);
  } else if (event.button === 0 && tool === "wire") {
    stroke = { kind: "none" };
    if (anchor) {
      // Point de passage : on pose le segment et la pose repart de ce point.
      const next = nextWaypoint(anchor, wx, wy);
      wireTo(anchor, next.x, next.y);
    } else {
      anchor = { x: Math.round(wx), y: Math.round(wy) };
    }
  } else if (event.button === 0) {
    stroke = { kind: "none" };
    placeTransistor(Math.round(wx), Math.round(wy), nextGate);
  } else {
    return;
  }
  event.preventDefault();
  canvas.setPointerCapture(event.pointerId);
  updateCursor();
  save();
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
  } else if (stroke?.kind === "erase") {
    // On échantillonne le trajet pour ne rien sauter en glissant vite.
    const steps = Math.max(1, Math.ceil(Math.hypot(wx - stroke.wx, wy - stroke.wy) / 0.2));
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      eraseAt(stroke.wx + (wx - stroke.wx) * t, stroke.wy + (wy - stroke.wy) * t);
    }
    stroke.wx = wx;
    stroke.wy = wy;
    save();
  }
  draw();
});

function endStroke() {
  stroke = null;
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

window.addEventListener("keydown", (event) => {
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  if (event.key === "Escape") {
    anchor = null;
    draw();
    return;
  }
  if (event.code === "Space") {
    event.preventDefault();
    spaceHeld = true;
    updateCursor();
    draw();
    return;
  }
  if (event.key.toLowerCase() !== "r") return;
  // Si le curseur est sur un transistor déjà posé, c'est lui qu'on tourne d'un quart de tour ;
  // le prochain transistor posé prendra la même orientation.
  const key = hover ? vertexKey(Math.round(hover.wx), Math.round(hover.wy)) : null;
  const hovered = key === null ? undefined : transistors.get(key);
  if (key !== null && hovered !== undefined) {
    const [xs, ys] = key.split(",");
    nextGate = ((hovered + 1) % 4) as Side;
    placeTransistor(Number(xs), Number(ys), nextGate);
  } else {
    nextGate = ((nextGate + 1) % 4) as Side;
  }
  save();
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

for (const [button, name] of [
  [wireButton, "wire"],
  [transistorButton, "transistor"],
] as const) {
  button.addEventListener("click", () => {
    selectTool(name);
    button.blur(); // sinon Espace (déplacement) réactiverait le bouton
  });
}
window.addEventListener("resize", resize);

load();
selectTool(tool);
resize();
