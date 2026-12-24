# Hoja de ruta de DoryCast

El pedido original abarca un programa muy grande. Se construye por etapas, cada una usable por sí
sola y documentada en el zip. Cada función del pedido está asignada a una etapa.

| Etapa | Contenido | Estado |
|---|---|---|
| 1 | Base: Tauri + visor 3D, STL/PLY, medición manual, Bolton, espacio, resalte, sobremordida, forma de arcada, Spee, instalador y CI | ✅ Hecha |
| 2 | **Segmentación de dientes**: semiautomática (semillas + curvatura/watershed), numeración FDI, ejes y anchos mesiodistales automáticos → Bolton y espacio **automáticos**. Opción de IA (modelo ONNX descargable aparte para no engordar el instalador) | ✅ semiautomática (ver `ETAPA2.md`); retoque manual con pincel hecho (2b); la IA queda pendiente |
| 3 | **Setup**: mover dientes individualmente (torque, angulación, extrusión/intrusión, rotación), detección de colisiones, deshacer/rehacer, comparación antes/después | ✅ con controles numéricos (ver `ETAPA3.md`); gizmo 3D hecho (falta probarlo en uso real) |
| 4 | **Secuenciación por etapas**, **IPR automático**, **ataches** y **bite ramps** | ✅ básico (ver `ETAPA3.md`); límites y reglas editables; falta la biblioteca personalizable de formas de ataches |
| 5 | **Exportación para impresión 3D**: modelos con base/zocalado, ahuecado, etiquetado, STL por etapa | ✅ (ver `ETAPA5.md`) |
| 6 | **Articulador virtual**: movimientos mandibulares y mapa de contactos oclusales | ✅ (ver `ETAPA6.md`) |
| 7 | **Cementado indirecto**: posicionamiento virtual de brackets (librería de marcas) y guías de transferencia imprimibles | ✅ primera versión (brackets genéricos) |
| 8 | **CBCT** (DICOM): superposición con los modelos, planificación de microtornillos/TADs (sin segmentar raíces ni guía quirúrgica) | ✅ primera versión (ver `ETAPA8.md`) |
| 9 | Pulido: ~~guardar/abrir caso (`.dory`)~~ (hecho en la Etapa 3), informe en PDF, atajos, rendimiento con modelos pesados | ✅ primera versión (ver `ETAPA9.md`) |
| 10 | Seguimiento: superposición de escaneos de dos fechas (plan de 8 etapas, etapa 1) | ✅ primera versión (ver `ETAPA10.md`) |
| 11 | Guía quirúrgica para microtornillos (plan de 8 etapas, etapa 2) | ✅ primera versión (ver `ETAPA11.md`) |
| 12 | Flujo guiado, Andrews y ejes dentarios (plan de 8 etapas, etapa 3) | ✅ primera versión (ver `ETAPA12.md`) |
| 13 | Pónticos y guía de corticotomía (plan de 8 etapas, etapa 4) | ✅ primera versión (ver `ETAPA13.md`) |
| 14 | Exportación de alineadores (plan de 8 etapas, etapa 5) | ✅ primera versión (ver `ETAPA14.md`) |
| 15 | Cortes panorámico y rotativo del CBCT (plan de 8 etapas, etapa 6) | ✅ primera versión (ver `ETAPA15.md`) |
| 16 | Segmentación automática de dientes (plan de 8 etapas, etapa 7) | ✅ primera versión (ver `ETAPA16.md`) |
| 17 | Línea de tiempo del caso (plan de 8 etapas, etapa 8) | ✅ (ver `ETAPA17.md`) |

## Mapa del pedido original

- *Análisis de modelos 3D* (Bolton, espacio, Spee, resalte, sobremordida, forma de arcada):
  Etapa 1 manual → Etapa 2 semiautomática (anchos y largo de arco desde la segmentación).
- *Articulador virtual y mapa de contactos*: Etapa 6.
- *Setup para alineadores* (segmentación, movimiento, secuenciación, IPR, ataches, bite ramps,
  exportación con base/ahuecado/etiquetado): Etapas 2 a 5.
- *Cementado indirecto (IDB)*: Etapa 7.
- *Microtornillos / CBCT*: Etapa 8.
- *Diseño de aparatología* (bases, férulas, retenedores): Etapas 5 y 7 (se reutiliza la exportación y
  el diseño de guías).

## Decisiones de diseño para las próximas etapas

- Lo pesado (segmentación, colisiones, mallas booleanas, exportación) irá en **Rust** como comandos de
  Tauri, para mantener el programa liviano y rápido.
- La IA de segmentación, si se incluye, se descarga aparte (no va en el instalador).
- La interfaz sigue siendo minimalista: cada etapa suma un ícono en el riel izquierdo (los futuros ya
  aparecen deshabilitados bajo "Pronto"). Cualquier cambio de aspecto se consulta antes.
