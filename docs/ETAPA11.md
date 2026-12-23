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

## Mejoras posteriores a la primera entrega (límites resueltos)

- **Un solo tornillo por pieza → guía única:** los tornillos de una misma arcada con entradas a ≤ 30 mm comparten una sola pieza (cáscara de retención común, cada uno con su tubo y su brazo). Los lejanos siguen en piezas separadas. (`groupScrews`, `buildScrewGuide` acepta una lista.) Es automático, sin control nuevo.
- **Brazo largo/flexible:** el radio del brazo crece con su largo (hasta 2,6 mm) y se avisa si pasa de 12 mm.
- **Choque con raíces:** si la raíz estimada queda a menos de 1 mm del recorrido del tornillo (o se cruzan), el aviso sale en el panel de la guía y en el informe. Es el mismo cálculo del análisis del tornillo; la raíz es una estimación.
- **Profundidad de inserción:** cada guía muestra cuánto entra el tornillo con la guía puesta (largo − separación − largo del tubo, con el destornillador apoyando en el extremo del tubo) y avisa si es menor a 3 mm. En el panel aparece como «entra X mm» y en el informe como columna «Entra (mm)».

## Límites que siguen (también en `PENDIENTES.md`)

- El apoyo palatino es una placa sobre la mucosa (±9 mm de la entrada); no se adapta a rugas profundas ni a zonas de socavado.
- El «tope de profundidad» es un collar de apoyo; la profundidad real es la calculada arriba (no hay tope mecánico regulable).
- El aviso de raíces depende de la estimación de raíces (no se segmentan en el CBCT).
- Sin probar con modelos/CBCT reales ni impresa; falta validar el calce.
