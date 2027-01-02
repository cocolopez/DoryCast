// DoryCast - interfaz principal.
//
// Estructura: barra de título (unida a la ventana) · herramientas (riel + panel, cajón o burbuja) ·
// visor 3D. Todo el estado vive en el objeto `state`; el contenido de cada herramienta se dibuja en
// su propio bloque (`hosts`), que no se destruye al cambiar de herramienta: así, en la burbuja
// flotante, la ventana de cada herramienta vuelve con todo cargado.

import { saveFile } from "./ui/saveFile";
import { ArticulatorController } from "./ui/articulatorPanel";
import { CbctController } from "./ui/cbctPanel";
import { IdbController } from "./ui/idbPanel";
import "./style.css";
import { Color, Matrix4 } from "three";
import { MeshBVH } from "three-mesh-bvh";
import { biteOcclusion, occlusionFromSurface } from "./analysis/biteAlign";
import { samplePoints } from "./analysis/followup";
import { Viewer } from "./viewer";
import type { ViewName } from "./viewer";
import { guessArch, parseModel } from "./loaders";
import type { Arch } from "./loaders";
import { Vec3, dist } from "./analysis/vec";
import {
  LOWER_ORDER,
  LOWER_TEETH,
  UPPER_ORDER,
  UPPER_TEETH,
  Widths,
  computeBolton,
  spaceAnalysis,
  spaceAnalysisMixed,
  BoltonResult,
} from "./analysis/bolton";
import { archForm, midpoint, speeDepth } from "./analysis/arch";
import { overjetOverbite } from "./analysis/occlusion";
import { runSegmentation } from "./analysis/segService";
import { fillContour } from "./analysis/contour";
import { snapResult, snapSeeds } from "./analysis/snapLasso";
import { autoSeeds, gumAlongPoints, doubtfulTeeth } from "./analysis/autoSeeds";
import type { Doubt } from "./analysis/autoSeeds";
import { archLength, measureTeeth } from "./analysis/toothMetrics";
import type { ToothMetric } from "./analysis/toothMetrics";
import { polylineLength } from "./analysis/vec";
import { LabelHistory, paintSphere } from "./analysis/brush";
import { paintVertices } from "./analysis/lasso";
import {
  APP_NAME,
  APP_VERSION,
  AUTHOR,
  CONTACT_EMAIL,
  DISCLAIMER_KEY,
  DISCLAIMER_TEXT,
  DISCLAIMER_TITLE,
} from "./about";
import { checkForUpdate, showUpdateDialog, updateErrorText, updatesSupported } from "./ui/updates";
import { initialTheme, onThemeChange, setTheme, toggleTheme, VIEWER_BG } from "./ui/theme";
import type { Theme } from "./ui/theme";
import * as chrome from "./ui/chrome";
import { createBackHandler } from "./ui/backButton";
import { readFileBytes } from "./ui/readFile";
import { describePlan, planCaseFolder } from "./ui/caseFolder";
import { LAYOUT_LABELS, LayoutManager } from "./ui/layout";
import { showWelcome, welcomeDone } from "./ui/welcome";
import { mountViewCube } from "./ui/viewCube";
import type { LayoutMode } from "./ui/layout";
import { allGuidesHidden, bindGuide, guideHtml, guideOnly, setAllGuides } from "./ui/guide";
import { SHORTCUT_HELP, resolveShortcut } from "./ui/shortcuts";
import { buildCaseReport } from "./report/caseReport";
import type { ReportData } from "./report/caseReport";
import { computeFrames, stageCountFor } from "./analysis/setup";
import type { RootInput } from "./cbct/roots";
import { makeIdbArch } from "./idb/placement";
import type { IdbArch } from "./idb/placement";
import { FollowupController } from "./ui/followupPanel";
import { TimelineController } from "./ui/timelinePanel";
import { PhotoOverlay } from "./ui/photoOverlay";
import { MAX_PAIRS, MIN_PAIRS, PhotoFit, pointName } from "./ui/photoFit";
import { AndrewsController } from "./ui/andrewsPanel";
import { FlowController } from "./ui/flowPanel";
import type { AndrewsInput } from "./ui/andrewsPanel";
import { autoFold } from "./ui/autoFolds";
import { MEASURE_TABS, SOON, TOOLS, svg, toothName } from "./ui/tools";
import type { MeasureTab } from "./ui/tools";
import type { Tool } from "./ui/tools";
import { CASE_EXTENSION, decodeCase, encodeCase } from "./caseFile";
import { SetupController } from "./ui/setupPanel";
import { ErrorLog } from "./ui/errorLog";
import { CephController } from "./ui/cephPanel";
import { UndercutController } from "./ui/undercutPanel";
import type { CephSaved } from "./ui/cephPanel";
import type { SessionInput } from "./setup/session";

// ---------- estado ----------

type ShowMode = "both" | "none" | Arch;

interface ModelInfo {
  name: string;
  triangles: number;
  /** Bytes del archivo tal cual se abrió (para guardarlo dentro del caso). */
  raw?: ArrayBuffer;
}

interface SegState {
  metrics: ToothMetric[];
  /** Dirección perpendicular al plano oclusal usada al medir. */
  up: Vec3;
  /** Etiqueta por vértice (FDI o 0 = encía); se modifica con el pincel. */
  labels: Int16Array;
  /** Copia de las posiciones originales de los vértices. */
  positions: Float32Array;
  /** Normales por vértice (para que el pincel no pinte la cara de enfrente), si el modelo las tiene. */
  normals: Float32Array | null;
  /** Colores por vértice que se ven en pantalla. */
  colors: Float32Array;
  spacing: number;
  history: LabelHistory;
}

const state = {
  tool: "modelos" as Tool,
  /** Pestaña abierta en «Medidas». */
  measureTab: "medir" as MeasureTab,
  /** Qué arcadas se ven (vale para todas las herramientas). */
  show: "both" as ShowMode,
  seg: {} as Partial<Record<Arch, SegState>>,
  segArch: "upper" as Arch,
  // Por defecto, de primer molar a primer molar (los 12 dientes del análisis de Bolton).
  segTeeth: { upper: [...UPPER_TEETH], lower: [...LOWER_TEETH] } as Record<Arch, number[]>,
  /** Dientes dudosos de la última segmentación automática (no se guardan en el caso). */
  segDoubt: { upper: [], lower: [] } as Record<Arch, Doubt[]>,
  /** Pincel de retoque manual: diente a pintar (0 = encía), radio en mm y arcada donde está activo. */
  showLabels: true,
  brush: { tooth: 0, radius: 1.2, arch: null as Arch | null, mode: "pincel" as "pincel" | "lazo" | "contorno", snap: true, through: true },
  models: {} as Partial<Record<Arch, ModelInfo>>,
  widths: {} as Widths,
  arcLength: {} as Partial<Record<Arch, number>>,
  /** Espacio en dentición mixta: caninos y premolares sin salir se estiman (Tanaka-Johnston). */
  mixedDentition: false,
  distances: [] as number[],
  occlusion: null as null | { overjet: number; overbite: number },
  arch: null as null | ReturnType<typeof archForm>,
  spee: null as null | number,
};

// ---------- utilidades ----------

const $ = <T extends HTMLElement>(sel: string, root: ParentNode = document): T => {
  const el = root.querySelector<T>(sel);
  if (!el) throw new Error(`No se encontró ${sel}`);
  return el;
};

const esc = (s: string): string =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const mm = (v: number, d = 2): string => `${v.toFixed(d)} mm`;
const icon = (name: string): string => svg(name);

// ---------- estructura base ----------

if (chrome.isTauri()) document.body.classList.add("tauri");
// Android: misma interfaz, sin controles de ventana ni F11, con la barra adaptada al ancho del teléfono.
if (chrome.isAndroid()) document.body.classList.add("android");

$("#app").innerHTML = `
  <div id="fs-zone"></div>
  <header class="titlebar" data-tauri-drag-region>
    <div class="brand" data-tauri-drag-region><img src="./icono.png" alt=""/><span><span class="dory">Dory</span><span class="cast">Cast</span></span></div>
    <div class="menu-wrap case-menu-wrap">
      <button class="btn" id="btn-case" title="Nuevo, abrir y guardar el caso; abrir modelos">Caso ▾</button>
      <div class="menu left" id="case-menu">
        <button data-do="new-case"><b>Nuevo caso</b><span>Descartar todo y empezar de cero</span></button>
        <button data-do="open-case"><b>Abrir caso…</b><span>Un caso guardado (Ctrl+O)</span></button>
        <button data-do="save-case"><b>Guardar caso</b><span>Modelos, segmentación y setup (Ctrl+S)</span></button>
        <button data-do="open-upper" class="menu-sep"><b>Abrir modelo superior…</b><span>.STL o .PLY</span></button>
        <button data-do="open-lower"><b>Abrir modelo inferior…</b><span>.STL o .PLY</span></button>
        <button data-do="open-folder" class="menu-sep"><b>Abrir carpeta del caso…</b><span>Modelos, bucales y CBCT de una vez</span></button>
      </div>
    </div>
    <button class="btn case-act" id="open-upper">Abrir superior</button>
    <button class="btn case-act" id="open-lower">Abrir inferior</button>
    <input type="file" id="case-folder" hidden multiple webkitdirectory />
    <button class="btn case-act" id="open-folder" hidden>Abrir carpeta</button>
    <button class="btn case-act" id="new-case" title="Descartar el caso actual y empezar de cero">Nuevo caso</button>
    <button class="btn case-act" id="open-case" title="Abrir un caso guardado (Ctrl+O)">Abrir caso</button>
    <button class="btn case-act" id="save-case" title="Guardar el caso: modelos, segmentación y setup (Ctrl+S)">Guardar caso</button>
    <button class="btn" id="report" title="Informe del caso en PDF (Ctrl+P)">Informe (PDF)</button>
    <div class="spacer" data-tauri-drag-region></div>
    <div class="menu-wrap">
      <button class="tbtn" id="btn-layout" title="Disposición de las herramientas">${icon("disposicion")}</button>
      <div class="menu" id="layout-menu">${(Object.keys(LAYOUT_LABELS) as LayoutMode[])
        .map((m) => `<button data-layout="${m}"><b>${LAYOUT_LABELS[m].title}</b><span>${LAYOUT_LABELS[m].desc}</span></button>`)
        .join("")}<button data-open-welcome class="menu-sep"><b>Configuración inicial…</b><span>Tema y forma de las herramientas</span></button></div>
    </div>
    <button class="tbtn" id="btn-guide" title="Mostrar u ocultar las guías">${icon("ayuda")}</button>
    <button class="tbtn" id="btn-theme" title="Modo oscuro / claro"></button>
    <button class="tbtn" id="btn-fs" title="Pantalla completa (F11)">${icon("pantalla")}</button>
    <button class="btn" id="about">Acerca de</button>
    <div class="winctl">
      <button id="win-min" title="Minimizar">${icon("minimizar")}</button>
      <button id="win-max" title="Maximizar"></button>
      <button id="win-close" class="close" title="Cerrar">${icon("cerrar")}</button>
    </div>
    <input type="file" id="file" accept=".stl,.ply" hidden />
    <input type="file" id="case-file" accept=".dory" hidden />
  </header>
  <div class="body" id="body">
    <nav class="rail" id="rail">
      ${TOOLS.map((t) => `<button data-tool="${t.id}" title="${t.label}">${icon(t.icon)}<span>${t.label}</span></button>`).join("")}
      ${SOON.length ? `<div class="sep">Pronto</div>` : ""}
      ${SOON.map((t) => `<button disabled title="${t.label} (próxima etapa)">${icon(t.icon)}<span>${t.label}</span></button>`).join("")}
    </nav>
    <aside class="panel" id="panel"><div id="panel-body"></div></aside>
    <button class="drawer-handle" id="drawer-handle">›</button>
    <main class="stage" id="stage">
      <div id="viewport"></div>
      <div class="empty-hint" id="empty"><img src="./icono.png" alt=""/><b>Abrí un modelo para empezar</b><span>${chrome.isAndroid() ? "Tocá ☰ arriba y elegí «Abrir superior» o «Abrir inferior»" : "Arrastrá un archivo .STL o .PLY, o usá los botones de arriba"}</span></div>
      <div class="archswitch" id="archswitch"><span>Arcadas</span>
        <button data-show="both">Ambas</button><button data-show="upper">Superior</button><button data-show="lower">Inferior</button>
        <button id="elems-btn" class="eye" title="Qué se ve: modelo, colores, números, raíces, puntos…" aria-label="Qué se ve" aria-expanded="false"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7S1 12 1 12z"/><circle cx="12" cy="12" r="3"/></svg></button></div>
      <div class="elems-pop" id="elems-pop" hidden></div>
      <div class="pickbar" id="pickbar"><span class="dot"></span><div class="txt"><span id="pick-text"></span><span id="pick-hint"></span></div><button class="btn small" id="pick-done" hidden>Terminar</button><button class="btn small" id="pick-undo" title="Quitar el último punto (Retroceso)" disabled>‹ Atrás</button><button class="btn small" id="pick-cancel">Cancelar</button></div>
    </main>
  </div>
  <footer class="statusbar"><span id="status">Listo</span><button class="errbtn" id="errbtn" hidden title="Ver el registro de errores"></button></footer>
  <div id="toast"></div>
`;

const viewer = new Viewer($("#viewport"));
const photo = new PhotoOverlay($("#stage"), () => { /* sin acción */ });
const photoFit = new PhotoFit($("#stage"), viewer, () => photo.element, () => { if (state.tool === "modelos") renderPanel(); },
  (r) => {
    // el balanceo de la cámara es 0: se compensa girando la foto; el campo de visión estimado se aplica a la cámara del visor
    photo.set({ rot: -r.rollDeg });
    if (Math.abs(r.fov - viewer.camera.fov) > 0.01) { viewer.camera.fov = r.fov; viewer.camera.updateProjectionMatrix(); }
  });
// Registro de errores inesperados (indicador en la barra de estado).
const errorLog = new ErrorLog();
window.addEventListener("error", (e) => errorLog.add("error", e.error ?? e.message));
window.addEventListener("unhandledrejection", (e) => errorLog.add("promesa", e.reason));
const refreshErrBtn = (): void => {
  const b = document.getElementById("errbtn");
  if (!b) return;
  b.hidden = errorLog.count === 0;
  b.textContent = `⚠ ${errorLog.count} ${errorLog.count === 1 ? "error" : "errores"}`;
};
errorLog.onChange(refreshErrBtn);
function showErrorLog(): void {
  if (document.querySelector("#errlog-modal")) return;
  const modal = document.createElement("div");
  modal.className = "modal";
  modal.id = "errlog-modal";
  const draw = (): void => {
    const items = errorLog.list();
    modal.innerHTML = `<div class="box wide" style="text-align:left"><h3 style="margin-top:0">Registro de errores</h3>
      <p class="sub">Fallos inesperados de esta sesión. Si algo no anda, tocá «Copiar todo» y pegalo en un mensaje.</p>
      <pre id="errlog-text" class="errlog">${items.length ? esc(errorLog.format()) : "Sin errores."}</pre>
      <div style="text-align:right;margin-top:8px"><button class="btn" id="el-copy">Copiar todo</button> <button class="btn" id="el-clear">Limpiar</button> <button class="btn primary" id="el-close">Cerrar</button></div></div>`;
    modal.querySelector("#el-copy")!.addEventListener("click", async () => {
      try { await navigator.clipboard.writeText(errorLog.format(`${navigator.userAgent}`)); status("Registro copiado."); } catch { status("No se pudo copiar; seleccioná el texto a mano."); }
    });
    modal.querySelector("#el-clear")!.addEventListener("click", () => { errorLog.clear(); draw(); });
    modal.querySelector("#el-close")!.addEventListener("click", () => modal.remove());
  };
  modal.addEventListener("click", (e) => { if (e.target === modal) modal.remove(); });
  draw();
  document.body.appendChild(modal);
}
document.getElementById("errbtn")?.addEventListener("click", showErrorLog);
let toastTimer = 0;
const status = (msg: string): void => {
  $("#status").textContent = msg;
  // En pantalla completa no hay barra de estado: el aviso sale como cartel pasajero.
  if (document.body.classList.contains("fs")) {
    const t = $("#toast");
    t.textContent = msg;
    t.classList.add("show");
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => t.classList.remove("show"), 3500);
  }
};

// ---------- contenido de cada herramienta ----------

const panelBody = $("#panel-body");
const hosts = {} as Record<Tool, HTMLElement>;
for (const t of TOOLS) {
  const h = document.createElement("div");
  h.className = "tool-host";
  h.dataset.host = t.id;
  panelBody.appendChild(h);
  hosts[t.id] = h;
  if (t.id !== "medidas") autoFold(h, t.id);
}
/** Dentro de «Medidas» cada pestaña tiene su propio contenedor. */
const tabHosts = {} as Record<MeasureTab, HTMLElement>;
{
  const bar = document.createElement("div");
  bar.className = "mtabs";
  bar.id = "mtabs";
  hosts.medidas.appendChild(bar);
  for (const t of MEASURE_TABS) {
    const h = document.createElement("div");
    h.className = "mtab-host";
    hosts.medidas.appendChild(h);
    tabHosts[t.id] = h;
    if (t.id !== "cefa" && t.id !== "retencion") autoFold(h, "medidas-" + t.id); // la cefalometría es corta y sus botones tienen que verse siempre
  }
}

/** Barra «Volver al flujo guiado»: solo existe mientras se está en una herramienta a la que se llegó con «Ir» del flujo guiado. */
const flowBack = document.createElement("div");
flowBack.className = "flow-back";
flowBack.hidden = true;
flowBack.innerHTML = `<button class="btn small" id="flow-back-btn" title="Volver a la lista de pasos del flujo guiado">‹ Volver al flujo guiado</button>`;
panelBody.prepend(flowBack);
flowBack.querySelector("#flow-back-btn")!.addEventListener("click", () => selectTool("flujo"));

// ---------- disposición (barra fija, cajón o burbuja) ----------

const layout = new LayoutManager(
  {
    body: $("#body"),
    stage: $("#stage"),
    panelAside: $("#panel"),
    panelBody,
    drawerHandle: $("#drawer-handle"),
  },
  { currentTool: () => state.tool, selectTool },
);

function selectTool(tool: Tool, viaFlow = false): void {
  flowBack.hidden = !(viaFlow && tool !== "flujo"); // cualquier otro camino (riel, burbuja, atajo) apaga el «Volver»
  cancelPick();
  stopBrush();
  const wasSetup = state.tool === "setup";
  const wasArt = state.tool === "articulador";
  const wasIdb = state.tool === "cementado";
  const wasCbct = state.tool === "cbct";
  const wasFollow = state.tool === "seguimiento";
  const wasAndrews = state.tool === "andrews";
  state.tool = tool;
  if (wasAndrews && tool !== "andrews") andrews.leave();
  if (tool === "andrews") andrews.enter();
  if (wasSetup && tool !== "setup") setup?.leave();
  if (wasArt && tool !== "articulador") articulator.leave();
  if (tool === "setup") setup?.enter();
  if (wasIdb && tool !== "cementado") idb.leave();
  if (tool === "articulador") articulator.enter();
  if (tool === "cementado") idb.enter();
  if (wasCbct && tool !== "cbct") cbct.leave();
  if (tool === "cbct") cbct.enter();
  if (wasFollow && tool !== "seguimiento") followup.leave();
  if (tool === "seguimiento") followup.enter();
  renderPanel();
  layout.toolChanged(tool);
}

function syncLayoutMenu(): void {
  document.querySelectorAll<HTMLButtonElement>("[data-layout]").forEach((b) => b.classList.toggle("sel", b.dataset.layout === layout.mode));
}
syncLayoutMenu();
const layoutMenu = $("#layout-menu");
$("#btn-layout").addEventListener("click", (e) => {
  e.stopPropagation();
  layoutMenu.classList.toggle("open");
});
layoutMenu.querySelector("[data-open-welcome]")!.addEventListener("click", () => {
  layoutMenu.classList.remove("open");
  showWelcome(layout, syncLayoutMenu);
});
layoutMenu.querySelectorAll<HTMLButtonElement>("[data-layout]").forEach((b) =>
  b.addEventListener("click", () => {
    layout.setMode(b.dataset.layout as LayoutMode);
    syncLayoutMenu();
    layoutMenu.classList.remove("open");
  }),
);
const caseMenu = $("#case-menu");
$("#btn-case").addEventListener("click", (e) => {
  e.stopPropagation();
  layoutMenu.classList.remove("open");
  caseMenu.classList.toggle("open");
});
// Escritorio: los botones sueltos quedan ocultos y el menú «Caso» los acciona (en Android siguen las mismas acciones desde el menú ☰).
caseMenu.querySelectorAll<HTMLButtonElement>("[data-do]").forEach((b) =>
  b.addEventListener("click", () => {
    caseMenu.classList.remove("open");
    $<HTMLButtonElement>(`#${b.dataset.do}`).click();
  }),
);
document.addEventListener("pointerdown", (e) => {
  if (!(e.target as HTMLElement).closest(".menu-wrap")) { layoutMenu.classList.remove("open"); caseMenu.classList.remove("open"); }
});

document.querySelectorAll<HTMLButtonElement>("[data-tool]").forEach((b) =>
  b.addEventListener("click", () => layout.toolClicked(b.dataset.tool as Tool)),
);

// ---------- tema ----------

const themeBtn = $("#btn-theme");
function paintThemeButton(t: Theme): void {
  themeBtn.innerHTML = icon(t === "dark" ? "sol" : "luna");
  themeBtn.title = t === "dark" ? "Pasar a modo claro" : "Pasar a modo oscuro";
}
onThemeChange((t) => {
  viewer.setBackground(VIEWER_BG[t]);
  paintThemeButton(t);
  void chrome.setNativeTheme(t);
});
themeBtn.addEventListener("click", toggleTheme);
setTheme(initialTheme(), false);

// ---------- ventana: barra de título y pantalla completa ----------

const maxBtn = $("#win-max");
async function paintMaxButton(): Promise<void> {
  const m = await chrome.isMaximized();
  maxBtn.innerHTML = m
    ? '<svg viewBox="0 0 24 24"><path d="M8 8h11v11H8z M5 16V5h11"/></svg>'
    : '<svg viewBox="0 0 24 24"><path d="M5 5h14v14H5z"/></svg>';
  maxBtn.title = m ? "Restaurar" : "Maximizar";
}
void paintMaxButton();
void chrome.onWindowResized(() => void paintMaxButton());
$("#win-min").addEventListener("click", () => void chrome.minimizeWindow());
maxBtn.addEventListener("click", () => void chrome.toggleMaximizeWindow());
$("#win-close").addEventListener("click", () => void chrome.closeWindow());

let fullscreen = false;
function paintFullscreen(on: boolean): void {
  fullscreen = on;
  document.body.classList.toggle("fs", on);
  $("#btn-fs").innerHTML = icon(on ? "pantallaSalir" : "pantalla");
  $("#btn-fs").title = on ? "Salir de pantalla completa (F11)" : "Pantalla completa (F11)";
  if (on) status("Pantalla completa: acercá el mouse al borde de arriba para ver la barra.");
}
async function toggleFullscreen(): Promise<void> {
  paintFullscreen(await chrome.setFullscreen(!fullscreen));
}
$("#btn-fs").addEventListener("click", () => void toggleFullscreen());
document.addEventListener("fullscreenchange", () => paintFullscreen(!!document.fullscreenElement));

// ---------- guías ----------

const guideBtn = $("#btn-guide");
function paintGuideButton(): void {
  const hidden = allGuidesHidden();
  guideBtn.classList.toggle("on", !hidden);
  guideBtn.title = hidden ? "Mostrar las guías" : "Ocultar todas las guías (ya sé usar el programa)";
}
paintGuideButton();
guideBtn.addEventListener("click", () => {
  // Con el panel de herramientas cerrado (cajón o burbuja) no se vería ningún cambio: primero se abre la herramienta actual con sus guías.
  if (!layout.panelVisible()) {
    if (allGuidesHidden()) setAllGuides(true);
    paintGuideButton();
    renderPanel();
    layout.reveal();
    status("Guías mostradas en cada herramienta. Tocá el ? otra vez para ocultarlas.");
    return;
  }
  const mostrar = allGuidesHidden();
  setAllGuides(mostrar);
  paintGuideButton();
  renderPanel();
  status(mostrar ? "Guías mostradas en cada herramienta. Tocá el ? otra vez para ocultarlas." : "Guías ocultas. Tocá el ? otra vez para mostrarlas.");
});

// ---------- qué arcadas se ven ----------

/** Arcadas ocultadas un momento (mientras se hacen clics o se retoca la otra). */
const pickHidden = new Set<Arch>();
/** Controlador de la herramienta Setup (se crea más abajo, cuando ya existen los paneles). */
let setup: SetupController | null = null;

const articulator = new ArticulatorController({
  host: hosts.articulador,
  viewer,
  status,
  labels: (a) => state.seg[a]?.labels ?? null,
  restoreColors: (a) => viewer.setVertexColors(a, state.seg[a]?.colors ?? null),
  showBoth: () => {
    if (state.show !== "both") setShow("both");
  },
  base: () => occlusion?.pose ?? null,
});

const idb = new IdbController({
  host: hosts.cementado,
  viewer,
  input: (arch) => {
    const seg = state.seg[arch];
    if (!seg || seg.metrics.length === 0) return null;
    return { positions: seg.positions, index: null, labels: seg.labels, metrics: seg.metrics, order: orderOf(arch), occlusal: seg.up };
  },
  status,
  rerender: renderPanel,
  refreshVisibility: applyVisibility,
  goSegmentar: () => selectTool("segmentar"),
  save: saveFile,
});

const cbct = new CbctController({
  host: hosts.cbct,
  viewer,
  orderOf: (a) => orderOf(a),
  volumeChanged: () => { refreshEmpty(); askCaseName(""); },
  sendToCeph: async (png, name, mm) => {
    await ceph.loadGenerated(png, name, mm);
    selectTool("medidas");
    state.measureTab = "cefa";
    renderPanel();
  },
  roots: () => {
    const out: RootInput[] = [];
    for (const a of ["upper", "lower"] as Arch[]) {
      const seg = state.seg[a];
      if (!seg || seg.metrics.length === 0) continue;
      const order = orderOf(a);
      const present = order.filter((f) => seg.metrics.some((m) => m.fdi === f));
      const frames = computeFrames(present.map((f) => ({ fdi: f, centroid: seg.metrics.find((m) => m.fdi === f)!.centroid })), seg.up);
      for (const m of seg.metrics) {
        const fr = frames.get(m.fdi);
        if (fr) out.push({ fdi: m.fdi, pivot: m.centroid, apical: [-fr.v[0], -fr.v[1], -fr.v[2]], width: m.width });
      }
    }
    return out;
  },
  guideArchs: () => {
    const out: { arch: Arch; data: IdbArch }[] = [];
    for (const a of ["upper", "lower"] as Arch[]) {
      const seg = state.seg[a];
      const geo = viewer.getGeometry(a);
      if (!seg || !geo || seg.metrics.length === 0 || !geo.index) continue;
      out.push({ arch: a, data: makeIdbArch({ positions: seg.positions, index: null, labels: seg.labels, metrics: seg.metrics, order: orderOf(a), occlusal: seg.up }, geo) });
    }
    return out;
  },
  status,
  rerender: renderPanel,
  save: saveFile,
});

const tlHost = document.createElement("div");
const fuHost = document.createElement("div");
hosts.seguimiento.append(tlHost, fuHost);
const timeline = new TimelineController({
  host: tlHost,
  status,
  rerender: renderPanel,
  stages: () => setup?.maxStages() ?? 0,
  scans: () => followup.scans().map((x) => ({ arch: x.arch === "upper" ? "Superior" : "Inferior", name: x.name, date: x.date })),
  caseName: () => caseName,
  save: saveFile,
});

const followup = new FollowupController({
  host: fuHost,
  viewer,
  status,
  rerender: renderPanel,
  input: (arch) => {
    const seg = state.seg[arch];
    if (!seg || seg.metrics.length === 0) return null;
    const present = orderOf(arch).filter((f) => seg.metrics.some((m) => m.fdi === f));
    return {
      labels: seg.labels,
      positions: seg.positions,
      teeth: present.map((f) => ({ fdi: f, centroid: seg.metrics.find((m) => m.fdi === f)!.centroid })),
      occlusal: seg.up,
    };
  },
  restoreColors: (a) => viewer.setVertexColors(a, state.seg[a]?.colors ?? null),
  refreshVisibility: () => applyVisibility(),
  pick: (o) => startPick({ labels: [o.label], hints: o.hint ? [o.hint] : undefined, onDone: ([p]) => o.onDone(p), onCancel: o.onCancel }),
  save: saveFile,
});

/** Lo que se muestra de cada modelo (lista «Qué se ve»). El modelo mismo se controla con Superior / Inferior. */
const elems = { colors: { upper: true, lower: true } as Record<Arch, boolean>, numbers: { upper: true, lower: true } as Record<Arch, boolean>, markers: true };

function applyElements(): void {
  let anyShown = false;
  for (const a of ["upper", "lower"] as Arch[]) {
    const shown = viewer.has(a) && (state.show === "both" || state.show === a) && !pickHidden.has(a);
    if (shown) anyShown = true;
    // los números (y los puntos) acompañan al modelo: si se oculta, se ocultan también
    viewer.setLabelsVisibleFor(a, shown && elems.numbers[a]);
    const seg = state.seg[a];
    if (seg) viewer.setVertexColors(a, elems.colors[a] ? seg.colors : null);
  }
  viewer.setMarkersVisible(anyShown && elems.markers);
}

function applyVisibility(): void {
  for (const a of ["upper", "lower"] as Arch[]) {
    const shown = viewer.has(a) && (state.show === "both" || state.show === a) && !pickHidden.has(a);
    // Con la herramienta Setup, la malla original se reemplaza por los dientes separados.
    viewer.setVisible(a, shown && !setup?.covers(a));
    setup?.sync(a, shown);
    idb.sync(a, shown);
  }
  applyElements();
  document.querySelectorAll<HTMLButtonElement>("[data-show]").forEach((b) => {
    const v = b.dataset.show as "both" | Arch;
    const visible = (x: Arch): boolean => viewer.has(x) && (state.show === "both" || state.show === x);
    const sel = v === "both" ? viewer.has("upper") && viewer.has("lower") && state.show === "both" : visible(v);
    b.classList.toggle("sel", sel);
    b.setAttribute("aria-pressed", String(sel));
    b.disabled = v !== "both" && !viewer.has(v);
  });
}

function setShow(m: ShowMode): void {
  state.show = m;
  applyVisibility();
}

/**
 * Superior / Inferior se prenden y apagan de a una (sin quitar el modelo, solo no se ve); «Ambas» prende las dos.
 * Apagar las dos deja la pantalla libre para ver solo el CBCT.
 */
function toggleShow(a: Arch): void {
  const on = (x: Arch): boolean => viewer.has(x) && (state.show === "both" || state.show === x);
  const want: Record<Arch, boolean> = { upper: on("upper"), lower: on("lower") };
  want[a] = !want[a];
  const other: Arch = a === "upper" ? "lower" : "upper";
  // Una arcada que no está cargada no cuenta: si queda cargada solo una, «both» equivale a esa.
  if (want.upper && want.lower) setShow("both");
  else if (want[a]) setShow(a);
  else if (want[other]) setShow(other);
  else setShow("none");
}

/** El cartel «Abrí un modelo» solo va cuando no hay nada para mirar (ni modelos ni CBCT). */
function refreshEmpty(): void {
  const nada = !viewer.has("upper") && !viewer.has("lower") && !cbct.vol;
  $("#empty").style.display = nada ? "flex" : "none";
}
document.querySelectorAll<HTMLButtonElement>("[data-show]").forEach((b) =>
  b.addEventListener("click", () => {
    const v = b.dataset.show as "both" | Arch;
    if (v === "both") setShow("both");
    else toggleShow(v);
  }),
);
applyVisibility();

// ---------- selección de puntos ----------

interface PickOptions {
  /** Etiquetas de cada punto (modo fijo). */
  labels?: string[];
  /** Indicación detallada de cada punto (solo se muestra con la guía visible). */
  hints?: string[];
  /** Modo abierto: se marcan puntos hasta pulsar Terminar/Enter. */
  openLabel?: string;
  hint?: string;
  minPoints?: number;
  onDone: (points: Vec3[]) => void;
  /** Se llama si la selección se cancela (Esc, otra herramienta...). */
  onCancel?: () => void;
}

let pick: (PickOptions & { points: Vec3[] }) | null = null;

function updatePickBar(): void {
  const bar = $("#pickbar");
  document.body.classList.toggle("picking", !!pick);
  if (!pick) {
    bar.classList.remove("on");
    return;
  }
  bar.classList.add("on");
  const n = pick.points.length;
  if (pick.labels) $("#pick-text").textContent = `Marque: ${pick.labels[n]} (${n + 1}/${pick.labels.length})`;
  else $("#pick-text").textContent = `${pick.openLabel} · ${n} punto${n === 1 ? "" : "s"}`;
  const hint = pick.labels ? pick.hints?.[n] : pick.hint;
  // La indicación de cada punto se muestra siempre (es la instrucción de dónde marcar); en el teléfono se suma cómo usar la mira.
  const touchHint = chrome.isAndroid() ? "Apoyá el dedo, llevá la mira al punto y soltá · dos dedos mueven la cámara." : "";
  $("#pick-hint").textContent = [hint, touchHint].filter(Boolean).join(" ");
  $<HTMLButtonElement>("#pick-undo").disabled = n === 0;
  const done = $<HTMLButtonElement>("#pick-done");
  done.hidden = !!pick.labels;
  done.disabled = n < (pick.minPoints ?? 2);
}

function startPick(opts: PickOptions): void {
  if (!viewer.has("upper") && !viewer.has("lower")) {
    status("Primero abra un modelo.");
    return;
  }
  cancelPick();
  stopBrush();
  viewer.clearMarkers();
  pick = { ...opts, points: [] };
  viewer.setPicking(true, onPoint);
  updatePickBar();
}

function onPoint(p: Vec3): void {
  if (!pick) return;
  pick.points.push(p);
  viewer.addMarker(p);
  if (pick.labels && pick.points.length === pick.labels.length) finishPick();
  else updatePickBar();
}

function finishPick(): void {
  if (!pick) return;
  const { points, onDone } = pick;
  pick = null;
  viewer.setPicking(false);
  updatePickBar();
  onDone(points);
}

function cancelPick(): void {
  if (!pick) return;
  const onCancel = pick.onCancel;
  pick = null;
  viewer.setPicking(false);
  viewer.clearMarkers();
  updatePickBar();
  onCancel?.();
}

/** Vuelve atrás un punto (el último) sin perder los anteriores. */
function undoPickPoint(): void {
  if (!pick || pick.points.length === 0) return;
  pick.points.pop();
  viewer.removeLastMarker();
  updatePickBar();
}
$("#pick-undo").addEventListener("click", undoPickPoint);
$("#pick-cancel").addEventListener("click", cancelPick);
$("#pick-done").addEventListener("click", () => {
  if (pick && pick.points.length >= (pick.minPoints ?? 2)) finishPick();
});
window.addEventListener("keydown", (e) => {
  const el = e.target as HTMLElement | null;
  if (pick && pick.points.length > 0 && (e.key === "Backspace" || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z")) && !(el && /INPUT|TEXTAREA|SELECT/.test(el.tagName))) {
    e.preventDefault();
    undoPickPoint();
    return;
  }
  const act = resolveShortcut({ key: e.key, ctrlKey: e.ctrlKey, metaKey: e.metaKey, altKey: e.altKey, target: el?.tagName, editable: !!el?.isContentEditable });
  if (act && !e.repeat) {
    if (act.kind === "tool") {
      const t = TOOLS[act.index];
      if (t) selectTool(t.id);
    } else if (act.kind === "view") viewer.setView(act.view);
    else if (act.kind === "show") setShow(state.show === "both" ? "upper" : state.show === "upper" ? "lower" : state.show === "lower" ? "none" : "both");
    else if (act.kind === "theme") toggleTheme();
    else if (act.kind === "report") {
      e.preventDefault();
      void saveReport();
    } else if (act.kind === "help") {
      e.preventDefault();
      showShortcuts();
    }
    return;
  }
  if (e.key === "Escape") {
    cancelPick();
    setup?.cancel();
    layout.closeRadial();
    layoutMenu.classList.remove("open");
  }
  if (state.brush.arch && state.brush.mode !== "pincel" && !(e.target as HTMLElement).closest?.("input,select,textarea")) {
    if (e.key === "Enter") viewer.lassoClose();
    else if (e.key === "Escape") viewer.lassoCancel();
    else if (e.key === "Backspace") {
      e.preventDefault();
      viewer.lassoUndoPoint();
    }
  }
  if (e.key === "Enter" && pick && !pick.labels && pick.points.length >= (pick.minPoints ?? 2)) finishPick();
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
    e.preventDefault();
    void saveCase();
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "o") {
    e.preventDefault();
    caseInput.click();
  }
  if (e.key === "F11") {
    e.preventDefault();
    void toggleFullscreen();
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z" && state.brush.arch) {
    e.preventDefault();
    undoBrush();
  }
});

// ---------- Android: menú ☰ y toques ----------

if (chrome.isAndroid()) {
  // En el teléfono los botones de archivo van detrás de un botón ☰ para dejar lugar al visor.
  const more = document.createElement("button");
  more.className = "tbtn";
  more.id = "btn-more";
  more.title = "Menú: abrir, guardar, informe";
  more.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 7h16M4 12h16M4 17h16"/></svg>';
  const bar = document.querySelector<HTMLElement>(".titlebar")!;
  bar.insertBefore(more, bar.querySelector(".winctl"));
  more.addEventListener("click", () => document.body.classList.toggle("tb-open"));
  // Al elegir una acción del menú se cierra solo.
  bar.querySelectorAll<HTMLElement>(":scope > .btn").forEach((b) => b.addEventListener("click", () => document.body.classList.remove("tb-open")));
  // Botón «Atrás»: MainActivity.kt llama a window.__dcBack(); si devuelve false, Android cierra la app.
  const click = (el: Element | null): boolean => {
    if (!el) return false;
    (el as HTMLElement).click();
    return true;
  };
  (window as unknown as { __dcBack: () => boolean }).__dcBack = createBackHandler(
    [
      () => click(document.querySelector(".sv .sv-close")), // cortes a pantalla completa
      () => click(document.querySelector(".modal")), // diálogos (informe, atajos, acerca de)
      () => {
        if (!document.body.classList.contains("tb-open")) return false;
        document.body.classList.remove("tb-open");
        return true;
      },
      () => layoutMenu.classList.contains("open") && (layoutMenu.classList.remove("open"), true),
      () => click(document.querySelector(".radial.open") && document.querySelector(".bubble")), // menú de herramientas
      () => !!pick && (cancelPick(), true), // selección de puntos
      () => state.brush.arch !== null && (stopBrush(), true), // pincel
      () => click(document.querySelector(".fwin:not(.hidden) .fwin-close")), // hoja de la herramienta
    ],
    () => status("Tocá Atrás otra vez para salir."),
  );
  // Pulsación larga sobre el visor: sin menú contextual del sistema.
  document.addEventListener("contextmenu", (e) => {
    if ((e.target as HTMLElement).tagName === "CANVAS") e.preventDefault();
  });
}

// ---------- informe en PDF ----------

function collectReport(): ReportData {
  const name = (["upper", "lower"] as Arch[]).map((a) => state.models[a]?.name).find(Boolean) ?? "Caso sin nombre";
  const archName = (a: Arch): string => (a === "upper" ? "Superior" : "Inferior");
  const data: ReportData = {
    title: name.replace(/\.[^.]+$/, ""),
    date: new Date().toLocaleDateString("es-AR", { day: "2-digit", month: "2-digit", year: "numeric" }),
    models: (["upper", "lower"] as Arch[]).filter((a) => state.models[a]).map((a) => ({ arch: archName(a), name: state.models[a]!.name, triangles: state.models[a]!.triangles })),
  };
  const widths = (["upper", "lower"] as Arch[])
    .map((a) => ({ arch: archName(a), rows: orderOf(a).filter((t) => state.widths[t] !== undefined).map((t) => ({ fdi: t, width: state.widths[t]! })) }))
    .filter((w) => w.rows.length);
  if (widths.length) data.widths = widths;
  const b = computeBolton(state.widths);
  if (b.anterior || b.overall) data.bolton = b;
  if (state.occlusion) data.occlusion = state.occlusion;
  if (state.spee !== null) data.spee = state.spee;
  const arcs = (["upper", "lower"] as Arch[]).filter((a) => state.arcLength[a] !== undefined).map((a) => ({ arch: archName(a), mm: state.arcLength[a]! }));
  if (arcs.length) data.arcLength = arcs;
  if (state.mixedDentition) data.mixedDentition = true;
  const sv = setup?.exportState();
  if (sv) {
    const out: NonNullable<ReportData["setup"]> = [];
    for (const a of ["upper", "lower"] as Arch[]) {
      const st = sv.arches[a];
      if (!st) continue;
      const moves = Object.entries(st.moves)
        .filter(([, m]) => Object.values(m).some((v) => Math.abs(v) > 1e-6))
        .map(([f, m]) => ({ fdi: Number(f), mesial: m.mesial, buccal: m.buccal, extrusion: m.extrusion, rotation: m.rotation, angulation: m.angulation, torque: m.torque }))
        .sort((x, y) => x.fdi - y.fdi);
      if (moves.length || st.features.length) out.push({ arch: archName(a), stages: st.stageOverride ?? stageCountFor(st.moves, sv.limits), features: st.features.length, moves });
    }
    if (out.length) data.setup = out;
  }
  const br = idb.reportData();
  if (br.length) data.brackets = br;
  const sc = cbct.reportData();
  const gr = cbct.guideReport();
  if (gr.length) data.screwGuides = gr;
  if (sc.length) data.screws = sc.map((s) => ({ ...s, analysis: s.analysis ? { ...s.analysis, rootNear: s.rootNear } : undefined }));
  const tl = timeline.reportData();
  if (tl) data.timeline = tl;
  const fus = followup.reportAll();
  const cr = cbct.corticotomyReport();
  if (cr.length) data.corticotomy = cr;
  const spr = cbct.specialReport();
  if (spr.length) data.special = spr;
  const pr = setup?.ponticReport() ?? [];
  if (pr.length) data.pontics = pr;
  const alr = setup?.alignerReport() ?? [];
  if (alr.length) data.aligners = alr;
  const ans = andrews.reportAll();
  if (ans.length) data.andrews = ans;
  if (fus.length) data.followups = fus.map((fu) => ({ arch: fu.arch, scan: fu.scan, info: fu.info, scale: fu.scale, signed: fu.signed, stats: fu.stats, head: ["FDI", "Mes. (mm)", "Vest. (mm)", "Ext. (mm)", "3D (mm)", "Rot. (°)", "Ang. (°)", "Torque (°)", "Calidad"], rows: fu.rows, image: fu.image }));
  return data;
}

const REPORT_VIEWS: [ViewName | "actual", string][] = [
  ["actual", "Vista actual"], ["frontal", "Frontal"], ["derecha", "Derecha"], ["izquierda", "Izquierda"], ["oclusalSup", "Oclusal superior"], ["oclusalInf", "Oclusal inferior"],
];
const PRO_KEY = "dorycast.profesional";
const LOGO_KEY = "dorycast.logo";

/** Convierte una imagen (PNG/JPG/etc., dataURL) a JPEG con fondo blanco, de hasta 400 px de ancho. */
function logoToJpeg(src: string): Promise<{ dataUrl: string; w: number; h: number }> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, 400 / img.width, 200 / img.height);
      const c = document.createElement("canvas");
      c.width = Math.max(1, Math.round(img.width * k));
      c.height = Math.max(1, Math.round(img.height * k));
      const g = c.getContext("2d")!;
      g.fillStyle = "#fff";
      g.fillRect(0, 0, c.width, c.height);
      g.drawImage(img, 0, 0, c.width, c.height);
      resolve({ dataUrl: c.toDataURL("image/jpeg", 0.9), w: c.width, h: c.height });
    };
    img.onerror = () => reject(new Error("no se pudo leer la imagen"));
    img.src = src;
  });
}
const dataUrlToBytes = (u: string): Uint8Array => Uint8Array.from(atob(u.split(",")[1]), (ch) => ch.charCodeAt(0));

/** Pide los datos del informe (paciente, profesional, observaciones y vistas). El paciente no se guarda en ningún lado. */
function askReportOptions(): Promise<{ patient: NonNullable<ReportData["patient"]>; views: (ViewName | "actual")[]; logo: ReportData["logo"] } | null> {
  return new Promise((resolve) => {
    let pro = "";
    let logo: { dataUrl: string; w: number; h: number } | null = null;
    try {
      pro = localStorage.getItem(PRO_KEY) ?? "";
      const l = localStorage.getItem(LOGO_KEY);
      if (l) logo = JSON.parse(l);
    } catch { /* sin almacenamiento */ }
    const modal = document.createElement("div");
    modal.className = "modal";
    modal.innerHTML = `<div class="box" style="text-align:left;max-width:420px"><h3 style="margin-top:0">Informe del caso</h3>
      <label class="sub">Paciente (opcional)</label><input type="text" id="rp-name" style="width:100%"/>
      <label class="sub">Documento / historia clínica (opcional)</label><input type="text" id="rp-id" style="width:100%"/>
      <label class="sub">Profesional / consultorio (se recuerda)</label><input type="text" id="rp-pro" style="width:100%" value="${esc(pro)}"/>
      <label class="sub">Observaciones</label><textarea id="rp-notes" rows="3" style="width:100%"></textarea>
      <div class="sub" style="margin-top:6px">Logo del consultorio (opcional, se recuerda)</div>
      <div class="row"><input type="file" id="rp-logo" accept="image/*" style="max-width:230px"/> <img id="rp-logo-img" alt="" style="max-height:28px;display:none"/> <button class="btn small" id="rp-logo-del" style="display:none">Quitar</button></div>
      <div class="sub" style="margin-top:6px">Vistas del visor 3D a incluir</div>
      <div id="rp-views">${REPORT_VIEWS.map(([v, l], i) => `<label class="chk" style="display:inline-block;margin-right:10px"><input type="checkbox" value="${v}" ${i === 0 ? "checked" : ""}/> ${l}</label>`).join("")}</div>
      <p class="sub">Los datos del paciente van solo en el PDF: DoryCast no los guarda.</p>
      <div style="text-align:right;margin-top:8px"><button class="btn" id="rp-cancel">Cancelar</button> <button class="btn primary" id="rp-ok">Generar PDF</button></div></div>`;
    const done = (r: Awaited<ReturnType<typeof askReportOptions>>): void => { modal.remove(); resolve(r); };
    const showLogo = (): void => {
      const im = modal.querySelector<HTMLImageElement>("#rp-logo-img")!;
      im.style.display = logo ? "" : "none";
      if (logo) im.src = logo.dataUrl;
      modal.querySelector<HTMLElement>("#rp-logo-del")!.style.display = logo ? "" : "none";
    };
    showLogo();
    modal.querySelector("#rp-logo")!.addEventListener("change", async (e) => {
      const f = (e.target as HTMLInputElement).files?.[0];
      if (!f) return;
      try {
        const url = await new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = () => rej(new Error("no se pudo leer el archivo")); r.readAsDataURL(f); });
        logo = await logoToJpeg(url);
        try { localStorage.setItem(LOGO_KEY, JSON.stringify(logo)); } catch { /* sin almacenamiento */ }
      } catch (err) { status(`Logo: ${(err as Error).message}`); }
      showLogo();
    });
    modal.querySelector("#rp-logo-del")!.addEventListener("click", () => {
      logo = null;
      try { localStorage.removeItem(LOGO_KEY); } catch { /* sin almacenamiento */ }
      showLogo();
    });
    modal.addEventListener("click", (e) => { if (e.target === modal || (e.target as HTMLElement).id === "rp-cancel") done(null); });
    modal.querySelector("#rp-ok")!.addEventListener("click", () => {
      const v = (id: string): string => (modal.querySelector<HTMLInputElement>(id)!.value ?? "").trim();
      const views = [...modal.querySelectorAll<HTMLInputElement>("#rp-views input:checked")].map((c) => c.value as ViewName | "actual");
      try { localStorage.setItem(PRO_KEY, v("#rp-pro")); } catch { /* sin almacenamiento */ }
      done({ patient: { name: v("#rp-name"), id: v("#rp-id"), professional: v("#rp-pro"), notes: v("#rp-notes") }, views: views.length ? views : ["actual"], logo: logo ? { jpeg: dataUrlToBytes(logo.dataUrl), w: logo.w, h: logo.h } : undefined });
    });
    document.body.appendChild(modal);
    modal.querySelector<HTMLInputElement>("#rp-name")!.focus();
  });
}

async function saveReport(): Promise<void> {
  if (!(["upper", "lower"] as Arch[]).some((a) => state.models[a])) {
    status("No hay nada para informar: abrí un modelo primero.");
    return;
  }
  if (document.querySelector("#rp-ok")) return;
  const opt = await askReportOptions();
  if (!opt) return;
  try {
    status("Armando el informe…");
    const data = collectReport();
    data.patient = opt.patient;
    data.logo = opt.logo;
    data.screenshots = viewer.captureViews(opt.views);
    const bytes = buildCaseReport(data);
    const base = (opt.patient.name || data.title).replace(/[^\p{L}\p{N} ._-]/gu, "").trim() || "caso";
    const res = await saveFile(`Informe ${base}.pdf`, bytes, "Documento PDF", ".pdf", "application/pdf");
    status(res === "cancelled" ? "Informe cancelado." : "Informe guardado.");
  } catch (e) {
    status(`No se pudo armar el informe: ${(e as Error).message}`);
  }
}

// ---------- ayuda de atajos ----------

function showShortcuts(): void {
  if (document.querySelector("#shortcuts-modal")) return;
  const modal = document.createElement("div");
  modal.className = "modal";
  modal.id = "shortcuts-modal";
  modal.innerHTML = `<div class="box"><h3 style="margin-top:0">Atajos de teclado</h3>
    <table class="shortcuts">${SHORTCUT_HELP.map(([k, d]) => `<tr><td><kbd>${esc(k)}</kbd></td><td>${esc(d)}</td></tr>`).join("")}</table>
    <button class="btn primary" id="close-shortcuts" style="margin-top:10px">Cerrar</button></div>`;
  modal.addEventListener("click", (e) => {
    if (e.target === modal || (e.target as HTMLElement).id === "close-shortcuts") modal.remove();
  });
  document.body.appendChild(modal);
}

// ---------- nombre del caso ----------

let caseName = "";
let caseNameAsked = false;

/** Nombre sugerido a partir del nombre de un archivo (sin extensión ni prefijos de hash). */
function suggestCaseName(fileName: string): string {
  return fileName.replace(/\.[^.]+$/, "").replace(/^[0-9a-f]{8}-/i, "").replace(/[_]+/g, " ").trim();
}

/** Nombre apto para archivo: sin caracteres que los sistemas no admiten. */
function safeFileBase(name: string): string {
  return name.replace(/[^\p{L}\p{N} ._-]/gu, "").trim();
}

/** Pregunta (una sola vez por sesión) cómo se llama el caso; se puede omitir y cambiar después en «Modelos». */
function askCaseName(suggest: string): void {
  if (caseName || caseNameAsked || document.querySelector("#cn-ok")) return;
  caseNameAsked = true;
  const modal = document.createElement("div");
  modal.className = "modal";
  modal.innerHTML = `<div class="box" style="text-align:left;max-width:380px"><h3 style="margin-top:0">Nombre del caso</h3>
    <p class="sub">Con este nombre se guarda el archivo .dory. Podés cambiarlo cuando quieras en «Modelos».</p>
    <input type="text" id="cn-name" style="width:100%" maxlength="80" value="${esc(suggest)}"/>
    <div style="text-align:right;margin-top:8px"><button class="btn" id="cn-skip">Ahora no</button> <button class="btn primary" id="cn-ok">Guardar nombre</button></div></div>`;
  const close = (ok: boolean): void => {
    if (ok) caseName = safeFileBase(modal.querySelector<HTMLInputElement>("#cn-name")!.value);
    modal.remove();
    if (state.tool === "modelos") renderPanel();
  };
  modal.addEventListener("click", (e) => { if (e.target === modal || (e.target as HTMLElement).id === "cn-skip") close(false); });
  modal.querySelector("#cn-ok")!.addEventListener("click", () => close(true));
  modal.querySelector("#cn-name")!.addEventListener("keydown", (e) => { if ((e as KeyboardEvent).key === "Enter") close(true); });
  document.body.appendChild(modal);
  const inp = modal.querySelector<HTMLInputElement>("#cn-name")!;
  inp.focus();
  inp.select();
}

// ---------- oclusión con escaneos bucales ----------

type BiteSide = "right" | "left";
interface BiteScan { name: string; bvh: MeshBVH }
const bites: Partial<Record<BiteSide, BiteScan>> = {};
/** Ajuste de oclusión (pose del inferior); se guarda en el .dory sin los escaneos bucales (pesan mucho). */
let occlusion: { pose: Matrix4; info: string } | null = null;

function clearOcclusion(): void {
  occlusion = null;
  viewer.setArchPose("lower", null);
}

function pickBite(side: BiteSide): void {
  const inp = document.createElement("input");
  inp.type = "file";
  if (!chrome.isAndroid()) inp.accept = ".stl,.ply";
  inp.addEventListener("change", async () => {
    const f = inp.files?.[0];
    if (!f) return;
    try {
      status(`Leyendo el bucal ${side === "right" ? "derecho" : "izquierdo"}…`);
      const model = parseModel(await readFileBytes(f), f.name);
      bites[side] = { name: f.name, bvh: new MeshBVH(model.geometry) };
      status(`Bucal ${side === "right" ? "derecho" : "izquierdo"}: ${f.name}. Cuando tengas los que quieras usar, tocá «Calcular oclusión».`);
    } catch (err) {
      status(`No se pudo abrir el bucal: ${(err as Error).message}`);
    }
    renderPanel();
  });
  inp.click();
}

function computeOcclusion(): void {
  const gu = viewer.getGeometry("upper"), gl = viewer.getGeometry("lower");
  const list = (["right", "left"] as BiteSide[]).map((k) => bites[k]).filter((b): b is BiteScan => !!b);
  if (!gu || !gl || list.length === 0) {
    status("Hacen falta las dos arcadas y al menos un escaneo bucal.");
    return;
  }
  try {
    status("Calculando la oclusión con los bucales…");
    // Se arranca desde la posición original del inferior, sin el ajuste anterior ni el movimiento del articulador.
    const r = biteOcclusion(
      samplePoints(gu.getAttribute("position").array as ArrayLike<number>, null, 15000),
      samplePoints(gl.getAttribute("position").array as ArrayLike<number>, null, 15000),
      list,
    );
    const rms = Math.max(...r.fits.flatMap((f) => [f.rmsUpper, f.rmsLower]));
    occlusion = { pose: r.pose, info: `${r.fits.length} bucal${r.fits.length > 1 ? "es" : ""} · error ${rms.toFixed(2).replace(".", ",")} mm` };
    viewer.setArchPose("lower", r.pose);
    articulator.reset();
    status(`Oclusión ajustada (${occlusion.info}).${r.warnings.length ? " " + r.warnings.join(" ") : ""}`);
  } catch (err) {
    status(`No se pudo calcular la oclusión: ${(err as Error).message}`);
  }
  renderPanel();
}

/** Oclusión sin bucales: ajusta cada arcada a la superficie de los dientes del CBCT (tomado con la boca cerrada). Experimental. */
function computeOcclusionFromCbct(): void {
  const gu = viewer.getGeometry("upper"), gl = viewer.getGeometry("lower");
  const surf = cbct.surfaceForFit();
  if (!gu || !gl || !surf) {
    status("Hacen falta las dos arcadas, el CBCT registrado con los modelos y su superficie 3D generada.");
    return;
  }
  try {
    status("Calculando la oclusión con el CBCT…");
    const r = occlusionFromSurface(
      samplePoints(gu.getAttribute("position").array as ArrayLike<number>, null, 15000),
      samplePoints(gl.getAttribute("position").array as ArrayLike<number>, null, 15000),
      surf.bvh,
      surf.modelToCbct,
      occlusion?.pose ?? new Matrix4(),
    );
    const rms = Math.max(r.fit.rmsUpper, r.fit.rmsLower);
    occlusion = { pose: r.pose, info: `desde el CBCT (aproximada) · error ${rms.toFixed(2).replace(".", ",")} mm` };
    viewer.setArchPose("lower", r.pose);
    articulator.reset();
    status(`Oclusión ajustada ${occlusion.info}. ${r.warnings.join(" ")}`);
  } catch (err) {
    status(`No se pudo calcular la oclusión con el CBCT: ${(err as Error).message}`);
  }
  renderPanel();
}

// ---------- carga de modelos ----------

async function openFile(file: File, forced?: Arch): Promise<void> {
  try {
    status(`Abriendo ${file.name}…`);
    const buf = await readFileBytes(file);
    if (file.name.toLowerCase().endsWith(CASE_EXTENSION)) {
      await openCase(new Uint8Array(buf));
      return;
    }
    loadModelBuffer(buf, file.name, forced ?? guessArch(file.name, viewer.has("upper"), viewer.has("lower")));
    askCaseName(suggestCaseName(file.name));
  } catch (err) {
    status(`No se pudo abrir: ${(err as Error).message}`);
  }
}

/** Carga un modelo ya leído en la arcada indicada (lanza si el formato no sirve). */
function loadModelBuffer(buf: ArrayBuffer, name: string, arch: Arch): void {
  {
    const model = parseModel(buf, name);
    if (state.brush.arch === arch) stopBrush();
    // Primero se descarta el segmentado viejo: si algo repinta durante la carga, no debe usar colores de otro modelo.
    delete state.seg[arch];
    viewer.setModel(arch, model.geometry, model.hasColors);
    occlusion = null;
    delete bites.right;
    delete bites.left;
    articulator.reset();
    idb.reset();
    cbct.reset();
    followup.reset();
    timeline.reset();
    photoFit.cancel();
    photo.remove();
    delete state.seg[arch];
    setup?.invalidate(arch);
    andrews?.invalidate(arch);
    viewer.clearToothLabels(arch);
    state.models[arch] = { name, triangles: Math.round(model.triangles), raw: buf };
    refreshEmpty();
    // Si la arcada recién cargada estaba oculta por el selector, se muestran las dos.
    if (state.show !== "both" && state.show !== arch) state.show = "both";
    applyVisibility();
    status(`${arch === "upper" ? "Superior" : "Inferior"}: ${name} · ${Math.round(model.triangles).toLocaleString("es-AR")} triángulos`);
    if (state.tool === "modelos") renderPanel();
  }
}

let pendingArch: Arch | undefined;
const fileInput = $<HTMLInputElement>("#file");
// Android no conoce las extensiones .stl/.ply y con "accept" dejaría los archivos sin poder elegir:
// allí se muestra el selector sin filtro y openFile() valida la extensión.
if (chrome.isAndroid()) {
  // Android no conoce .stl/.ply/.dory (con "accept" los archivos quedarían sin poder elegirse) y su WebView
  // no tiene selector de carpetas: antes de abrir cualquier selector se quitan "accept" y "webkitdirectory"
  // (la carpeta del CBCT se elige entonces marcando varios archivos). Cada lector valida el archivo.
  document.addEventListener(
    "click",
    (e) => {
      const t = e.target;
      if (t instanceof HTMLInputElement && t.type === "file") {
        t.removeAttribute("accept");
        t.removeAttribute("webkitdirectory");
      }
    },
    true,
  );
}
fileInput.addEventListener("change", () => {
  const f = fileInput.files?.[0];
  if (f) void openFile(f, pendingArch);
  fileInput.value = "";
});
const askFile = (arch?: Arch): void => {
  pendingArch = arch;
  fileInput.click();
};
$("#open-upper").addEventListener("click", () => askFile("upper"));
$("#open-lower").addEventListener("click", () => askFile("lower"));

const stage = $("#stage");
stage.addEventListener("dragover", (e) => {
  e.preventDefault();
  stage.classList.add("dropzone-on");
});
stage.addEventListener("dragleave", () => stage.classList.remove("dropzone-on"));
stage.addEventListener("drop", (e) => {
  e.preventDefault();
  stage.classList.remove("dropzone-on");
  for (const f of Array.from(e.dataTransfer?.files ?? [])) void openFile(f);
});

// ---------- guardar y abrir el caso (.dory) ----------

interface CaseData {
  orientation: { upAxis: "Z" | "Y"; flip: boolean };
  models: Partial<Record<Arch, { name: string; triangles: number }>>;
  seg: Partial<Record<Arch, { spacing: number; up: Vec3; vertices: number }>>;
  segTeeth: Record<Arch, number[]>;
  widths: Widths;
  setup: ReturnType<SetupController["exportState"]>;
  idb?: ReturnType<IdbController["exportState"]>;
  cbct?: ReturnType<CbctController["exportState"]>;
  followup?: ReturnType<FollowupController["exportState"]>;
  andrews?: ReturnType<AndrewsController["exportState"]>;
  flow?: ReturnType<FlowController["exportState"]>;
  timeline?: ReturnType<TimelineController["exportState"]>;
  photo?: ReturnType<PhotoOverlay["exportState"]>;
  idbCustom?: ReturnType<IdbController["exportCustom"]>;
  /** Nombre del caso puesto por el usuario (define el nombre del archivo .dory). */
  caseName?: string;
  /** Ajuste de oclusión calculado con los escaneos bucales. */
  occlusion?: { pose: number[]; info: string };
  /** Cefalometría lateral: puntos, escala y edad (la radiografía va como binario). */
  ceph?: CephSaved;
}

async function saveCase(): Promise<boolean> {
  const arches = (["upper", "lower"] as Arch[]).filter((a) => state.models[a]?.raw);
  if (arches.length === 0) {
    status("No hay nada para guardar: abrí un modelo primero.");
    return false;
  }
  try {
    status("Guardando el caso…");
    const data: CaseData = {
      orientation: viewer.getOrientation(),
      models: {},
      seg: {},
      segTeeth: state.segTeeth,
      widths: state.widths,
      setup: setup!.exportState(),
      idb: idb.exportState(),
      cbct: cbct.exportState(),
      followup: followup.exportState(),
      andrews: andrews.exportState(),
      flow: flow.exportState(),
      timeline: timeline.exportState(),
      photo: photo.exportState(),
      idbCustom: idb.exportCustom(),
      caseName,
      occlusion: occlusion ? { pose: occlusion.pose.toArray(), info: occlusion.info } : undefined,
    };
    const blobs: Record<string, Uint8Array> = {};
    for (const a of arches) {
      const m = state.models[a]!;
      data.models[a] = { name: m.name, triangles: m.triangles };
      blobs[`modelo.${a}`] = new Uint8Array(m.raw!);
      const seg = state.seg[a];
      if (seg) {
        data.seg[a] = { spacing: seg.spacing, up: seg.up, vertices: seg.labels.length };
        blobs[`etiquetas.${a}`] = new Uint8Array(seg.labels.buffer, seg.labels.byteOffset, seg.labels.byteLength);
      }
    }
    if (data.followup) Object.assign(blobs, followup.exportBlobs());
    const cephOut = ceph.exportState();
    if (cephOut) { data.ceph = cephOut.data; Object.assign(blobs, cephOut.blobs); }
    const bytes = await encodeCase({ app: APP_NAME, appVersion: APP_VERSION, data, blobs });
    const base = safeFileBase(caseName) || (state.models.upper?.name ?? state.models.lower?.name ?? "caso").replace(/\.[^.]+$/, "");
    const name = `${base}${CASE_EXTENSION}`;
    const res = await saveFile(name, bytes, "Caso de DoryCast", CASE_EXTENSION);
    status(res === "cancelled" ? "Guardado cancelado." : `Caso guardado como ${name} (${(bytes.length / 1048576).toFixed(1)} MB).`);
    return res !== "cancelled";
  } catch (err) {
    status(`No se pudo guardar el caso: ${(err as Error).message}`);
    return false;
  }
}

// ---------- nuevo caso (empezar de cero) ----------

function newCase(): void {
  cancelPick();
  if (state.brush.arch) stopBrush();
  photoFit.cancel();
  for (const a of ["upper", "lower"] as Arch[]) {
    clearSegmentation(a);
    if (viewer.has(a)) viewer.removeModel(a);
    delete state.models[a];
  }
  clearOcclusion();
  delete bites.right;
  delete bites.left;
  articulator.reset();
  idb.reset();
  cbct.reset();
  cbct.clearVolume();
  followup.reset();
  timeline.reset();
  photo.remove();
  setup?.importState(undefined);
  idb.importCustom(undefined);
  idb.importState(undefined);
  cbct.importState(undefined);
  followup.importState(undefined, () => undefined);
  ceph.reset();
  retention.reset();
  timeline.importState(undefined);
  photo.importState(undefined);
  andrews.importState(undefined);
  flow.importState(undefined);
  state.segTeeth = { upper: [...UPPER_TEETH], lower: [...LOWER_TEETH] };
  state.widths = {};
  state.arcLength = {};
  state.mixedDentition = false;
  state.distances = [];
  state.arch = null;
  state.spee = null;
  state.show = "both";
  viewer.setOrientation({ upAxis: "Z", flip: false });
  caseName = "";
  caseNameAsked = false;
  refreshEmpty();
  applyVisibility();
  renderPanel();
  status("Caso nuevo: empezá abriendo un modelo.");
}

function confirmNewCase(): void {
  if (document.querySelector("#nc-ok")) return;
  const hay = (["upper", "lower"] as Arch[]).some((a) => state.models[a]);
  if (!hay) { newCase(); return; }
  const modal = document.createElement("div");
  modal.className = "modal";
  modal.innerHTML = `<div class="box" style="text-align:left;max-width:380px"><h3 style="margin-top:0">¿Empezar un caso nuevo?</h3>
    <p class="sub">Se descartan los modelos, la segmentación y todo lo hecho en el caso actual. Si no lo guardaste, se pierde.</p>
    <div style="text-align:right;margin-top:8px"><button class="btn" id="nc-cancel">Cancelar</button> <button class="btn" id="nc-save">Guardar y empezar</button> <button class="btn primary" id="nc-ok">Descartar y empezar</button></div></div>`;
  modal.addEventListener("click", (e) => { if (e.target === modal || (e.target as HTMLElement).id === "nc-cancel") modal.remove(); });
  modal.querySelector("#nc-ok")!.addEventListener("click", () => { modal.remove(); newCase(); });
  modal.querySelector("#nc-save")!.addEventListener("click", async () => { modal.remove(); if (await saveCase()) newCase(); });
  document.body.appendChild(modal);
}

async function openCase(bytes: Uint8Array): Promise<void> {
  const { header, blobs } = await decodeCase(bytes);
  const data = header.data as CaseData;
  status("Abriendo el caso…");
  caseName = typeof data.caseName === "string" ? data.caseName : "";
  caseNameAsked = true;
  cancelPick();
  if (state.brush.arch) stopBrush();
  const notes: string[] = [];
  for (const a of ["upper", "lower"] as Arch[]) {
    const info = data.models?.[a];
    const raw = blobs[`modelo.${a}`];
    if (!info || !raw) {
      if (viewer.has(a)) {
        viewer.removeModel(a);
        viewer.clearToothLabels(a);
        delete state.seg[a];
        delete state.models[a];
        setup?.invalidate(a);
        andrews?.invalidate(a);
      }
      continue;
    }
    loadModelBuffer(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer, info.name, a);
  }
  viewer.setOrientation(data.orientation ?? { upAxis: "Z", flip: false });
  if (data.segTeeth) state.segTeeth = { upper: data.segTeeth.upper ?? state.segTeeth.upper, lower: data.segTeeth.lower ?? state.segTeeth.lower };
  for (const a of ["upper", "lower"] as Arch[]) {
    const sg = data.seg?.[a];
    const lab = blobs[`etiquetas.${a}`];
    if (!sg || !lab) continue;
    const labels = new Int16Array(lab.buffer, lab.byteOffset, lab.byteLength / 2);
    const arrays = geometryArrays(a);
    if (!arrays || arrays.positions.length / 3 !== sg.vertices || labels.length !== sg.vertices) {
      notes.push(`la segmentación de la arcada ${a === "upper" ? "superior" : "inferior"} no coincide con el modelo y se descartó`);
      continue;
    }
    installSegmentation(a, labels, sg.spacing, sg.up);
  }
  const segmented = (["upper", "lower"] as Arch[]).find((a) => state.seg[a]);
  if (segmented) state.segArch = segmented;
  if (data.widths) state.widths = { ...state.widths, ...data.widths };
  setup?.importState(data.setup);
  idb.importCustom(data.idbCustom);
  idb.importState(data.idb);
  cbct.importState(data.cbct);
  followup.importState(data.followup, (k) => blobs[k]);
  await ceph.importState(data.ceph, blobs["cefalometria.imagen"]);
  timeline.importState(data.timeline);
  photo.importState(data.photo);
  andrews.importState(data.andrews);
  flow.importState(data.flow);
  if (data.occlusion?.pose?.length === 16) {
    occlusion = { pose: new Matrix4().fromArray(data.occlusion.pose), info: data.occlusion.info ?? "" };
    viewer.setArchPose("lower", occlusion.pose);
  }
  applyVisibility();
  viewer.setView("frontal");
  renderPanel();
  status(notes.length ? `Caso abierto, pero ${notes.join("; ")}.` : "Caso abierto.");
}

$("#save-case").addEventListener("click", () => void saveCase());
$("#new-case").addEventListener("click", confirmNewCase);
$("#report").addEventListener("click", () => void saveReport());
$("#open-case").addEventListener("click", () => {
  caseInput.click();
});
/** Abre de una vez lo que haya en la carpeta de un caso: modelos, bucales, CBCT o un caso guardado. */
async function openCaseFolder(files: File[]): Promise<void> {
  const rel = (f: File): string => f.webkitRelativePath || f.name;
  const plan = planCaseFolder(files.map((f) => ({ name: rel(f), size: f.size, lastModified: f.lastModified })));
  const folderName = rel(files[0]).split("/")[0] || "caso";
  status(`Carpeta «${folderName}»: ${describePlan(plan)}.`);
  try {
    if (plan.caseFile !== undefined) {
      await openFile(files[plan.caseFile]);
    } else {
      const order: Arch[] = [];
      for (const m of plan.models.filter((x) => x.role === "upper" || x.role === "lower" || x.role === "model")) {
        const arch: Arch = m.role === "model" ? (order.includes("upper") ? "lower" : "upper") : (m.role as Arch);
        order.push(arch);
        loadModelBuffer(await readFileBytes(files[m.index]), files[m.index].name, arch);
      }
      // Bucales: los que dicen derecho/izquierdo van a su lado; los demás se reparten (primero derecho, después izquierdo).
      const free: BiteSide[] = ["right", "left"];
      const biteList = plan.models.filter((x) => x.role.startsWith("bite"));
      for (const m of biteList) {
        const wanted: BiteSide | null = m.role === "bite-right" ? "right" : m.role === "bite-left" ? "left" : null;
        const side = wanted && free.includes(wanted) ? wanted : free[0];
        if (!side) break;
        free.splice(free.indexOf(side), 1);
        const f = files[m.index];
        bites[side] = { name: f.name, bvh: new MeshBVH(parseModel(await readFileBytes(f), f.name).geometry) };
      }
      if (viewer.has("upper") && viewer.has("lower") && biteList.length) computeOcclusion();
    }
    if (plan.dicom.length) {
      selectTool("cbct");
      await cbct.openDicomFiles(plan.dicom.map((i) => files[i]));
    }
    if (plan.caseFile === undefined) askCaseName(folderName);
    renderPanel();
  } catch (err) {
    status(`No se pudo abrir la carpeta: ${(err as Error).message}`);
  }
}
$("#open-folder").addEventListener("click", () => $<HTMLInputElement>("#case-folder").click());
$<HTMLInputElement>("#case-folder").addEventListener("change", (e) => {
  const inp = e.target as HTMLInputElement;
  const f = [...(inp.files ?? [])];
  if (f.length) void openCaseFolder(f);
  inp.value = "";
});

const caseInput = $<HTMLInputElement>("#case-file");
caseInput.addEventListener("change", () => {
  const f = caseInput.files?.[0];
  if (f) void openFile(f);
  caseInput.value = "";
});

// ---------- vistas ----------

mountViewCube($("#stage"), viewer);

// ---------- paneles ----------

setup = new SetupController({
  host: hosts.setup,
  viewer,
  ponticInput: (arch) => {
    const i = andrewsInput(arch);
    if (!i) return null;
    const other = viewer.getGeometry(arch === "upper" ? "lower" : "upper");
    const opposing = other ? (other.getAttribute("position").array as ArrayLike<number>) : null;
    return { arch: i.arch, order: orderOf(arch), widths: i.widths, opposing };
  },
  input: (arch): SessionInput | null => {
    const seg = state.seg[arch];
    const geo = viewer.getGeometry(arch);
    if (!seg || !geo || seg.metrics.length === 0) return null;
    return {
      arch,
      positions: seg.positions,
      index: geo.index ? Uint32Array.from(geo.index.array as ArrayLike<number>) : null,
      labels: seg.labels,
      normals: seg.normals,
      metrics: seg.metrics,
      order: orderOf(arch),
      occlusal: seg.up,
    };
  },
  status,
  rerender: renderPanel,
  refreshVisibility: applyVisibility,
  goSegmentar: () => selectTool("segmentar"),
  save: saveFile,
});

function andrewsInput(arch: Arch): AndrewsInput | null {
  const seg = state.seg[arch];
  const geo = viewer.getGeometry(arch);
  if (!seg || !geo || seg.metrics.length === 0) return null;
  const present = orderOf(arch).filter((f) => seg.metrics.some((m) => m.fdi === f));
  const frames = computeFrames(present.map((f) => ({ fdi: f, centroid: seg.metrics.find((m) => m.fdi === f)!.centroid })), seg.up);
  const widths: Record<number, number> = {};
  for (const m of seg.metrics) widths[m.fdi] = m.width;
  return { arch: { positions: seg.positions, index: geo.index ? (geo.index.array as ArrayLike<number>) : null, labels: seg.labels, frames, occlusal: seg.up }, widths };
}

const retention = new UndercutController({
  host: tabHosts.retencion, viewer, status, esc,
  has: (a) => viewer.has(a),
  labels: (a) => state.seg[a]?.labels ?? null,
  restoreColors: (a) => viewer.setVertexColors(a, state.seg[a]?.colors ?? null),
  teeth: (a) => { const sg = state.seg[a]; return sg ? { positions: sg.positions, labels: sg.labels, metrics: sg.metrics } : null; },
  save: saveFile,
});
const ceph = new CephController(tabHosts.cefa, { status, esc, changed: () => undefined, save: saveFile, caseName: () => caseName });

const andrews = new AndrewsController({
  host: hosts.andrews,
  viewer,
  status,
  rerender: renderPanel,
  input: andrewsInput,
  plan: (arch) => (setup?.sessions[arch]?.hasMoves ? setup.sessions[arch]!.moves : null),
  applyToSetup: (arch, ext) => setup!.applyExtrusions(arch, ext),
  goSegmentar: () => selectTool("segmentar"),
  save: saveFile,
});

const flow = new FlowController({
  host: hosts.flujo,
  go: (t, tab) => {
    if (tab) state.measureTab = tab;
    selectTool(t, true);
  },
  rerender: renderPanel,
  context: () => {
    const loaded = (["upper", "lower"] as Arch[]).filter((a) => viewer.has(a));
    return {
      models: loaded.length > 0,
      segmented: loaded.length > 0 && loaded.every((a) => (state.seg[a]?.metrics.length ?? 0) > 0),
      analyzed: andrews.exportState()?.analyzed.length ? true : false,
      setupMoves: !!setup && (["upper", "lower"] as Arch[]).some((a) => setup!.sessions[a]?.hasMoves),
    };
  },
});

let shownTool: Tool | null = null;
const scrollTops: Partial<Record<Tool, number>> = {};

function renderPanel(): void {
  const scroller = panelBody.parentElement;
  if (shownTool && scroller) scrollTops[shownTool] = scroller.scrollTop;
  document.querySelectorAll<HTMLButtonElement>("[data-tool]").forEach((b) => b.classList.toggle("active", b.dataset.tool === state.tool));
  for (const t of TOOLS) hosts[t.id].classList.toggle("active", t.id === state.tool);
  switch (state.tool) {
    case "flujo":
      flow.render();
      break;
    case "andrews":
      andrews.render();
      break;
    case "modelos":
      panelModelos();
      break;
    case "segmentar":
      panelSegmentar();
      break;
    case "medidas":
      panelMedidas();
      break;
    case "setup":
      setup?.render();
      break;
    case "articulador":
      articulator.render();
      break;
    case "cementado":
      idb.render();
      break;
    case "seguimiento":
      timeline.render();
      followup.render();
      break;
    case "cbct":
      cbct.render();
      break;
  }
  if (scroller) scroller.scrollTop = scrollTops[state.tool] ?? 0;
  shownTool = state.tool;
}

function photoFitHtml(): string {
  const f = photoFit;
  const undo = (n: number): string => `<button class="btn small" id="pf-undo" ${n ? "" : "disabled"}>Deshacer último</button>`;
  if (f.phase === "photo") {
    const n = f.photoPts.length;
    return `<h3>Alinear por puntos</h3>
      <p class="sub"><b>Paso 1 de 2 · en la FOTO.</b> ${n < MAX_PAIRS ? `Tocá: ${pointName(n)} (punto ${n + 1}).` : "Llegaste al máximo de puntos."} Marcá entre ${MIN_PAIRS} y ${MAX_PAIRS}; cuanto más separados, mejor. Con 6 o más también se estima el campo de visión.</p>
      <div class="row"><button class="btn small" id="pf-next" ${n < MIN_PAIRS ? "disabled" : ""}>Seguir con el modelo (${n})</button>${undo(n)}<button class="btn small" id="pf-cancel">Cancelar</button></div>`;
  }
  if (f.phase === "model") {
    const n = f.modelPts.length, total = f.photoPts.length;
    return `<h3>Alinear por puntos</h3>
      <p class="sub"><b>Paso 2 de 2 · en el MODELO.</b> ${n < total ? `Tocá el mismo punto: ${pointName(n)} (punto ${n + 1} de ${total}). Podés mover la cámara para verlo mejor.` : "Listo: calculá la posición."}</p>
      <div class="row"><button class="btn small" id="pf-calc" ${n < total ? "disabled" : ""}>Calcular</button>${undo(n)}<button class="btn small" id="pf-cancel">Cancelar</button></div>`;
  }
  const e = f.lastError;
  return `<h3>Alinear por puntos</h3>
    <p class="sub">Marcás ${MIN_PAIRS}–${MAX_PAIRS} puntos reconocibles en la foto (bordes incisales, puntas de caninos, línea media…) y los mismos en el modelo; el programa coloca la cámara para que coincidan y gira la foto si estaba inclinada.</p>
    ${e ? `<p class="sub">Último ajuste: error medio ${e.mean.toFixed(1)} px, máximo ${e.max.toFixed(1)} px · giro de la foto ${(-e.roll).toFixed(1)}° · campo de visión ${e.fov.toFixed(0)}°.${e.mean > 15 ? ` Es alto: el punto ${e.worst + 1} es el que peor coincide (${e.worstErr.toFixed(0)} px); revisalo o repetí el marcado.` : ""}</p>` : ""}
    <div class="row"><button class="btn small" id="pf-start">${e ? "Repetir" : "Marcar puntos"}</button></div>`;
}

/** Secciones plegables de los paneles: recuerdan si estaban abiertas aunque el panel se redibuje. */
const openSecs = new Set<string>();
function foldSec(id: string, title: string, body: string, openByDefault = false): string {
  const open = openSecs.has(id) || (openByDefault && !openSecs.has("!" + id));
  return `<details class="fold" data-fold="${id}" ${open ? "open" : ""}><summary>${title}</summary>${body}</details>`;
}
function bindFolds(root: HTMLElement): void {
  root.querySelectorAll<HTMLDetailsElement>("details[data-fold]").forEach((d) =>
    d.addEventListener("toggle", () => {
      const id = d.dataset.fold!;
      if (d.open) { openSecs.add(id); openSecs.delete("!" + id); } else { openSecs.delete(id); openSecs.add("!" + id); }
    }),
  );
}

function panelModelos(): void {
  const panel = hosts.modelos;
  const archRow = (arch: Arch, label: string): string => {
    const m = state.models[arch];
    return `
      <div class="row">
        <div class="grow"><div class="name"><b>${label}</b></div>
          <div class="sub">${m ? `${esc(m.name)} · ${m.triangles.toLocaleString("es-AR")} tri.` : "Sin cargar"}</div></div>
        <button class="btn small" data-open="${arch}">${m ? "Cambiar" : "Abrir"}</button>
        ${m ? `<button class="btn small danger" data-remove="${arch}">Quitar</button>` : ""}
      </div>`;
  };
  const o = viewer.getOrientation();
  panel.innerHTML = `
    <h2>Modelos</h2>
    <p class="lead">Cargá los escaneos de ambas arcadas (.STL o .PLY). Se procesan solo en esta computadora.</p>
    ${guideHtml("modelos")}
    <div class="row"><label class="sub" for="case-name">Nombre del caso</label>
      <input type="text" id="case-name" class="grow" maxlength="80" placeholder="Se usa para el archivo .dory" value="${esc(caseName)}"/></div>
    ${archRow("upper", "Arcada superior")}
    ${archRow("lower", "Arcada inferior")}
    ${foldSec("bucales", "Mordida con escaneos bucales", `<p class="sub">Opcional: cargá el escaneo bucal (mordida) de cada lado, tal como salió del escáner, y DoryCast acomoda el inferior contra el superior como en la mordida real.</p>
    ${(["right", "left"] as BiteSide[]).map((k) => `<div class="row"><div class="grow"><div class="name"><b>Bucal ${k === "right" ? "derecho" : "izquierdo"}</b></div><div class="sub">${bites[k] ? esc(bites[k]!.name) : "Sin cargar"}</div></div><button class="btn small" data-bite="${k}">${bites[k] ? "Cambiar" : "Abrir"}</button></div>`).join("")}
    <div class="row"><button class="btn small primary" id="bite-calc" ${viewer.has("upper") && viewer.has("lower") && (bites.right || bites.left) ? "" : "disabled"}>Calcular oclusión</button>
      ${occlusion ? `<button class="btn small" id="bite-clear">Volver a la posición original</button>` : ""}</div>
    <p class="sub">¿Sin escaneos bucales? Con el CBCT (tomado con la boca cerrada), registrado con los modelos y con su superficie 3D generada, se puede estimar la mordida. <b>Experimental y aproximada:</b> en el único caso medido (Hilda) difirió 1–2,5 mm y 2–7° de la oclusión con bucales; revisala a ojo.</p>
    <div class="row"><button class="btn small" id="bite-cbct" ${viewer.has("upper") && viewer.has("lower") && cbct.hasSurface() ? "" : "disabled"} title="Necesita el CBCT registrado con los modelos y su superficie 3D">Calcular oclusión desde el CBCT</button></div>
    ${occlusion ? `<p class="sub">Oclusión ajustada: ${esc(occlusion.info)}.</p>` : ""}`, !!(bites.right || bites.left || occlusion))}
    ${foldSec("orient", "Orientación del caso", `<div class="row"><span class="grow sub">Eje vertical del archivo</span>
      <select id="up-axis"><option value="Z" ${o.upAxis === "Z" ? "selected" : ""}>Z</option><option value="Y" ${o.upAxis === "Y" ? "selected" : ""}>Y</option></select></div>
    <div class="row"><label class="grow sub" for="flip">Invertir arriba/abajo</label><input type="checkbox" id="flip" ${o.flip ? "checked" : ""}/></div>
    <p class="note">La superior debe verse arriba en la vista frontal. Las medidas se asumen en milímetros (los archivos STL/PLY no guardan unidades).</p>`)}
    ${foldSec("foto", "Foto del paciente", photo.hasPhoto ? `
      <p class="sub">${esc(photo.fileName)} · se ve encima del visor. Poné la vista frontal y acomodá los modelos con la cámara (órbita y zoom) hasta que coincidan.</p>
      <div class="row"><label class="grow sub" for="ph-vis">Mostrar la foto</label><input type="checkbox" id="ph-vis" ${photo.state.visible ? "checked" : ""}/></div>
      ${([["opacity", "Transparencia", 0.05, 1, 0.05], ["scale", "Tamaño", 0.1, 3, 0.01], ["rot", "Giro (°)", -45, 45, 0.5]] as const).map(([k, l, mn, mx, st]) => `<div class="row"><span class="sub" style="width:92px">${l}</span><input type="range" class="grow" data-ph="${k}" min="${mn}" max="${mx}" step="${st}" value="${photo.state[k]}"/></div>`).join("")}
      <div class="row"><label class="grow sub" for="ph-flip">Espejar</label><input type="checkbox" id="ph-flip" ${photo.state.flip ? "checked" : ""}/></div>
      <div class="row"><label class="grow sub" for="ph-move">Mover la foto con el mouse/dedo (rueda = tamaño)</label><input type="checkbox" id="ph-move" ${photo.moving ? "checked" : ""}/></div>
      <div class="row"><button class="btn small" id="ph-reset">Reiniciar la foto</button><button class="btn small" id="ph-change">Cambiar</button><button class="btn small danger" id="ph-del">Quitar</button></div>
      ${photoFitHtml()}
      <p class="note">La foto se guarda reducida dentro del caso (.dory) y no sale en los informes.</p>`
    : `<p class="sub">Cargá una foto de frente (rostro o sonrisa) para compararla con los modelos.</p>
      <div class="row"><button class="btn small" id="ph-open">Cargar foto</button></div>`, photo.hasPhoto)}`;
  bindFolds(panel);
  bindGuide(panel, "modelos", renderPanel);
  const pickPhoto = (): void => {
    const inp = document.createElement("input");
    inp.type = "file";
    inp.accept = "image/*";
    inp.addEventListener("change", () => {
      const f = inp.files?.[0];
      if (!f) return;
      photo.load(f);
      viewer.setView("frontal");
      renderPanel();
    });
    inp.click();
  };
  panel.querySelector("#pf-start")?.addEventListener("click", () => { viewer.setView("frontal"); photo.setMoving(false); photoFit.start(); });
  panel.querySelector("#pf-next")?.addEventListener("click", () => photoFit.toModel());
  panel.querySelector("#pf-cancel")?.addEventListener("click", () => photoFit.cancel());
  panel.querySelector("#pf-undo")?.addEventListener("click", () => photoFit.undo());
  panel.querySelector("#pf-calc")?.addEventListener("click", () => { if (!photoFit.compute()) status("No se pudo calcular la posición."); });
  panel.querySelector("#ph-open")?.addEventListener("click", pickPhoto);
  panel.querySelector("#ph-change")?.addEventListener("click", pickPhoto);
  panel.querySelector("#ph-del")?.addEventListener("click", () => { photoFit.cancel(); photo.remove(); viewer.camera.fov = 35; viewer.camera.updateProjectionMatrix(); renderPanel(); });
  panel.querySelector("#ph-reset")?.addEventListener("click", () => { photo.reset(); photo.setMoving(false); renderPanel(); });
  panel.querySelector("#ph-vis")?.addEventListener("change", (e) => photo.set({ visible: (e.target as HTMLInputElement).checked }));
  panel.querySelector("#ph-flip")?.addEventListener("change", (e) => photo.set({ flip: (e.target as HTMLInputElement).checked }));
  panel.querySelector("#ph-move")?.addEventListener("change", (e) => photo.setMoving((e.target as HTMLInputElement).checked));
  panel.querySelectorAll<HTMLInputElement>("[data-ph]").forEach((r) => r.addEventListener("input", () => photo.set({ [r.dataset.ph as string]: Number(r.value) })));
  panel.querySelectorAll<HTMLButtonElement>("[data-bite]").forEach((b) => b.addEventListener("click", () => pickBite(b.dataset.bite as BiteSide)));
  panel.querySelector("#bite-calc")?.addEventListener("click", computeOcclusion);
  panel.querySelector("#bite-cbct")?.addEventListener("click", computeOcclusionFromCbct);
  panel.querySelector("#bite-clear")?.addEventListener("click", () => { clearOcclusion(); articulator.reset(); status("El inferior volvió a su posición original."); renderPanel(); });
  panel.querySelector("#case-name")?.addEventListener("change", (e) => { caseName = safeFileBase((e.target as HTMLInputElement).value); caseNameAsked = true; });
  panel.querySelectorAll<HTMLButtonElement>("[data-open]").forEach((b) => b.addEventListener("click", () => askFile(b.dataset.open as Arch)));
  panel.querySelectorAll<HTMLButtonElement>("[data-remove]").forEach((b) =>
    b.addEventListener("click", () => {
      const arch = b.dataset.remove as Arch;
      // Quitar el modelo también quita su segmentado (colores, números, dudas, plan y Andrews).
      clearSegmentation(arch);
      viewer.removeModel(arch);
      delete state.models[arch];
      if (arch === "lower") clearOcclusion();
      if (state.show === arch) state.show = "both";
      applyVisibility();
      refreshEmpty();
      renderPanel();
    }),
  );
  const applyOrientation = (): void =>
    viewer.setOrientation({ upAxis: $<HTMLSelectElement>("#up-axis", panel).value as "Z" | "Y", flip: $<HTMLInputElement>("#flip", panel).checked });
  $("#up-axis", panel).addEventListener("change", () => {
    applyOrientation();
    viewer.setView("frontal");
  });
  $("#flip", panel).addEventListener("change", () => {
    applyOrientation();
    viewer.setView("frontal");
  });
}

// ---------- segmentación de dientes ----------

/** Colores de los dientes segmentados (se alternan para distinguir vecinos) y de la encía. */
const SEG_TOOTH_COLORS = ["#6CA6FF", "#FEC605", "#7ED6A8", "#FF9F7A", "#B79CFF", "#5CD0E0"];
const SEG_GUM_COLOR = "#C9D3E6";
const GUM_POINTS = 4;
/**
 * Dónde va cada punto de encía (el orden no importa para el cálculo, pero así se reparten alrededor de la arcada).
 * Se nombran los dientes de referencia (1x/4x = lado derecho del paciente, 2x/3x = izquierdo) para que no haya dudas de lado.
 */
function gumHints(arch: Arch): string[] {
  const up = arch === "upper";
  const dentro = up ? "el paladar" : "la encía del lado de la lengua";
  return [
    `Encía 1 de 4 · ADELANTE: en ${dentro}, justo detrás de los incisivos (${up ? "11 y 21" : "41 y 31"}), unos 5 mm hacia adentro de la arcada. Que no toque ningún diente.`,
    `Encía 2 de 4 · LADO DERECHO del paciente (dientes ${up ? "1x" : "4x"}): en ${dentro}, al lado de los premolares derechos (${up ? "14 y 15" : "44 y 45"}), a mitad de camino hacia el centro.`,
    `Encía 3 de 4 · LADO IZQUIERDO del paciente (dientes ${up ? "2x" : "3x"}): lo mismo del otro lado, al lado de los premolares izquierdos (${up ? "24 y 25" : "34 y 35"}).`,
    `Encía 4 de 4 · ATRÁS: en la encía que queda detrás del último molar derecho (${up ? "17 o 16" : "47 o 46"}), bien lejos de la corona. Se marcan en zonas que se ven desde arriba; la encía de afuera (cara de la mejilla) queda tapada por las coronas.`,
  ];
}
const segPalette = SEG_TOOTH_COLORS.map((h) => new Color(h));
const segGum = new Color(SEG_GUM_COLOR);

const orderOf = (arch: Arch): readonly number[] => (arch === "upper" ? UPPER_ORDER : LOWER_ORDER);

/** Color de una etiqueta (0 = encía); depende del lugar del diente en la arcada, así que no cambia al retocar. */
function labelColor(arch: Arch, label: number): Color {
  if (label <= 0) return segGum;
  const i = orderOf(arch).indexOf(label);
  return i < 0 ? segGum : segPalette[i % segPalette.length];
}
const labelHex = (arch: Arch, label: number): string => `#${labelColor(arch, label).getHexString()}`;

const negate = (v: Vec3): Vec3 => [-v[0], -v[1], -v[2]];
/** Dirección oclusal de la arcada: la superior "mira" hacia abajo, la inferior hacia arriba. */
const occlusalDir = (arch: Arch): Vec3 => (arch === "upper" ? negate(viewer.upInModelSpace()) : viewer.upInModelSpace());

function startSegmentation(arch: Arch): void {
  const teeth = state.segTeeth[arch];
  if (!viewer.has(arch)) {
    status(`Primero abra la arcada ${arch === "upper" ? "superior" : "inferior"}.`);
    return;
  }
  if (teeth.length === 0) {
    status("Marque al menos un diente presente.");
    return;
  }
  // Se oculta la otra arcada para que los clics caigan sobre la que se segmenta.
  const other: Arch = arch === "upper" ? "lower" : "upper";
  if (state.show !== "both" && state.show !== arch) state.show = arch;
  pickHidden.add(other);
  applyVisibility();
  viewer.setView(arch === "upper" ? "oclusalInf" : "oclusalSup");
  const restore = (): void => {
    pickHidden.delete(other);
    applyVisibility();
  };
  startPick({
    labels: [...teeth.map((t) => `Diente ${t}`), ...["adelante, adentro", "lado derecho, adentro", "lado izquierdo, adentro", "atrás del último molar"].map((d, i) => `Encía ${i + 1} de ${GUM_POINTS} (${d})`)],
    hints: [
      ...teeth.map((t) => `Hacé clic en el centro de la corona del ${toothName(t)}.`),
      ...gumHints(arch),
    ],
    onCancel: restore,
    onDone: (pts) => {
      restore();
      void applySegmentation(arch, teeth, pts);
    },
  });
}

/** Segmentación automática: las semillas se calculan solas y se corre la segmentación de siempre. */
async function autoSegmentation(arch: Arch): Promise<void> {
  const teeth = state.segTeeth[arch];
  if (!viewer.has(arch)) {
    status(`Primero abra la arcada ${arch === "upper" ? "superior" : "inferior"}.`);
    return;
  }
  if (teeth.length === 0) {
    status("Marque al menos un diente presente.");
    return;
  }
  const arrays = geometryArrays(arch);
  if (!arrays) return;
  try {
    status("Buscando dientes…");
    await new Promise((r) => setTimeout(r, 30));
    const seeds = autoSeeds({
      positions: arrays.positions,
      occlusal: occlusalDir(arch),
      rightHint: viewer.dirInModelSpace(-1, 0, 0), // la derecha del paciente queda a −X de la escena
      all: orderOf(arch),
      present: teeth,
    });
    // semillas extra de cada diente (±¼ del ancho) para que ocupe toda su corona
    const extra = teeth.flatMap((t, i) => seeds.teethMulti[i].slice(1).map((point) => ({ label: t, point })));
    await applySegmentation(arch, teeth, [...seeds.teeth, ...seeds.gum], true, extra);
  } catch (err) {
    status(`No se pudo segmentar automáticamente: ${(err as Error).message}. Probá con «Marcar y segmentar».`);
    if (state.tool === "segmentar") renderPanel();
  }
}

async function applySegmentation(arch: Arch, teeth: number[], pts: Vec3[], auto = false, extra: { label: number; point: Vec3 }[] = []): Promise<void> {
  const arrays = geometryArrays(arch);
  if (!arrays) return;
  const { positions, index } = arrays;
  const occlusal = occlusalDir(arch);
  // «Marcar y segmentar»: además de los puntos de encía marcados, encía a lo largo de los dientes marcados (como la automática)
  const gumLine = auto ? [] : gumAlongPoints(positions, occlusal, viewer.dirInModelSpace(-1, 0, 0), pts.slice(0, teeth.length));
  const seeds = [
    ...teeth.map((t, i) => ({ label: t, point: pts[i] })),
    ...extra,
    ...pts.slice(teeth.length).map((p) => ({ label: 0, point: p })),
    ...gumLine.map((p) => ({ label: 0, point: p })),
  ];
  try {
    status("Segmentando…");
    if (state.brush.arch === arch) stopBrush();
    const res = await runSegmentation({ positions, index, seeds, occlusal, options: { gumSpeed: 1, crownClip: true } });
    const seg = installSegmentation(arch, res.labels, res.spacing, occlusal)!;
    const found = new Set(seg.metrics.map((m) => m.fdi));
    const missing = teeth.filter((t) => !found.has(t));
    state.segDoubt[arch] = auto ? doubtfulTeeth(seg.metrics) : [];
    const doubt = state.segDoubt[arch];
    status(
      missing.length
        ? `Segmentados ${seg.metrics.length} dientes. No se encontraron: ${missing.join(", ")}.`
        : auto
          ? `Listo: ${seg.metrics.length} dientes${doubt.length ? `; revisá los marcados (${doubt.map((d) => d.fdi).join(", ")})` : ""}. Anchos cargados en Bolton.`
          : `Segmentados ${seg.metrics.length} dientes. Anchos cargados en Bolton.`,
    );
  } catch (err) {
    status(`No se pudo segmentar: ${(err as Error).message}`);
  }
  if (state.tool === "segmentar") renderPanel();
}

/** Copia de la malla de una arcada en arreglos simples (posiciones, normales, índice). */
function geometryArrays(arch: Arch): { positions: Float32Array; normals: Float32Array | null; index: Uint32Array | null } | null {
  const geo = viewer.getGeometry(arch);
  if (!geo) return null;
  const posAttr = geo.getAttribute("position");
  const positions = new Float32Array(posAttr.count * 3);
  for (let i = 0; i < posAttr.count; i++) {
    positions[3 * i] = posAttr.getX(i);
    positions[3 * i + 1] = posAttr.getY(i);
    positions[3 * i + 2] = posAttr.getZ(i);
  }
  const nAttr = geo.getAttribute("normal");
  let normals: Float32Array | null = null;
  if (nAttr && nAttr.count === posAttr.count) {
    normals = new Float32Array(nAttr.count * 3);
    for (let i = 0; i < nAttr.count; i++) {
      normals[3 * i] = nAttr.getX(i);
      normals[3 * i + 1] = nAttr.getY(i);
      normals[3 * i + 2] = nAttr.getZ(i);
    }
  }
  const index = geo.index ? Uint32Array.from(geo.index.array as ArrayLike<number>) : null;
  return { positions, normals, index };
}

/** Segmentación en blanco (todo encía) para pintar los dientes a mano con pincel, lazo o contorno, sin pasar por la automática. */
function manualSegmentation(arch: Arch): void {
  const arrays = geometryArrays(arch);
  if (!arrays) {
    status(`Primero abra la arcada ${arch === "upper" ? "superior" : "inferior"}.`);
    return;
  }
  if (state.seg[arch] && !window.confirm("Ya hay una segmentación. ¿Empezar de cero a mano? Se pierde lo segmentado (Ctrl+Z no lo recupera).")) return;
  if (state.brush.arch) stopBrush();
  const nv = arrays.positions.length / 3;
  // espaciado típico de la malla (largo medio de arista), que usa la segmentación para sus tolerancias
  let sum = 0, n = 0;
  const I = arrays.index;
  const P = arrays.positions;
  if (I) for (let f = 0; f < I.length && n < 30000; f += 3) { const a = I[f] * 3, b = I[f + 1] * 3; sum += Math.hypot(P[a] - P[b], P[a + 1] - P[b + 1], P[a + 2] - P[b + 2]); n++; }
  installSegmentation(arch, new Int16Array(nv), n ? sum / n : 0.1, occlusalDir(arch));
  state.segDoubt[arch] = [];
  const first = state.segTeeth[arch][0] ?? orderOf(arch)[0];
  state.brush.tooth = first;
  startBrush(arch);
  status(`Segmentación a mano: elegí el diente, pintá con pincel, lazo o contorno y pasá al siguiente. Empezás con el ${first}.`);
  if (state.tool === "segmentar") renderPanel();
}

/** Deja una segmentación (recién calculada o leída de un caso) lista en pantalla y calcula las medidas. */
function installSegmentation(arch: Arch, labels: Int16Array, spacing: number, occlusal: Vec3): SegState | null {
  const arrays = geometryArrays(arch);
  if (!arrays) return null;
  const seg: SegState = {
    metrics: [],
    up: occlusal,
    labels,
    positions: arrays.positions,
    normals: arrays.normals,
    colors: new Float32Array(labels.length * 3),
    spacing,
    history: new LabelHistory(),
  };
  state.seg[arch] = seg;
  recolorAll(arch);
  viewer.setVertexColors(arch, seg.colors);
  refreshMetrics(arch);
  return seg;
}

/** Pinta todos los vértices según sus etiquetas. */
function recolorAll(arch: Arch): void {
  const seg = state.seg[arch];
  if (!seg) return;
  const cache = new Map<number, Color>();
  for (let v = 0; v < seg.labels.length; v++) {
    const l = seg.labels[v];
    let c = cache.get(l);
    if (!c) cache.set(l, (c = labelColor(arch, l)));
    seg.colors[3 * v] = c.r;
    seg.colors[3 * v + 1] = c.g;
    seg.colors[3 * v + 2] = c.b;
  }
}

/** Recalcula medidas, anchos de Bolton y números sobre cada diente a partir de las etiquetas actuales. */
function refreshMetrics(arch: Arch): void {
  const seg = state.seg[arch];
  if (!seg) return;
  const before = new Set(seg.metrics.map((m) => m.fdi));
  seg.metrics = measureTeeth(seg.positions, seg.labels, orderOf(arch), seg.up, seg.spacing);
  setup?.invalidate(arch);
  andrews?.invalidate(arch); // cambió la segmentación: el setup anterior ya no corresponde
  const now = new Set(seg.metrics.map((m) => m.fdi));
  for (const t of before) if (!now.has(t)) delete state.widths[t];
  for (const m of seg.metrics) state.widths[m.fdi] = Math.round(m.width * 100) / 100;
  const up = seg.up;
  viewer.setToothLabels(
    arch,
    seg.metrics.map((m) => ({
      text: String(m.fdi),
      pos: [m.centroid[0] + up[0] * 3.5, m.centroid[1] + up[1] * 3.5, m.centroid[2] + up[2] * 3.5] as Vec3,
    })),
  );
  applyElements(); // los números nuevos respetan lo que está oculto
}

function clearSegmentation(arch: Arch): void {
  if (state.brush.arch === arch) stopBrush();
  viewer.setVertexColors(arch, null);
  viewer.clearToothLabels(arch);
  delete state.seg[arch];
  state.segDoubt[arch] = [];
  setup?.invalidate(arch);
  andrews?.invalidate(arch);
}

// ---------- retoque manual con pincel ----------

let strokeBackup: Int16Array | null = null;
let strokeChanged = false;

function startBrush(arch: Arch): void {
  const seg = state.seg[arch];
  if (!seg) return;
  cancelPick();
  stopBrush();
  state.brush.arch = arch;
  // La otra arcada se oculta mientras se retoca, para que no tape el modelo.
  const other: Arch = arch === "upper" ? "lower" : "upper";
  if (state.show !== "both" && state.show !== arch) state.show = arch;
  pickHidden.add(other);
  applyVisibility();
  document.body.classList.add("brushing");
  viewer.setBrushRadius(state.brush.radius);
  viewer.setBrush(arch, {
    onStroke: (point, normal) => {
      const s = state.seg[arch];
      if (!s) return;
      if (!strokeBackup) {
        strokeBackup = s.labels.slice();
        strokeChanged = false;
      }
      const changed = paintSphere(s.positions, s.labels, point, state.brush.radius, state.brush.tooth, state.brush.through ? undefined : { normals: s.normals ?? undefined, normal });
      if (changed.length === 0) return;
      strokeChanged = true;
      const c = labelColor(arch, state.brush.tooth);
      for (const v of changed) {
        s.colors[3 * v] = c.r;
        s.colors[3 * v + 1] = c.g;
        s.colors[3 * v + 2] = c.b;
      }
      viewer.refreshColors(arch);
    },
    onCancel: () => {
      // Se apoyó un segundo dedo: era un gesto de cámara, se deshace lo que ya se había pintado.
      const s = state.seg[arch];
      if (s && strokeBackup && strokeChanged) {
        s.labels.set(strokeBackup);
        recolorAll(arch);
        viewer.refreshColors(arch);
      }
      strokeBackup = null;
      strokeChanged = false;
    },
    onEnd: () => {
      const s = state.seg[arch];
      if (s && strokeBackup && strokeChanged) {
        s.history.push(strokeBackup);
        refreshMetrics(arch);
        if (state.tool === "segmentar") renderPanel();
      }
      strokeBackup = null;
      strokeChanged = false;
    },
  });
  applyBrushMode(arch);
  if (state.tool === "segmentar") renderPanel();
}

/** Pasa el retoque a pincel o a lazo y deja el mensaje de ayuda que corresponde. */
function applyBrushMode(arch: Arch): void {
  if (state.brush.mode === "contorno") {
    viewer.setLasso(true, { onSelect: () => undefined, onContour: (pts) => paintContour(arch, pts), onChange: (n) => syncLassoButtons(n) }, true);
    status(
      chrome.isAndroid()
        ? "Contorno: tocá puntos recorriendo el borde del diente en la encía (si lo cerrás rodea el diente; si queda abierto, se pinta el diente desde esa línea hacia oclusal) · «Pintar lo marcado» rellena · podés girar el modelo entre toques."
        : "Contorno: con clics recorré el borde del diente sobre la encía, de contacto a contacto. Si lo cerrás alrededor del diente se rellena lo encerrado; si lo dejás abierto (por ejemplo solo el lado vestibular) se pinta todo el diente desde esa línea hacia oclusal · Enter o doble clic rellenan · Esc cancela.",
    );
  } else if (state.brush.mode === "lazo") {
    viewer.setLassoThrough(state.brush.through ? 12 : 0);
    viewer.setLasso(true, {
      onSelect: (vertices) => paintLasso(arch, vertices),
      onChange: (n) => syncLassoButtons(n),
    });
    status(
      chrome.isAndroid()
        ? "Lazo: tocá varios puntos o dibujá con el dedo · «Cerrar y pintar» pinta lo encerrado · «Cancelar» lo descarta."
        : "Lazo: marcá varios puntos con clics (o dibujá a mano alzada) · Enter, doble clic o clic en el primer punto cierran y pintan · Esc cancela.",
    );
  } else {
    viewer.setLasso(false);
    status(
      chrome.isAndroid()
        ? "Retoque manual: un dedo pinta · dos dedos rotan y acercan · «Deshacer» borra la última pincelada."
        : "Retoque manual: botón izquierdo pinta · botón derecho rota · rueda acerca · Ctrl+Z deshace.",
    );
  }
}

/**
 * Pinta con el diente elegido lo que quedó dentro del lazo (un solo paso en el historial para deshacer).
 * Con «Ajustar al diente completo» (lazo inteligente) primero completa la zona hasta los surcos del diente.
 */
function paintContour(arch: Arch, pts: [number, number, number][]): void {
  const arrays = geometryArrays(arch);
  if (!arrays || !arrays.index) return;
  const sg = state.seg[arch];
  const exclude = new Uint8Array(arrays.positions.length / 3);
  if (sg && sg.labels.length === exclude.length) for (let v = 0; v < exclude.length; v++) if (sg.labels[v] > 0 && sg.labels[v] !== state.brush.tooth) exclude[v] = 1;
  const r = fillContour(arrays.positions, arrays.index, pts, { occlusal: occlusalDir(arch), exclude });
  if ("error" in r) {
    status(r.error);
    return;
  }
  const abierto = r.mode === "oclusal";
  void paintLasso(arch, r.vertices, true, abierto ? "Contorno abierto" : `Contorno: ${r.vertices.length} puntos`).then(() => {
    if (abierto) status("Línea abierta: se pintó el diente desde la línea hacia oclusal. Si quedó corto o de más, deshacé (Ctrl+Z) y marcá la línea más pegada al borde de la encía.");
  });
}

async function paintLasso(arch: Arch, vertices: number[], exact = false, label = "Lazo"): Promise<void> {
  const s = state.seg[arch];
  if (!s) return;
  let toPaint = vertices;
  let snapped = false;
  const tooth = state.brush.tooth;
  if (!exact && state.brush.snap && tooth > 0 && vertices.length > 0) {
    const arrays = geometryArrays(arch);
    const seeds = arrays ? snapSeeds(s.positions, s.labels, vertices, tooth) : null;
    if (arrays && seeds) {
      try {
        status("Ajustando al diente…");
        const res = await runSegmentation({ positions: arrays.positions, index: arrays.index, seeds, occlusal: occlusalDir(arch), options: { gumSpeed: 1, crownClip: true } });
        toPaint = snapResult(res.labels, s.labels, vertices, tooth, new Set(state.segDoubt[arch].map((d) => d.fdi)));
        snapped = true;
      } catch {
        toPaint = vertices; // si falla el ajuste, se pinta solo lo encerrado
      }
    }
  }
  const backup = s.labels.slice();
  // Contorno: el contorno manda. Lo que ya tenía esta etiqueta y quedó afuera vuelve a encía.
  const cleared: number[] = [];
  if (exact && label !== "Lazo" && label !== "Contorno abierto" && tooth > 0 && toPaint.length > 0) {
    const inside = new Set(toPaint);
    for (let v = 0; v < s.labels.length; v++) if (s.labels[v] === tooth && !inside.has(v)) cleared.push(v);
  }
  const changed = paintVertices(s.labels, toPaint, tooth);
  if (cleared.length) {
    paintVertices(s.labels, cleared, 0);
    const g = labelColor(arch, 0);
    for (const v of cleared) {
      s.colors[3 * v] = g.r;
      s.colors[3 * v + 1] = g.g;
      s.colors[3 * v + 2] = g.b;
    }
  }
  if (changed.length === 0 && cleared.length === 0) {
    status(vertices.length === 0 ? "El lazo no encerró nada visible del modelo." : "Todo lo encerrado ya tenía esa etiqueta.");
    return;
  }
  const c = labelColor(arch, tooth);
  for (const v of changed) {
    s.colors[3 * v] = c.r;
    s.colors[3 * v + 1] = c.g;
    s.colors[3 * v + 2] = c.b;
  }
  viewer.refreshColors(arch);
  s.history.push(backup);
  refreshMetrics(arch);
  status(cleared.length ? `Contorno: ${changed.length} puntos pintados (diente ${tooth}) y ${cleared.length} que quedaron afuera volvieron a encía. Ctrl+Z deshace.` : tooth === 0 ? `${label === "Lazo" ? "Lazo" : "Contorno"}: ${changed.length} puntos pasaron a encía. Ctrl+Z deshace.` : `${label === "Lazo" ? "Lazo" : "Contorno"}${snapped ? " (ajustado al diente)" : ""}: ${changed.length} puntos pintados (diente ${tooth}). Ctrl+Z deshace.`);
  if (state.tool === "segmentar") renderPanel();
}

function syncLassoButtons(points: number): void {
  const go = document.querySelector<HTMLButtonElement>("#lasso-go");
  const back = document.querySelector<HTMLButtonElement>("#lasso-back");
  const cancel = document.querySelector<HTMLButtonElement>("#lasso-cancel");
  if (go) go.disabled = points < 3;
  if (back) back.disabled = points < 1;
  if (cancel) cancel.disabled = points < 1;
}

function stopBrush(): void {
  if (!state.brush.arch) return;
  state.brush.arch = null;
  viewer.setBrush(null);
  document.body.classList.remove("brushing");
  pickHidden.clear();
  applyVisibility();
  strokeBackup = null;
  if (state.tool === "segmentar") renderPanel();
}

function undoBrush(): void {
  const arch = state.brush.arch;
  const s = arch ? state.seg[arch] : undefined;
  if (!arch || !s) return;
  const prev = s.history.pop();
  if (!prev) {
    status("No hay nada para deshacer.");
    return;
  }
  s.labels.set(prev);
  recolorAll(arch);
  viewer.refreshColors(arch);
  refreshMetrics(arch);
  if (state.tool === "segmentar") renderPanel();
}

function brushHtml(arch: Arch): string {
  const order = orderOf(arch);
  const b = state.brush;
  const active = b.arch === arch;
  const seg = state.seg[arch]!;
  return `
    <h3>Retocar a mano</h3>
    ${guideOnly(
      "segmentar",
      `<p class="guide-inline">Elegí un diente y tocá <b>Activar pincel</b>: pintá sobre el modelo la zona que le corresponde (si un diente quedó mezclado con otro o con la encía). Con <b>Encía</b> borrás lo que no es diente. Las medidas y los anchos de Bolton se actualizan solos.</p>`,
    )}
    <div class="chips" style="margin-top:8px">
      ${order.map((t) => `<button class="chip ${b.tooth === t ? "sel" : ""}" data-brush-tooth="${t}" title="${toothName(t)}">${t}<i style="background:${labelHex(arch, t)}"></i></button>`).join("")}
      <button class="chip wide ${b.tooth === 0 ? "sel" : ""}" data-brush-tooth="0" title="Devolver a la encía (borrar)">Encía (borrar)<i style="background:${labelHex(arch, 0)}"></i></button>
    </div>
    <label class="row" style="margin:8px 0;gap:8px"><input type="checkbox" id="show-labels" ${state.showLabels ? "checked" : ""}/><span class="grow">Mostrar los números de los dientes <span class="sub">(sacalos para ver el modelo limpio mientras pintás)</span></span></label>
    <div class="row" style="margin-top:10px"><span class="grow sub">Herramienta</span>
      <div class="seg2"><button class="${b.mode === "pincel" ? "sel" : ""}" data-brush-mode="pincel">Pincel</button><button class="${b.mode === "lazo" ? "sel" : ""}" data-brush-mode="lazo">Lazo</button><button class="${b.mode === "contorno" ? "sel" : ""}" data-brush-mode="contorno" title="Recorrer el borde del diente y rellenarlo entero">Contorno</button></div></div>
    ${b.mode === "contorno" ? "" : `<label class="row" style="margin:8px 0;gap:8px"><input type="checkbox" id="brush-through" ${b.through ? "checked" : ""}/><span class="grow">Pintar también lo que no se ve <span class="sub">(la cara de atrás del diente, sin tener que girar el modelo)</span></span></label>`}
    ${
      b.mode === "pincel"
        ? `<div class="range-row" style="margin:10px 0"><span>Tamaño</span><input type="range" id="brush-r" min="0.1" max="4" step="0.05" value="${b.radius}"/><b id="brush-rv">${b.radius.toFixed(2)} mm</b></div>`
        : `${
            b.mode === "contorno"
              ? `<p class="sub" style="margin:8px 0"><b>Recorré el borde del diente</b> con clics: empezá en un punto de contacto, seguí por la cara vestibular (por el surco, a lo largo del cuello) hasta el otro punto de contacto, pasá a la cara palatina y volvé por el surco al punto de partida. Podés girar el modelo entre clics. Al cerrar se rellena el diente entero, también por el otro lado.</p>`
              : `<p class="sub" style="margin:8px 0">Con <b>clics</b> marcás los vértices del lazo; con <b>arrastrar</b> dibujás a mano alzada. Se pinta lo que queda adentro con el diente elegido (con «Pintar también lo que no se ve», incluso la cara de atrás).</p>
           <label class="row" style="margin:6px 0;gap:8px"><input type="checkbox" id="lasso-snap" ${b.snap ? "checked" : ""}/><span class="grow">Ajustar al diente completo <span class="sub">(marcá solo una parte y se completa hasta los surcos)</span></span></label>`
          }
           <div class="row" style="margin:6px 0">
             <button class="btn ${b.tooth === 0 ? "danger" : "primary"}" id="lasso-go" disabled title="Cerrar el lazo y aplicar (Enter)">${b.tooth === 0 ? "Borrar lo marcado (pasa a encía)" : "Pintar lo marcado"}</button>
             <button class="btn" id="lasso-back" disabled title="Quitar el último punto (Retroceso)">Quitar punto</button>
             <button class="btn" id="lasso-cancel" disabled title="Descartar el lazo (Esc)">Descartar</button></div>`
    }
    <div class="row">
      <button class="btn ${active ? "on" : "primary"}" id="brush-toggle">${active ? "Terminar retoque" : "Activar pincel"}</button>
      <button class="btn" id="brush-undo" ${active && seg.history.size > 0 ? "" : "disabled"}>Deshacer</button>
    </div>
    ${active ? `<p class="sub">${chrome.isAndroid() ? (b.mode === "contorno" ? "Contorno activo · tocá puntos recorriendo el borde del diente." : b.mode === "lazo" ? "Lazo activo · tocá puntos o dibujá con el dedo." : "Pincel activo · un dedo pinta, dos dedos rotan y acercan.") : (b.mode === "contorno" ? "Contorno activo" : b.mode === "lazo" ? "Lazo activo" : "Pincel activo") + " · Ctrl+Z deshace la última acción."}</p>` : ""}`;
}

function bindBrush(panel: HTMLElement, arch: Arch): void {
  panel.querySelectorAll<HTMLButtonElement>("[data-brush-tooth]").forEach((c) =>
    c.addEventListener("click", () => {
      state.brush.tooth = Number(c.dataset.brushTooth);
      panel.querySelectorAll<HTMLButtonElement>("[data-brush-tooth]").forEach((x) => x.classList.toggle("sel", x === c));
      const go = panel.querySelector<HTMLButtonElement>("#lasso-go");
      if (go) {
        go.textContent = state.brush.tooth === 0 ? "Borrar lo marcado (pasa a encía)" : "Pintar lo marcado";
        go.classList.toggle("danger", state.brush.tooth === 0);
        go.classList.toggle("primary", state.brush.tooth !== 0);
      }
    }),
  );
  panel.querySelectorAll<HTMLButtonElement>("[data-brush-mode]").forEach((b) =>
    b.addEventListener("click", () => {
      state.brush.mode = b.dataset.brushMode as "pincel" | "lazo" | "contorno";
      if (state.brush.arch === arch) applyBrushMode(arch);
      renderPanel();
    }),
  );
  const r = panel.querySelector<HTMLInputElement>("#brush-r");
  r?.addEventListener("input", () => {
    state.brush.radius = Number(r.value);
    $("#brush-rv", panel).textContent = `${state.brush.radius.toFixed(2)} mm`;
    viewer.setBrushRadius(state.brush.radius);
  });
  panel.querySelector<HTMLInputElement>("#show-labels")?.addEventListener("change", (e) => {
    state.showLabels = (e.target as HTMLInputElement).checked;
    viewer.setLabelsVisible(state.showLabels);
  });
  panel.querySelector<HTMLInputElement>("#brush-through")?.addEventListener("change", (e) => {
    state.brush.through = (e.target as HTMLInputElement).checked;
    if (state.brush.arch) applyBrushMode(state.brush.arch);
  });
  panel.querySelector<HTMLInputElement>("#lasso-snap")?.addEventListener("change", (e) => (state.brush.snap = (e.target as HTMLInputElement).checked));
  panel.querySelector("#lasso-go")?.addEventListener("click", () => viewer.lassoClose());
  panel.querySelector("#lasso-back")?.addEventListener("click", () => viewer.lassoUndoPoint());
  panel.querySelector("#lasso-cancel")?.addEventListener("click", () => viewer.lassoCancel());
  syncLassoButtons(viewer.lassoPointCount());
  $("#brush-toggle", panel).addEventListener("click", () => (state.brush.arch === arch ? stopBrush() : startBrush(arch)));
  $("#brush-undo", panel).addEventListener("click", undoBrush);
}

function panelSegmentar(): void {
  const panel = hosts.segmentar;
  const arch = state.segArch;
  const order = orderOf(arch);
  const sel = new Set(state.segTeeth[arch]);
  const seg = state.seg[arch];
  panel.innerHTML = `
    <h2>Segmentar</h2>
    <p class="lead">DoryCast separa los dientes de la encía a partir de los puntos que marques y mide el ancho de cada uno.</p>
    ${guideHtml("segmentar")}
    <div class="row"><span class="grow sub">Arcada</span>
      <select id="seg-arch"><option value="upper" ${arch === "upper" ? "selected" : ""}>Superior</option><option value="lower" ${arch === "lower" ? "selected" : ""}>Inferior</option></select></div>
    ${foldSec("dientes", `Dientes presentes (${sel.size} de ${order.length})`, `<div class="teeth7">${order.map((t) => `<label class="chk"><input type="checkbox" data-seg-tooth="${t}" ${sel.has(t) ? "checked" : ""}/>${t}</label>`).join("")}</div>`)}
    <div class="row" style="margin-top:14px;flex-wrap:wrap"><button class="btn primary" id="seg-auto">Segmentar automáticamente</button><button class="btn" id="seg-go">Marcar y segmentar</button><button class="btn" id="seg-manual" title="Empezar con todo en encía y pintar cada diente vos, sin la segmentación automática">Segmentar a mano</button></div>
    ${
      seg
        ? `<h3>Resultado</h3>
           <div class="widths">${seg.metrics.map((m) => `<div class="row"><span class="grow">${m.fdi}</span><b>${mm(m.width, 1)}</b></div>`).join("")}</div>
           ${state.segDoubt[arch].length ? `<p class="sub" id="seg-doubt"><b>Revisá cada diente:</b> ${state.segDoubt[arch].map((d) => `${d.fdi} (${d.reason})`).join(", ")}.</p>` : ""}
           <p class="sub">Los anchos ya están cargados en Bolton.</p>
           <div class="row"><button class="btn small danger" id="seg-clear">Quitar segmentación</button></div>
           ${brushHtml(arch)}`
        : ""
    }
    <p class="note"><b>Segmentar a mano</b> arranca con todo en encía y te deja pintar cada diente con pincel, lazo o contorno, sin pasar por la automática. Marcá los dientes de derecha a izquierda del paciente (la barra superior te indica cuál sigue). Si un diente falta, destildalo. La segmentación automática es orientativa: revisá cada diente y retocá con el pincel. El ancho es una estimación: podés corregirlo a mano en Bolton. DoryCast no tiene respaldo médico. La arcada tiene que estar bien orientada (la superior arriba en la vista frontal).</p>`;
  bindFolds(panel);
  bindGuide(panel, "segmentar", renderPanel);
  $("#seg-arch", panel).addEventListener("change", () => {
    state.segArch = $<HTMLSelectElement>("#seg-arch", panel).value as Arch;
    renderPanel();
  });
  panel.querySelectorAll<HTMLInputElement>("[data-seg-tooth]").forEach((c) =>
    c.addEventListener("change", () => {
      const on = new Set(Array.from(panel.querySelectorAll<HTMLInputElement>("[data-seg-tooth]:checked")).map((x) => Number(x.dataset.segTooth)));
      state.segTeeth[arch] = order.filter((t) => on.has(t));
      const sm = panel.querySelector("details[data-fold='dientes'] > summary");
      if (sm) sm.textContent = `Dientes presentes (${on.size} de ${order.length})`;
    }),
  );
  $("#seg-go", panel).addEventListener("click", () => startSegmentation(arch));
  $("#seg-auto", panel).addEventListener("click", () => void autoSegmentation(arch));
  $("#seg-manual", panel).addEventListener("click", () => manualSegmentation(arch));
  panel.querySelector("#seg-clear")?.addEventListener("click", () => {
    clearSegmentation(arch);
    renderPanel();
  });
  if (seg) bindBrush(panel, arch);
}

/** «Medidas»: una sola herramienta con pestañas (Distancia, Bolton, Espacio, Oclusión, Arcada). */
function panelMedidas(): void {
  $("#mtabs").innerHTML = MEASURE_TABS.map(
    (t) => `<button class="mtab ${t.id === state.measureTab ? "sel" : ""}" data-mtab="${t.id}" title="${t.label}">${svg(t.icon)}<span>${t.label}</span></button>`,
  ).join("");
  $("#mtabs").querySelectorAll<HTMLButtonElement>("[data-mtab]").forEach((b) =>
    b.addEventListener("click", () => {
      if (b.dataset.mtab === state.measureTab) return;
      cancelPick();
      state.measureTab = b.dataset.mtab as MeasureTab;
      renderPanel();
    }),
  );
  for (const t of MEASURE_TABS) tabHosts[t.id].classList.toggle("active", t.id === state.measureTab);
  switch (state.measureTab) {
    case "medir": panelMedir(); break;
    case "bolton": panelBolton(); break;
    case "espacio": panelEspacio(); break;
    case "oclusion": panelOclusion(); break;
    case "arcada": panelArcada(); break;
    case "cefa": ceph.render(); break;
    case "retencion": retention.render(); break;
  }
}

function panelMedir(): void {
  const panel = tabHosts.medir;
  panel.innerHTML = `
    <h2>Medir</h2>
    <p class="lead">Distancia entre dos puntos sobre el modelo.</p>
    ${guideHtml("medir")}
    <button class="btn primary" id="measure">Nueva medida</button>
    <h3>Medidas</h3>
    <div id="dist-list">${state.distances.map((d, i) => `<div class="row"><span class="grow">#${i + 1}</span><b>${mm(d)}</b></div>`).join("") || '<p class="sub">Todavía no hay medidas.</p>'}</div>
    ${state.distances.length ? '<button class="btn small" id="clear-d">Borrar medidas</button>' : ""}`;
  bindGuide(panel, "medir", renderPanel);
  $("#measure", panel).addEventListener("click", () =>
    startPick({
      labels: ["Primer punto", "Segundo punto"],
      hints: ["Hacé clic en un extremo de lo que querés medir.", "Ahora hacé clic en el otro extremo."],
      onDone: ([a, b]) => {
        state.distances.push(dist(a, b));
        status(`Distancia: ${mm(dist(a, b))}`);
        renderPanel();
      },
    }),
  );
  panel.querySelector("#clear-d")?.addEventListener("click", () => {
    state.distances = [];
    viewer.clearMarkers();
    renderPanel();
  });
}

function boltonStatusTag(r: BoltonResult): string {
  if (r.status === "normal") return '<span class="tag ok">Dentro de lo normal</span>';
  const who = r.status === "excesoInferior" ? "inferior" : "superior";
  return `<span class="tag warn">Exceso ${who}: ${mm(r.excessMm)}</span>`;
}

function boltonResultsHtml(): string {
  const b = computeBolton(state.widths);
  const block = (title: string, r: BoltonResult | null): string =>
    r
      ? `<div class="card"><div class="label">${title}</div><div class="big">${r.ratio.toFixed(1)} %</div>
         <div class="sub">Norma ${r.norm} ± ${r.sd} % · sup ${mm(r.upperSum, 1)} · inf ${mm(r.lowerSum, 1)}</div>
         <div style="margin-top:6px">${boltonStatusTag(r)}</div></div>`
      : `<div class="card"><div class="label">${title}</div><div class="sub">Faltan anchos por completar.</div></div>`;
  return block("Bolton anterior (3-3)", b.anterior) + block("Bolton total (6-6)", b.overall);
}

function toothInputs(teeth: readonly number[]): string {
  return `<div class="teeth">${teeth
    .map(
      (t) => `<div class="tooth"><label>${t}<button data-measure="${t}" title="Medir sobre el modelo">⌖</button></label>
      <input type="number" min="0" max="20" step="0.1" data-tooth="${t}" value="${state.widths[t] ?? ""}"/></div>`,
    )
    .join("")}</div>`;
}

function panelBolton(): void {
  const panel = tabHosts.bolton;
  panel.innerHTML = `
    <h2>Bolton</h2>
    <p class="lead">Ancho mesiodistal de cada diente (mm). Escribilo, o usá ⌖ y marcá mesial y distal sobre el modelo.</p>
    ${guideHtml("bolton")}
    <h3>Superior</h3>${toothInputs(UPPER_TEETH)}
    <h3>Inferior</h3>${toothInputs(LOWER_TEETH)}
    <h3>Resultado</h3><div id="bolton-res">${boltonResultsHtml()}</div>
    <p class="note">Referencias: anterior 77,2 ± 1,65 % · total 91,3 ± 1,91 %. El exceso en mm se calcula respecto de la media.</p>`;
  bindGuide(panel, "bolton", renderPanel);
  panel.querySelectorAll<HTMLInputElement>("[data-tooth]").forEach((inp) =>
    inp.addEventListener("input", () => {
      const v = parseFloat(inp.value.replace(",", "."));
      state.widths[Number(inp.dataset.tooth)] = Number.isFinite(v) && v > 0 ? v : undefined;
      $("#bolton-res", panel).innerHTML = boltonResultsHtml();
    }),
  );
  panel.querySelectorAll<HTMLButtonElement>("[data-measure]").forEach((b) =>
    b.addEventListener("click", () => {
      const tooth = Number(b.dataset.measure);
      startPick({
        labels: [`Mesial del ${tooth}`, `Distal del ${tooth}`],
        hints: [
          `Hacé clic en el punto más mesial del ${tooth} (el más cercano a la línea media).`,
          `Ahora el punto más distal del ${tooth} (el más alejado de la línea media).`,
        ],
        onDone: ([a, c]) => {
          state.widths[tooth] = Math.round(dist(a, c) * 100) / 100;
          panelBolton();
        },
      });
    }),
  );
}

function panelEspacio(): void {
  const panel = tabHosts.espacio;
  const row = (arch: Arch, label: string, teeth: readonly number[]): string => {
    const len = state.arcLength[arch];
    const mixed = state.mixedDentition;
    const res = len !== undefined ? (mixed ? spaceAnalysisMixed(len, state.widths, teeth, arch === "upper") : spaceAnalysis(len, state.widths, teeth)) : null;
    let result = '<p class="sub">Todavía sin medir.</p>';
    if (len !== undefined && !res) result = `<p class="sub">Largo del arco: ${mm(len)} · ${mixed ? "completá en Bolton los 4 incisivos inferiores y los demás dientes que ya salieron (incisivos y primeros molares)." : "completá los anchos en Bolton."}</p>`;
    if (res) {
      const tag = res.discrepancy < 0 ? `<span class="tag warn">Apiñamiento</span>` : `<span class="tag ok">Espacio sobrante</span>`;
      result = `<div class="card"><div class="label">Discrepancia</div><div class="big">${res.discrepancy.toFixed(1)} mm</div>
        <div class="sub">Disponible ${mm(res.available, 1)} · necesario ${mm(res.needed, 1)}</div>${"estimatedPerSide" in res ? `<div class="sub">Canino y premolares estimados: ${mm((res as { estimatedPerSide: number }).estimatedPerSide, 1)} por lado</div>` : ""}<div style="margin-top:6px">${tag}</div></div>`;
    }
    const auto = state.seg[arch] ? ` <button class="btn" data-arc-auto="${arch}">Calcular desde la segmentación</button>` : "";
    return `<h3>${label}</h3><button class="btn" data-arc="${arch}">Medir largo del arco</button>${auto}${result}`;
  };
  panel.innerHTML = `
    <h2>Espacio</h2>
    <p class="lead">Espacio disponible frente al necesario. Marcá puntos a lo largo del arco, de mesial del 6 a mesial del 6, pasando por los puntos de contacto.</p>
    ${guideHtml("espacio")}
    <label class="chk"><input type="checkbox" id="sp-mixed" ${state.mixedDentition ? "checked" : ""}/> Dentición mixta (Tanaka-Johnston)</label>
    ${row("upper", "Superior", UPPER_TEETH)}${row("lower", "Inferior", LOWER_TEETH)}
    <p class="note">${state.mixedDentition ? "En dentición mixta el canino y los premolares que todavía no salieron se estiman: mitad de la suma de los 4 incisivos inferiores + 11,0 mm (superior) o 10,5 mm (inferior), por lado. Es una estimación." : "El espacio necesario usa los 12 anchos cargados en Bolton."} Negativo = falta lugar.</p>`;
  bindGuide(panel, "espacio", renderPanel);
  panel.querySelector<HTMLInputElement>("#sp-mixed")?.addEventListener("change", (e) => {
    state.mixedDentition = (e.target as HTMLInputElement).checked;
    renderPanel();
  });
  panel.querySelectorAll<HTMLButtonElement>("[data-arc-auto]").forEach((b) =>
    b.addEventListener("click", () => {
      const arch = b.dataset.arcAuto as Arch;
      const seg = state.seg[arch];
      if (!seg) return;
      // Solo cuentan los dientes de 6 a 6, que son los que suma el espacio necesario.
      const base: readonly number[] = arch === "upper" ? UPPER_TEETH : LOWER_TEETH;
      state.arcLength[arch] = archLength(seg.metrics.filter((m) => base.includes(m.fdi)), seg.up);
      renderPanel();
    }),
  );
  panel.querySelectorAll<HTMLButtonElement>("[data-arc]").forEach((b) =>
    b.addEventListener("click", () =>
      startPick({
        openLabel: "Clic a lo largo del arco · Enter para terminar",
        hint: "Empezá en mesial del primer molar de un lado y seguí por los puntos de contacto hasta el otro primer molar.",
        minPoints: 3,
        onDone: (pts) => {
          state.arcLength[b.dataset.arc as Arch] = polylineLength(pts);
          renderPanel();
        },
      }),
    ),
  );
}

function panelOclusion(): void {
  const panel = tabHosts.oclusion;
  const r = state.occlusion;
  panel.innerHTML = `
    <h2>Oclusión</h2>
    <p class="lead">Resalte (overjet) y sobremordida (overbite). Se necesitan ambas arcadas cargadas y en oclusión.</p>
    ${guideHtml("oclusion")}
    <button class="btn primary" id="occ">Medir</button>
    ${
      r
        ? `<div class="card"><div class="label">Resalte</div><div class="big">${r.overjet.toFixed(1)} mm</div></div>
           <div class="card"><div class="label">Sobremordida</div><div class="big">${r.overbite.toFixed(1)} mm</div>
           ${r.overbite < 0 ? '<span class="tag warn">Mordida abierta</span>' : ""}</div>`
        : ""
    }
    <p class="note">Valores habituales: 1–3 mm. El plano oclusal se define con el punto incisal medio y una cúspide de cada primer molar.</p>`;
  bindGuide(panel, "oclusion", renderPanel);
  $("#occ", panel).addEventListener("click", () => {
    if (!viewer.has("upper") || !viewer.has("lower")) {
      status("Para medir oclusión cargue las dos arcadas.");
      return;
    }
    if (state.show !== "both") setShow("both");
    startPick({
      labels: [
        "Borde incisal del incisivo central superior",
        "Borde incisal del incisivo central inferior",
        "Punto incisal medio (entre los centrales)",
        "Cúspide del primer molar derecho",
        "Cúspide del primer molar izquierdo",
      ],
      hints: [
        "Vista frontal o lateral: clic en el borde más bajo del central superior.",
        "Clic en el borde más alto del central inferior (el que toca o queda cerca del superior).",
        "Clic en el punto medio del borde incisal, justo entre los dos centrales.",
        "Clic en la punta de una cúspide del primer molar del lado derecho del paciente.",
        "Clic en la punta de una cúspide del primer molar del lado izquierdo.",
      ],
      onDone: ([upperEdge, lowerEdge, incisalMid, molarR, molarL]) => {
        try {
          state.occlusion = overjetOverbite({ upperEdge, lowerEdge, incisalMid, molarR, molarL, up: viewer.upInModelSpace() });
        } catch (e) {
          status(`No se pudo calcular: ${(e as Error).message}`);
        }
        renderPanel();
      },
    });
  });
}

const FORM_LABEL = { triangular: "Triangular", ovoide: "Ovoide", cuadrada: "Cuadrada" } as const;

function panelArcada(): void {
  const panel = tabHosts.arcada;
  const a = state.arch;
  panel.innerHTML = `
    <h2>Arcada</h2>
    <p class="lead">Forma de arcada y curva de Spee.</p>
    ${guideHtml("arcada")}
    <h3>Forma de arcada</h3>
    <button class="btn primary" id="arch">Medir forma</button>
    ${
      a
        ? `<div class="card"><div class="label">Forma (orientativa)</div><div class="big">${FORM_LABEL[a.form]}</div>
           <div class="sub">Intercanino ${mm(a.intercanine, 1)} · intermolar ${mm(a.intermolar, 1)}<br/>Profundidad ${mm(a.depth, 1)} · relación ${a.ratio.toFixed(2)}</div></div>`
        : ""
    }
    <h3>Curva de Spee</h3>
    <button class="btn primary" id="spee">Medir Spee</button>
    ${state.spee !== null ? `<div class="card"><div class="label">Profundidad</div><div class="big">${state.spee.toFixed(1)} mm</div></div>` : ""}
    <p class="note">Spee: marcá el borde incisal y las cúspides vestibulares hasta la cúspide distal del último molar (mínimo 3 puntos). La clasificación de forma usa umbrales orientativos configurables.</p>`;
  bindGuide(panel, "arcada", renderPanel);
  $("#arch", panel).addEventListener("click", () =>
    startPick({
      labels: ["Cúspide del canino derecho", "Cúspide del canino izquierdo", "Cúspide del primer molar derecho", "Cúspide del primer molar izquierdo", "Borde incisal medio"],
      hints: [
        "Clic en la punta de la cúspide del canino del lado derecho del paciente.",
        "Clic en la punta de la cúspide del canino del lado izquierdo.",
        "Clic en la cúspide mesiovestibular del primer molar derecho.",
        "Clic en la cúspide mesiovestibular del primer molar izquierdo.",
        "Clic en el punto medio del borde incisal, entre los dos centrales.",
      ],
      onDone: ([canineR, canineL, molarR, molarL, incisalMid]) => {
        try {
          state.arch = archForm({ canineR, canineL, molarR, molarL, incisalMid });
        } catch (e) {
          status(`No se pudo calcular: ${(e as Error).message}`);
        }
        renderPanel();
      },
    }),
  );
  $("#spee", panel).addEventListener("click", () =>
    startPick({
      openLabel: "Borde incisal → cúspides → molar distal · Enter para terminar",
      hint: "Marcá de adelante hacia atrás: borde incisal, cúspide del canino, premolares y molares, hasta la cúspide distal del último molar.",
      minPoints: 3,
      onDone: (pts) => {
        state.spee = speeDepth(pts);
        renderPanel();
      },
    }),
  );
}

// ---------- Acerca de ----------

$("#about").addEventListener("click", () => {
  const modal = document.createElement("div");
  modal.className = "modal";
  modal.innerHTML = `<div class="box"><img class="lockup" src="./logo-completo.png" alt="DoryCast"/>
    <p>Versión ${APP_VERSION}</p>
    <p><b>Creado por ${esc(AUTHOR)}</b>${CONTACT_EMAIL ? `<br/>${esc(CONTACT_EMAIL)}` : ""}</p>
    <p style="font-size:12px">Atajos de teclado: tocá <b>?</b> o F1.</p>
    ${updatesSupported() ? `<p style="font-size:12px"><button class="btn small" id="check-upd">Buscar actualizaciones</button><br/><span class="sub" id="upd-state"></span></p>` : ""}
    <p style="font-size:12px"><b>${DISCLAIMER_TITLE}.</b> ${DISCLAIMER_TEXT}</p>
    <button class="btn primary" id="close-about">Cerrar</button></div>`;
  modal.addEventListener("click", (e) => {
    if (e.target === modal || (e.target as HTMLElement).id === "close-about") modal.remove();
  });
  document.body.appendChild(modal);
  modal.querySelector<HTMLButtonElement>("#check-upd")?.addEventListener("click", async (ev) => {
    const btn = ev.currentTarget as HTMLButtonElement;
    const out = modal.querySelector<HTMLElement>("#upd-state")!;
    btn.disabled = true;
    out.textContent = "Buscando…";
    const r = await checkForUpdate();
    btn.disabled = false;
    if (r.kind === "available") {
      modal.remove();
      showUpdateDialog(r.info, APP_VERSION);
    } else out.textContent = r.kind === "none" ? "Tenés la última versión." : updateErrorText(r.message);
  });
});

// Al abrir (solo escritorio): si hay una versión nueva se ofrece, sin molestar si no hay internet.
if (updatesSupported()) {
  window.setTimeout(async () => {
    const r = await checkForUpdate();
    if (r.kind === "available") showUpdateDialog(r.info, APP_VERSION);
  }, 8000);
}

// Ejemplo del punto medio exportado para etapas futuras (evita código muerto en el bundle).
void midpoint;
void APP_NAME;

renderPanel();
layout.toolChanged(state.tool);

// ---------- Aviso inicial (una sola vez por computadora) ----------

function showDisclaimerOnce(): void {
  try {
    if (localStorage.getItem(DISCLAIMER_KEY)) return;
  } catch {
    // Sin almacenamiento: se muestra igual.
  }
  const modal = document.createElement("div");
  modal.className = "modal";
  modal.innerHTML = `<div class="box"><img src="./icono.png" alt=""/><h1>${DISCLAIMER_TITLE}</h1>
    <p>${DISCLAIMER_TEXT}</p>
    <button class="btn primary" id="accept-disclaimer">Entendido</button></div>`;
  $("#accept-disclaimer", modal).addEventListener("click", () => {
    try {
      localStorage.setItem(DISCLAIMER_KEY, "1");
    } catch {
      // se ignora
    }
    modal.remove();
    showWelcomeOnce();
  });
  document.body.appendChild(modal);
}

/** La configuración inicial (tema y forma de las herramientas) se pide una sola vez, después del aviso. */
function showWelcomeOnce(): void {
  if (welcomeDone()) return;
  showWelcome(layout, syncLayoutMenu);
}

showDisclaimerOnce();
if (!document.querySelector(".modal")) showWelcomeOnce();


// ---------- «Qué se ve» (ojo junto a Arcadas) ----------

function elementRows(): { id: string; label: string; group: string; on: boolean; set: (v: boolean) => void }[] {
  const rows: { id: string; label: string; group: string; on: boolean; set: (v: boolean) => void }[] = [];
  const name: Record<Arch, string> = { upper: "Superior", lower: "Inferior" };
  for (const a of ["upper", "lower"] as Arch[]) {
    if (!viewer.has(a)) continue;
    const shown = (): boolean => state.show === "both" || state.show === a;
    rows.push({ id: `m-${a}`, group: name[a], label: "Modelo", on: shown() && !pickHidden.has(a), set: () => toggleShow(a) });
    if (state.seg[a]) {
      rows.push({ id: `c-${a}`, group: name[a], label: "Colores del segmentado", on: elems.colors[a], set: (v) => (elems.colors[a] = v) });
      rows.push({ id: `n-${a}`, group: name[a], label: "Números de los dientes", on: elems.numbers[a], set: (v) => (elems.numbers[a] = v) });
    }
  }
  rows.push({ id: "pts", group: "Generales", label: "Puntos marcados", on: elems.markers, set: (v) => (elems.markers = v) });
  if (!!cbct.vol || cbct.rootsShown()) rows.push({ id: "roots", group: "Generales", label: "Raíces estimadas (3D)", on: cbct.rootsShown(), set: (v) => cbct.setRootsShown(v) });
  return rows;
}

function renderElements(): void {
  const pop = document.querySelector<HTMLElement>("#elems-pop")!;
  const rows = elementRows();
  let html = `<div class="ep-title">Qué se ve</div>`;
  let group = "";
  for (const r of rows) {
    if (r.group !== group) { group = r.group; html += `<div class="ep-group">${group}</div>`; }
    html += `<label class="ep-row"><input type="checkbox" data-el="${r.id}" ${r.on ? "checked" : ""}/><span>${r.label}</span></label>`;
  }
  html += `<div class="ep-foot"><button class="btn small" id="ep-all">Mostrar todo</button><button class="btn small" id="ep-none">Dejar solo el modelo</button></div>`;
  pop.innerHTML = rows.length ? html : `<div class="ep-title">Qué se ve</div><p class="sub" style="margin:6px 8px">Todavía no hay nada para elegir: abrí un modelo.</p>`;
  pop.querySelectorAll<HTMLInputElement>("[data-el]").forEach((inp) => inp.addEventListener("change", () => {
    const r = rows.find((x) => x.id === inp.dataset.el);
    if (!r) return;
    r.set(inp.checked);
    applyVisibility();
    renderElements();
  }));
  const bulk = (v: boolean): void => {
    for (const r of rows) if (r.id !== `m-upper` && r.id !== `m-lower`) r.set(v);
    applyVisibility();
    renderElements();
  };
  pop.querySelector("#ep-all")?.addEventListener("click", () => bulk(true));
  pop.querySelector("#ep-none")?.addEventListener("click", () => bulk(false));
}

(() => {
  const btn = document.querySelector<HTMLButtonElement>("#elems-btn")!;
  const pop = document.querySelector<HTMLElement>("#elems-pop")!;
  const close = (): void => { pop.hidden = true; btn.setAttribute("aria-expanded", "false"); btn.classList.remove("sel"); };
  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    if (!pop.hidden) return close();
    renderElements();
    pop.hidden = false;
    btn.setAttribute("aria-expanded", "true");
    btn.classList.add("sel");
  });
  document.addEventListener("pointerdown", (e) => { if (!pop.hidden && !pop.contains(e.target as Node) && e.target !== btn && !btn.contains(e.target as Node)) close(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !pop.hidden) close(); });
})();
