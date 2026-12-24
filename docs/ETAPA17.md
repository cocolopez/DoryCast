# Etapa 17 — Línea de tiempo del caso (plan de 8, etapa 8)

## Qué se agregó
- Sección **«Línea de tiempo del caso»** arriba del panel Seguimiento (no se agregó nada al menú lateral). Citas con fecha, tipo (control, ataches, entrega, cambio de alineador, estudio, retiro/contención, otra), etapa opcional y nota; casilla «Hecha», «Editar», «Quitar». Resumen: próxima cita (con «en N días»), atrasadas.
- **Armar calendario de cambios**: entrega (etapa 1) en la fecha elegida y un cambio cada N días (por defecto 14; cantidad de etapas tomada del setup). Al volver a armarlo se reemplazan solo las citas automáticas pendientes; las hechas y las cargadas a mano se conservan.
- **Guardar calendario (.ics)** con las citas pendientes (eventos de todo el día) para el calendario del teléfono o de la PC.
- Se guarda en el `.dory` (`timeline`) y va al PDF («Línea de tiempo del caso»: resumen + tabla).

## Archivos y pruebas
`src/analysis/timeline.ts` (pura: fechas, orden, limpieza, resumen, calendario, .ics, filas del informe), `src/ui/timelinePanel.ts`, cableado en `src/main.ts`, `src/ui/setupPanel.ts` (`maxStages`), `src/report/caseReport.ts`, `src/ui/guide.ts`, `src/style.css` (`.tl-*`). `tests/timeline.test.ts` (7). Total del proyecto: 361.

## Límites (van a `PENDIENTES.md`)
- Las citas son solo un registro: no hay avisos ni notificaciones (el .ics se importa en el calendario del dispositivo).
- Fechas sin hora; sin sincronización con otros dispositivos.
- Sin vínculo automático entre una cita y el escaneo de seguimiento de esa fecha.
