<p align="center">
  <img src="assets/logo-completo.png" alt="DoryCast — 3D Orthodontic Diagnostics" width="280">
</p>

<p align="center">
  Planificación de ortodoncia 3D para Windows, liviana y con una interfaz minimalista.<br>
  Trabaja con modelos <b>.STL / .PLY</b> (escáner intraoral o escaneo de yesos).
</p>

<p align="center">
  <img alt="Plataforma" src="https://img.shields.io/badge/plataforma-Windows%2010%2F11-0561FD">
  <img alt="Tauri 2" src="https://img.shields.io/badge/Tauri-2-03205E">
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-three.js-FEC605">
  <img alt="Versión" src="https://img.shields.io/badge/versi%C3%B3n-0.1.0-B0B0B0">
</p>

<p align="center">
  <img src="assets/capturas/segmentacion.png" alt="Segmentación de dientes con colores y números FDI" width="880">
</p>

> **Privacidad:** todo se procesa en tu computadora. Los modelos del paciente no se envían a ningún lado.

_Creado por Andrés Londero._

---

## Qué hace

- **Carga de modelos** STL/PLY arrastrando y soltando, con vistas estándar y corrección de la orientación del caso.
- **Segmentación de dientes** semiautomática: un clic por diente, colores y numeración FDI, con **retoque manual con pincel**.
- **Anchos mesiodistales automáticos** que alimentan el análisis de Bolton y el espacio disponible.
- **Análisis de Bolton** (anterior y total), con anchos escritos, medidos o tomados de la segmentación.
- **Espacio** disponible / necesario por arcada.
- **Resalte y sobremordida**, **forma de arcada** y **curva de Spee**.
- **Setup de alineadores**: 6 movimientos por diente, etapas, IPR, ataches y bite ramps.
- **Interfaz cómoda**: modo claro y oscuro, pantalla completa, herramientas en barra fija, cajón o burbuja flotante, y guías «Cómo se hace» que se pueden ocultar.

## Capturas

> Las capturas usan la arcada sintética de ejemplo (`samples/`), no un escaneo real.

| Segmentación y anchos | Análisis de Bolton |
|:---:|:---:|
| <img src="assets/capturas/segmentacion.png" alt="Segmentación" width="440"> | <img src="assets/capturas/bolton.png" alt="Bolton" width="440"> |

| Espacio disponible | Setup de alineadores |
|:---:|:---:|
| <img src="assets/capturas/espacio.png" alt="Espacio" width="440"> | <img src="assets/capturas/setup.png" alt="Setup" width="440"> |

| Pantalla de inicio | Modo oscuro |
|:---:|:---:|
| <img src="assets/capturas/inicio.png" alt="Inicio" width="440"> | <img src="assets/capturas/modo-oscuro.png" alt="Modo oscuro" width="440"> |

## Estado (Etapas 1 a 4)

| Función | Estado |
|---|---|
| Carga de modelos STL/PLY (arrastrar y soltar), vistas, orientación del caso | ✅ |
| Medición de distancias sobre el modelo | ✅ |
| Análisis de Bolton (anterior y total) con anchos escritos o medidos | ✅ |
| Espacio disponible / necesario por arcada | ✅ |
| Resalte (overjet) y sobremordida (overbite) | ✅ |
| Forma de arcada (orientativa) y curva de Spee | ✅ |
| Segmentación de dientes (semiautomática, con colores y números FDI) y anchos mesiodistales automáticos → Bolton y Espacio | ✅ Etapa 2 (validada con arcadas sintéticas; falta probar con escaneos reales) |
| Retoque manual de la segmentación (pincel), modo oscuro, pantalla completa, cajón y burbuja flotante de herramientas, guías ocultables | ✅ Etapa 2b |
| Setup de alineadores: mover dientes (6 movimientos), etapas, IPR, ataches y bite ramps | ✅ Etapas 3–4 (primera versión; probado solo con arcadas sintéticas, ver [`docs/ETAPA3.md`](docs/ETAPA3.md)) |
| Exportación para impresión (base, ahuecado, etiquetado) | ⏳ Etapa 5 |
| Articulador virtual y mapa de contactos | ⏳ Etapa 6 |
| Cementado indirecto (brackets, guías) | ⏳ Etapa 7 |
| CBCT y microtornillos | ⏳ Etapa 8 |

Detalle completo en [`docs/ROADMAP.md`](docs/ROADMAP.md).

## Tecnología

- **[Tauri 2](https://tauri.app/)** (Rust + WebView2): ejecutable chico, instalador NSIS en español.
- **TypeScript + [Vite](https://vitejs.dev/)** en el frontend.
- **[three.js](https://threejs.org/)** + **three-mesh-bvh** para el visor 3D.
- **[Vitest](https://vitest.dev/)** para las pruebas.

## Compilar en GitHub (instalador para Windows)

1. Crear un repositorio y subir **`dc.zip`** a la raíz (rama `main`).
2. El workflow **Compilar DoryCast** descomprime el zip, sube los archivos al repo, borra `dc.zip`,
   corre las pruebas y compila.
3. Descargar el instalador `DoryCast_0.1.0_x64-setup.exe` desde **Actions → la ejecución → Artifacts →
   DoryCast-instalador**.

También se puede lanzar a mano desde Actions → *Compilar DoryCast* → *Run workflow*.

## Desarrollo local

Requisitos: Node 20+, Rust estable y WebView2 (ya viene en Windows 10/11).

```bash
npm install
npm test
npm run tauri dev      # app de escritorio
npm run tauri build    # instalador
```

Para probar solo el frontend en el navegador: `npm run dev` (puerto 1420).

Más información para continuar el desarrollo: [`CLAUDE.md`](CLAUDE.md) y [`docs/`](docs/).

## Documentación

| Documento | Contenido |
|---|---|
| [`docs/ROADMAP.md`](docs/ROADMAP.md) | Etapas planificadas |
| [`docs/ARQUITECTURA.md`](docs/ARQUITECTURA.md) | Cómo está organizado el código |
| [`docs/ETAPA1.md`](docs/ETAPA1.md) | Base, visor, mediciones, Bolton |
| [`docs/ETAPA2.md`](docs/ETAPA2.md) | Segmentación de dientes |
| [`docs/ETAPA3.md`](docs/ETAPA3.md) | Setup de alineadores |

## Aviso

**DoryCast es software gratuito y de uso libre, sin respaldo médico.** No es un producto médico ni
tiene aprobación o certificación de ninguna autoridad sanitaria. Los resultados pueden contener
errores y deben ser verificados siempre por un profesional. El uso es bajo responsabilidad de quien
lo utiliza; el autor no se responsabiliza por decisiones clínicas ni por daños derivados de su uso.
No se vende: el autor lo comparte para que lo use quien quiera.

El texto se muestra en el programa (aviso al primer inicio y en "Acerca de") y vive en `src/about.ts`.
