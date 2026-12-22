# Etapa 11 — Guía quirúrgica para microtornillos (plan de 8 etapas, etapa 2)

Una guía impresa, una pieza por microtornillo, con un **tubo** sobre el eje planificado en el CBCT, sostenida por los dientes vecinos (o por una placa sobre el paladar).

## Qué hace

Sección **«Guía quirúrgica para microtornillos»** dentro de la herramienta CBCT (debajo de «Microtornillos»; sin herramienta nueva en el menú).

- Lista con casillas de los tornillos del caso.
- Opciones: diámetro interno del tubo (vacío = «auto» = tornillo + 0,2 mm), pared del tubo (1 mm), largo del tubo (6 mm), espesor de la placa (1,2 mm), retención (*dientes vecinos vestibular + oclusal*, *dientes vecinos todas las caras*, *apoyo palatino*) y «Tope de profundidad» (collar en el extremo del tubo).
- «Generar guía», «Exportar guía (STL)» (una malla por tornillo, coordenadas de los modelos) y «Ver guía en 3D» (translúcida).
- Estadísticas por pieza (diámetro, dientes de apoyo, triángulos, aristas abiertas, avisos).
- El informe PDF suma la sección «Guía quirúrgica para microtornillos» (una fila por guía generada) y las opciones se guardan en el `.dory` (la malla se regenera).
- Necesita la arcada segmentada y el CBCT registrado con los modelos (la entrada y la dirección del tornillo se pasan a coordenadas del modelo con ese registro). Se elige la arcada más cercana a la entrada.

## Cómo funciona

- `src/idb/screwGuide.ts` (lógica pura): `buildScrewGuide(arch, screw, opciones)` arma un campo con signo sobre una grilla (cáscara de retención sobre los dientes más cercanos + tubo + brazo + collar, menos el agujero) y saca la malla con `meshFromField`. `cylinder`, `supportTeeth`, `measureTube`.
- `src/idb/tray.ts`: se extrajo `meshFromField` (marching cubes + suavizado) y se exportaron `dilateAxis`, `buildBvh`, `signed`, `distSeg`; la bandeja de cementado funciona igual (pruebas sin cambios).
- Tubo: cilindro hueco sobre el eje del tornillo, hacia afuera del hueso, a 1 mm de la mucosa. El agujero atraviesa también la placa palatina. El tubo y el brazo no entran en el modelo (holgura 0,1 mm).
- Brazo: cilindro de 1,4–2,2 mm de radio entre el tubo y el diente de apoyo más cercano.
- `src/ui/screwGuidePanel.ts` (`ScrewGuideSection`) se monta en `CbctController`.
- Pruebas: `tests/screwGuide.test.ts` (7): eje y diámetro del tubo medidos sobre la malla, agujero libre, holgura con el modelo, collar, otro diámetro, retenciones «completa» y «palatino».

## Cambios de interfaz (anunciados y aprobados)

La sección nueva en el panel CBCT; y el cartel final del panel CBCT ya no dice «Para microtornillos no se genera guía quirúrgica».

## Qué se probó y qué no

- Pruebas automáticas con arcada sintética y un tornillo de posición conocida; `tsc`, `npm test` (280) y `npm run build` OK.
- Navegador automatizado (PC): segmentar, cargar un CBCT sintético, colocar un tornillo, generar la guía, ver en 3D, exportar STL, informe PDF. Sin errores de consola.
- **No** se probó con modelos ni CBCT reales, no se imprimió ninguna guía, no se probó en un teléfono real, no se probó `tauri build` en Windows ni se compiló el APK. El calce real y la dirección dependen del registro del CBCT con los modelos: hay que verificarlos a ojo en 3D.

## Límites conocidos (también en `PENDIENTES.md`)

- Una pieza por tornillo (no hay una guía única que una varios tornillos).
- El brazo puede quedar largo y flexible si la entrada está lejos de los dientes (se avisa si pasa de 12 mm).
- No detecta choque del tubo con raíces estimadas (sólo se ve la distancia en el análisis del tornillo).
- «Tope de profundidad» es un collar de apoyo, no un cálculo de profundidad de inserción.
- El apoyo palatino es una placa sobre la mucosa (±9 mm de la entrada); no se adapta a rugas profundas ni a zonas de socavado.
