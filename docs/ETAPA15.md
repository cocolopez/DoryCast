# Etapa 15 — Cortes panorámico y rotativo del CBCT (plan de 8, etapa 6)

## Qué se agregó
- **Sección «Cortes especiales» en el panel CBCT** (aparece cuando hay un CBCT cargado; no se agregó nada al menú lateral).
  - **Panorámico:** se marcan puntos sobre el corte axial (con deslizador para elegir el corte) y se obtiene la imagen desplegada a lo largo de la curva suave (Catmull-Rom) que pasa por ellos. «Usar la arcada» arma la curva con los centros de los dientes segmentados (necesita modelos segmentados y el CBCT registrado).
  - **Rotativo:** 2 puntos en el axial: el 1.º es el eje (vertical) y el 2.º marca la dirección de 0°; el deslizador «Giro» (0–180°) rota el plano vertical alrededor del eje.
  - **Espesor ajustable** de 1 a 30 mm (10 mm por defecto): promedio de los HU a lo largo de la normal del corte.
  - «Pantalla completa y medir» (regla de 2 puntos en mm; con mouse o dedo) y «Guardar PNG».
- Se guarda en el `.dory` (`cbct.special`: tipo, espesor, giro, curva y eje, en mm del paciente; el CBCT en sí no se guarda, así que al reabrir el caso se recupera al volver a cargar el CBCT). El PDF suma la sección «CBCT — Corte panorámico/rotativo» con la imagen y los parámetros (se vuelve a calcular al generar el informe). Paso nuevo en «Cómo se hace» del CBCT.

## Archivos
- `src/cbct/special.ts` (pura): `panoramic`, `rotational`, `resampleCurve`, `rotateAboutUp`, `upAxis`, `upRange`, `curveLength`.
- `src/ui/specialCuts.ts` (sección, visor con regla, estado, informe); cableado en `src/ui/cbctPanel.ts` (`archCurve`, `specialReport`, estado `special`), `src/main.ts`, `src/report/caseReport.ts`, `src/ui/guide.ts`, `src/style.css`.
- Pruebas: `tests/special.test.ts` (9). Total del proyecto: 348.

## Límites conocidos (van a `PENDIENTES.md`)
- Es un promedio del espesor elegido sobre una curva: no es una panorámica calibrada ni corrige la distorsión de un equipo real.
- El rotativo gira alrededor de un eje vertical (el eje de los cortes del volumen); no admite ejes inclinados.
- «Usar la arcada» depende del registro CBCT–modelos; sin él hay que marcar la curva a mano.
- Probado solo con el fantoma CBCT sintético; sin tomografías reales ni teléfono real.
