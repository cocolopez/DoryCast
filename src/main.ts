// DoryCast - interfaz principal (Etapa 1).
//
// Estructura: barra superior · riel de herramientas · panel contextual · visor 3D.
// Todo el estado vive en el objeto `state`; los paneles se redibujan al cambiar
// de herramienta y los resultados se actualizan en el lugar al editar valores.

import "./style.css";
import { Viewer } from "./viewer";
import type { ViewName } from "./viewer";
import { guessArch, parseModel } from "./loaders";
import type { Arch } from "./loaders";
import { Vec3, dist } from "./analysis/vec";
import {
  LOWER_TEETH,
  UPPER_TEETH,
  Widths,
  computeBolton,
  spaceAnalysis,
  BoltonResult,
} from "./analysis/bolton";
import { archForm, midpoint, speeDepth } from "./analysis/arch";
import { overjetOverbite } from "./analysis/occlusion";
import { polylineLength } from "./analysis/vec";
import {
  APP_NAME,
  APP_VERSION,
  AUTHOR,
  CONTACT_EMAIL,
  DISCLAIMER_KEY,
  DISCLAIMER_TEXT,
  DISCLAIMER_TITLE,
} from "./about";

// ---------- estado ----------

type Tool = "modelos" | "medir" | "bolton" | "espacio" | "oclusion" | "arcada";

interface ModelInfo {
  name: string;
  triangles: number;
}

const state = {
  tool: "modelos" as Tool,
  models: {} as Partial<Record<Arch, ModelInfo>>,
  widths: {} as Widths,
  arcLength: {} as Partial<Record<Arch, number>>,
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

// ---------- íconos (trazo simple, minimalista) ----------

const ICONS: Record<string, string> = {
  modelos: "M12 3 3 8v8l9 5 9-5V8z M3 8l9 5 9-5 M12 13v8",
  medir: "M3 17 17 3l4 4L7 21z M8 12l2 2 M11 9l2 2 M14 6l2 2",
  bolton: "M5 20V10 M12 20V4 M19 20v-7",
  espacio: "M4 20C4 7 20 7 20 20 M8 20v-3 M12 20v-4 M16 20v-3",
  oclusion: "M5 4h14v6H5z M5 14h14v6H5z M12 10v4",
  arcada: "M3 19C3 5 21 5 21 19",
  setup: "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z M12 2v3 M12 19v3 M2 12h3 M19 12h3",
  cementado: "M4 8h16v8H4z M9 8v8 M15 8v8",
  tornillo: "M12 3v14 M9 6h6 M9 9h6 M9 12h6 M12 17l-2 4h4z",
  articulador: "M4 9c4-4 12-4 16 0 M4 15c4 4 12 4 16 0",
};
const icon = (name: string): string => `<svg viewBox="0 0 24 24"><path d="${ICONS[name]}"/></svg>`;

// ---------- estructura base ----------

const TOOLS: { id: Tool; label: string; icon: string }[] = [
  { id: "modelos", label: "Modelos", icon: "modelos" },
  { id: "medir", label: "Medir", icon: "medir" },
  { id: "bolton", label: "Bolton", icon: "bolton" },
  { id: "espacio", label: "Espacio", icon: "espacio" },
  { id: "oclusion", label: "Oclusión", icon: "oclusion" },
  { id: "arcada", label: "Arcada", icon: "arcada" },
];
const SOON = [
  { label: "Setup", icon: "setup" },
  { label: "Cementado", icon: "cementado" },
  { label: "Micro-tornillos", icon: "tornillo" },
  { label: "Articulador", icon: "articulador" },
];

$("#app").innerHTML = `
  <header class="topbar">
    <div class="brand"><img src="./icono.png" alt=""/><span><span class="dory">Dory</span><span class="cast">Cast</span></span></div>
    <div class="spacer"></div>
    <button class="btn" id="open-upper">Abrir superior</button>
    <button class="btn" id="open-lower">Abrir inferior</button>
    <button class="btn" id="about">Acerca de</button>
    <input type="file" id="file" accept=".stl,.ply" hidden />
  </header>
  <div class="body">
    <nav class="rail">
      ${TOOLS.map((t) => `<button data-tool="${t.id}" title="${t.label}">${icon(t.icon)}<span>${t.label}</span></button>`).join("")}
      <div class="sep">Pronto</div>
      ${SOON.map((t) => `<button disabled title="${t.label} (próxima etapa)">${icon(t.icon)}<span>${t.label}</span></button>`).join("")}
    </nav>
    <aside class="panel" id="panel"></aside>
    <main class="stage" id="stage">
      <div id="viewport"></div>
      <div class="empty-hint" id="empty"><img src="./icono.png" alt=""/><b>Abrí un modelo para empezar</b><span>Arrastrá un archivo .STL o .PLY, o usá los botones de arriba</span></div>
      <div class="pickbar" id="pickbar"><span class="dot"></span><span id="pick-text"></span><button class="btn small" id="pick-done" hidden>Terminar</button><button class="btn small" id="pick-cancel">Cancelar</button></div>
      <div class="views">${(
        [
          ["frontal", "Frontal"],
          ["derecha", "Derecha"],
          ["izquierda", "Izquierda"],
          ["oclusalSup", "Superior"],
          ["oclusalInf", "Inferior"],
        ] as [ViewName, string][]
      )
        .map(([v, l]) => `<button data-view="${v}">${l}</button>`)
        .join("")}</div>
    </main>
  </div>
  <footer class="statusbar"><span id="status">Listo</span></footer>
`;

const viewer = new Viewer($("#viewport"));
const status = (msg: string): void => {
  $("#status").textContent = msg;
};

// ---------- selección de puntos ----------

interface PickOptions {
  /** Etiquetas de cada punto (modo fijo). */
  labels?: string[];
  /** Modo abierto: se marcan puntos hasta pulsar Terminar/Enter. */
  openLabel?: string;
  minPoints?: number;
  onDone: (points: Vec3[]) => void;
}

let pick: (PickOptions & { points: Vec3[] }) | null = null;

function updatePickBar(): void {
  const bar = $("#pickbar");
  if (!pick) {
    bar.classList.remove("on");
    return;
  }
  bar.classList.add("on");
  const n = pick.points.length;
  if (pick.labels) $("#pick-text").textContent = `Marque: ${pick.labels[n]} (${n + 1}/${pick.labels.length})`;
  else $("#pick-text").textContent = `${pick.openLabel} · ${n} punto${n === 1 ? "" : "s"}`;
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
  pick = null;
  viewer.setPicking(false);
  viewer.clearMarkers();
  updatePickBar();
}

$("#pick-cancel").addEventListener("click", cancelPick);
$("#pick-done").addEventListener("click", () => {
  if (pick && pick.points.length >= (pick.minPoints ?? 2)) finishPick();
});
window.addEventListener("keydown", (e) => {
  if (e.key === "Escape") cancelPick();
  if (e.key === "Enter" && pick && !pick.labels && pick.points.length >= (pick.minPoints ?? 2)) finishPick();
});

// ---------- carga de modelos ----------

async function openFile(file: File, forced?: Arch): Promise<void> {
  try {
    status(`Abriendo ${file.name}…`);
    const model = parseModel(await file.arrayBuffer(), file.name);
    const arch = forced ?? guessArch(file.name, viewer.has("upper"), viewer.has("lower"));
    viewer.setModel(arch, model.geometry, model.hasColors);
    state.models[arch] = { name: file.name, triangles: Math.round(model.triangles) };
    $("#empty").style.display = "none";
    status(`${arch === "upper" ? "Superior" : "Inferior"}: ${file.name} · ${Math.round(model.triangles).toLocaleString("es-AR")} triángulos`);
    if (state.tool === "modelos") renderPanel();
  } catch (err) {
    status(`No se pudo abrir: ${(err as Error).message}`);
  }
}

let pendingArch: Arch | undefined;
const fileInput = $<HTMLInputElement>("#file");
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

// ---------- vistas y navegación ----------

document.querySelectorAll<HTMLButtonElement>("[data-view]").forEach((b) =>
  b.addEventListener("click", () => viewer.setView(b.dataset.view as ViewName)),
);
document.querySelectorAll<HTMLButtonElement>("[data-tool]").forEach((b) =>
  b.addEventListener("click", () => {
    cancelPick();
    state.tool = b.dataset.tool as Tool;
    renderPanel();
  }),
);

// ---------- paneles ----------

const panel = $("#panel");

function renderPanel(): void {
  document.querySelectorAll<HTMLButtonElement>("[data-tool]").forEach((b) => b.classList.toggle("active", b.dataset.tool === state.tool));
  switch (state.tool) {
    case "modelos":
      return panelModelos();
    case "medir":
      return panelMedir();
    case "bolton":
      return panelBolton();
    case "espacio":
      return panelEspacio();
    case "oclusion":
      return panelOclusion();
    case "arcada":
      return panelArcada();
  }
}

function panelModelos(): void {
  const archRow = (arch: Arch, label: string): string => {
    const m = state.models[arch];
    return `
      <div class="row">
        <div class="grow"><div class="name"><b>${label}</b></div>
          <div class="sub">${m ? `${esc(m.name)} · ${m.triangles.toLocaleString("es-AR")} tri.` : "Sin cargar"}</div></div>
        ${m ? `<input type="checkbox" data-vis="${arch}" checked title="Mostrar/ocultar"/>` : ""}
        <button class="btn small" data-open="${arch}">${m ? "Cambiar" : "Abrir"}</button>
        ${m ? `<button class="btn small danger" data-remove="${arch}">Quitar</button>` : ""}
      </div>`;
  };
  const o = viewer.getOrientation();
  panel.innerHTML = `
    <h2>Modelos</h2>
    <p class="lead">Cargá los escaneos de ambas arcadas (.STL o .PLY). Se procesan solo en esta computadora.</p>
    ${archRow("upper", "Arcada superior")}
    ${archRow("lower", "Arcada inferior")}
    <h3>Orientación del caso</h3>
    <div class="row"><span class="grow sub">Eje vertical del archivo</span>
      <select id="up-axis"><option value="Z" ${o.upAxis === "Z" ? "selected" : ""}>Z</option><option value="Y" ${o.upAxis === "Y" ? "selected" : ""}>Y</option></select></div>
    <div class="row"><label class="grow sub" for="flip">Invertir arriba/abajo</label><input type="checkbox" id="flip" ${o.flip ? "checked" : ""}/></div>
    <p class="note">La superior debe verse arriba en la vista frontal. Las medidas se asumen en milímetros (los archivos STL/PLY no guardan unidades).</p>`;
  panel.querySelectorAll<HTMLButtonElement>("[data-open]").forEach((b) => b.addEventListener("click", () => askFile(b.dataset.open as Arch)));
  panel.querySelectorAll<HTMLInputElement>("[data-vis]").forEach((c) =>
    c.addEventListener("change", () => viewer.setVisible(c.dataset.vis as Arch, c.checked)),
  );
  panel.querySelectorAll<HTMLButtonElement>("[data-remove]").forEach((b) =>
    b.addEventListener("click", () => {
      const arch = b.dataset.remove as Arch;
      viewer.removeModel(arch);
      delete state.models[arch];
      if (!viewer.has("upper") && !viewer.has("lower")) $("#empty").style.display = "flex";
      renderPanel();
    }),
  );
  const applyOrientation = (): void =>
    viewer.setOrientation({ upAxis: $<HTMLSelectElement>("#up-axis").value as "Z" | "Y", flip: $<HTMLInputElement>("#flip").checked });
  $("#up-axis").addEventListener("change", () => {
    applyOrientation();
    viewer.setView("frontal");
  });
  $("#flip").addEventListener("change", () => {
    applyOrientation();
    viewer.setView("frontal");
  });
}

function panelMedir(): void {
  panel.innerHTML = `
    <h2>Medir</h2>
    <p class="lead">Distancia entre dos puntos sobre el modelo.</p>
    <button class="btn primary" id="measure">Nueva medida</button>
    <h3>Medidas</h3>
    <div id="dist-list">${state.distances.map((d, i) => `<div class="row"><span class="grow">#${i + 1}</span><b>${mm(d)}</b></div>`).join("") || '<p class="sub">Todavía no hay medidas.</p>'}</div>
    ${state.distances.length ? '<button class="btn small" id="clear-d">Borrar medidas</button>' : ""}`;
  $("#measure").addEventListener("click", () =>
    startPick({
      labels: ["Primer punto", "Segundo punto"],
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
  panel.innerHTML = `
    <h2>Bolton</h2>
    <p class="lead">Ancho mesiodistal de cada diente (mm). Escribilo, o usá ⌖ y marcá mesial y distal sobre el modelo.</p>
    <h3>Superior</h3>${toothInputs(UPPER_TEETH)}
    <h3>Inferior</h3>${toothInputs(LOWER_TEETH)}
    <h3>Resultado</h3><div id="bolton-res">${boltonResultsHtml()}</div>
    <p class="note">Referencias: anterior 77,2 ± 1,65 % · total 91,3 ± 1,91 %. El exceso en mm se calcula respecto de la media.</p>`;
  panel.querySelectorAll<HTMLInputElement>("[data-tooth]").forEach((inp) =>
    inp.addEventListener("input", () => {
      const v = parseFloat(inp.value.replace(",", "."));
      state.widths[Number(inp.dataset.tooth)] = Number.isFinite(v) && v > 0 ? v : undefined;
      $("#bolton-res").innerHTML = boltonResultsHtml();
    }),
  );
  panel.querySelectorAll<HTMLButtonElement>("[data-measure]").forEach((b) =>
    b.addEventListener("click", () => {
      const tooth = Number(b.dataset.measure);
      startPick({
        labels: [`Mesial del ${tooth}`, `Distal del ${tooth}`],
        onDone: ([a, c]) => {
          state.widths[tooth] = Math.round(dist(a, c) * 100) / 100;
          panelBolton();
        },
      });
    }),
  );
}

function panelEspacio(): void {
  const row = (arch: Arch, label: string, teeth: readonly number[]): string => {
    const len = state.arcLength[arch];
    const res = len !== undefined ? spaceAnalysis(len, state.widths, teeth) : null;
    let result = '<p class="sub">Todavía sin medir.</p>';
    if (len !== undefined && !res) result = `<p class="sub">Largo del arco: ${mm(len)} · completá los anchos en Bolton.</p>`;
    if (res) {
      const tag = res.discrepancy < 0 ? `<span class="tag warn">Apiñamiento</span>` : `<span class="tag ok">Espacio sobrante</span>`;
      result = `<div class="card"><div class="label">Discrepancia</div><div class="big">${res.discrepancy.toFixed(1)} mm</div>
        <div class="sub">Disponible ${mm(res.available, 1)} · necesario ${mm(res.needed, 1)}</div><div style="margin-top:6px">${tag}</div></div>`;
    }
    return `<h3>${label}</h3><button class="btn" data-arc="${arch}">Medir largo del arco</button>${result}`;
  };
  panel.innerHTML = `
    <h2>Espacio</h2>
    <p class="lead">Espacio disponible frente al necesario. Marcá puntos a lo largo del arco, de mesial del 6 a mesial del 6, pasando por los puntos de contacto.</p>
    ${row("upper", "Superior", UPPER_TEETH)}${row("lower", "Inferior", LOWER_TEETH)}
    <p class="note">El espacio necesario usa los 12 anchos cargados en Bolton. Negativo = falta lugar.</p>`;
  panel.querySelectorAll<HTMLButtonElement>("[data-arc]").forEach((b) =>
    b.addEventListener("click", () =>
      startPick({
        openLabel: "Clic a lo largo del arco · Enter para terminar",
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
  const r = state.occlusion;
  panel.innerHTML = `
    <h2>Oclusión</h2>
    <p class="lead">Resalte (overjet) y sobremordida (overbite). Se necesitan ambas arcadas cargadas y en oclusión.</p>
    <button class="btn primary" id="occ">Medir</button>
    ${
      r
        ? `<div class="card"><div class="label">Resalte</div><div class="big">${r.overjet.toFixed(1)} mm</div></div>
           <div class="card"><div class="label">Sobremordida</div><div class="big">${r.overbite.toFixed(1)} mm</div>
           ${r.overbite < 0 ? '<span class="tag warn">Mordida abierta</span>' : ""}</div>`
        : ""
    }
    <p class="note">Valores habituales: 1–3 mm. El plano oclusal se define con el punto incisal medio y una cúspide de cada primer molar.</p>`;
  $("#occ").addEventListener("click", () => {
    if (!viewer.has("upper") || !viewer.has("lower")) {
      status("Para medir oclusión cargue las dos arcadas.");
      return;
    }
    startPick({
      labels: [
        "Borde incisal del incisivo central superior",
        "Borde incisal del incisivo central inferior",
        "Punto incisal medio (entre los centrales)",
        "Cúspide del primer molar derecho",
        "Cúspide del primer molar izquierdo",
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
  const a = state.arch;
  panel.innerHTML = `
    <h2>Arcada</h2>
    <p class="lead">Forma de arcada y curva de Spee.</p>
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
  $("#arch").addEventListener("click", () =>
    startPick({
      labels: ["Cúspide del canino derecho", "Cúspide del canino izquierdo", "Cúspide del primer molar derecho", "Cúspide del primer molar izquierdo", "Borde incisal medio"],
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
  $("#spee").addEventListener("click", () =>
    startPick({
      openLabel: "Borde incisal → cúspides → molar distal · Enter para terminar",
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
    <p style="font-size:12px"><b>${DISCLAIMER_TITLE}.</b> ${DISCLAIMER_TEXT}</p>
    <button class="btn primary" id="close-about">Cerrar</button></div>`;
  modal.addEventListener("click", (e) => {
    if (e.target === modal || (e.target as HTMLElement).id === "close-about") modal.remove();
  });
  document.body.appendChild(modal);
});

// Ejemplo del punto medio exportado para etapas futuras (evita código muerto en el bundle).
void midpoint;
void APP_NAME;

renderPanel();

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
  });
  document.body.appendChild(modal);
}
showDisclaimerOnce();
