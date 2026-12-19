# Etapa 3 — Setup de alineadores

> Actualización (misma etapa): se agregaron **guardar/abrir caso**, **límites y reglas editables**, **gizmo 3D** y **choques con la arcada contraria** (secciones al final).

Corresponde al punto 2 de la lista de pendientes: **mover dientes, etapas, IPR, ataches y bite ramps**
(en la hoja de ruta, Etapas 3 y 4 juntas). Se hizo sobre la versión de la interfaz con modo oscuro,
barra de título propia, cajón/burbuja y pincel de segmentación.

## Cómo se usa

1. Segmentar la arcada (herramienta **Segmentar**). El Setup trabaja sobre esos dientes.
2. Abrir la herramienta **Setup** (último ícono del riel). La malla original se reemplaza por los
   dientes separados (color marfil/azulado) y la encía.
3. **Mover**: clic en un diente (en el visor o en su número del panel) y mover con los 6 controles
   (deslizador o número). Cada diente se mueve alrededor de su propio centro.
   | Control | + | − | Rango |
   |---|---|---|---|
   | Mesial / distal | mesial | distal | ±6 mm |
   | Vestibular / lingual | vestibular | lingual | ±6 mm |
   | Extrusión / intrusión | extrusión | intrusión | ±4 mm |
   | Rotación | lado mesial hacia vestibular | hacia lingual | ±60° |
   | Angulación | corona hacia mesial | hacia distal | ±30° |
   | Torque | corona hacia vestibular | hacia lingual | ±30° |
   Deshacer/rehacer, restablecer un diente o todo, y «Ver posición inicial» (la arcada original en azul
   transparente). Abajo se muestra el resumen: alineadores necesarios y contactos que se solapan.
4. **Etapas**: cantidad automática de alineadores (o indicada a mano), deslizador y reproducción para
   recorrer el tratamiento, y los alineadores que pide cada diente.
5. **IPR**: contactos que se solapan en la posición final, desgaste sugerido (total y por cara) y el
   alineador antes del cual hay que hacerlo.
6. **Ataches y rampas**: agregar rectangular / biselado / elipsoidal / bite ramp al diente elegido, cambiar
   ángulo y medidas, reubicar con un clic sobre el diente, quitar, o agregar las **sugeridas**.

## Cómo está hecho

| Archivo | Qué hace | Puro (sin three) |
|---|---|---|
| `src/analysis/setup.ts` | Movimientos, ejes de cada diente, transformación rígida, historial, etapas, plan de IPR | sí |
| `src/analysis/splitTeeth.ts` | Separa la malla en una pieza por diente + encía | sí |
| `src/analysis/collision.ts` | Solapamiento entre dientes vecinos (BVH) | usa three-mesh-bvh |
| `src/analysis/features.ts` | Geometría de ataches/rampas, orientación y sugerencias | sí |
| `src/analysis/placement.ts` | Ubicación automática sobre el diente (rayo) | usa three-mesh-bvh |
| `src/setup/session.ts` | `SetupSession`: junta todo para una arcada (sin DOM, se prueba en Node) | usa three |
| `src/ui/setupPanel.ts` | Panel de la herramienta y selección por clic en el visor | DOM |

- **Ejes de cada diente** (`computeFrames`): oclusal = dirección de la arcada hacia la contraria; vestibular =
  perpendicular a la tangente de la arcada, hacia afuera; mesial = hacia la línea media (cuadrantes 1/4 en el
  sentido del orden de la arcada, 2/3 al revés). El centro de giro es el centroide del diente.
- **Movimiento**: `p' = pivote + traslación + R·(p − pivote)`; R = rotación × angulación × torque sobre
  los ejes fijos del diente. Cada diente es un `Mesh` con `matrix` = su movimiento; los ataches son
  hijos del diente y lo acompañan.
- **Etapas**: avance lineal de los 6 parámetros. Límites por alineador (orientativos): 0,25 mm en
  traslaciones, 0,2 mm en extrusión, 2° en giros. Alineadores = el máximo de pasos que pida algún parámetro.
- **Solapamiento / IPR**: se toman hasta 600 vértices de cada diente, se pasan al sistema del vecino y, si caen
  *adentro* (rayo oclusal que sale por una cara «de salida»), se mide la distancia a su superficie. Se mide
  hasta 1,5 mm. IPR = solapamiento con tope de 0,5 mm por contacto (configurable), redondeado a 0,05 mm,
  repartido en partes iguales entre las dos caras. «Antes del alineador N» = primera etapa con solapamiento
  (> 0,05 mm), por bisección.
- **Ataches**: se definen sobre la superficie del diente sin mover (punto + normal) con una orientación
  (0° = largo en dirección oclusal, 90° = horizontal). Atache 2×3×1 mm; bite ramp 5×4×3 mm con el plano de
  mordida hacia oclusal, ubicada por lingual. Ubicación automática: rayo hacia el diente desde afuera
  (vestibular) o desde adentro (lingual).
- **Sugerencias de ataches** (`suggestAttachments`): reglas generales y **orientativas** (rotación ≥ 10° →
  rectangular vertical; extrusión/intrusión ≥ 0,5 mm → rectangular horizontal; torque ≥ 8° → biselado
  horizontal; angulación ≥ 8° → rectangular oblicuo).
- Si cambia la segmentación (pincel, nueva segmentación, quitar o reemplazar el modelo) el setup de esa
  arcada se **reinicia** y se avisa en la barra de estado.

## Precisión y límites

- **Probado solo con arcadas sintéticas** (pruebas unitarias y Chrome headless). **No se probó con un
  escaneo real**: la estimación de solapamientos y la ubicación de ataches sobre coronas reales puede
  necesitar ajustes (por ejemplo, la tolerancia de 0,05 mm).
- En la arcada sintética, mover 1 mm un diente contra su vecino da un solapamiento de ~0,94 mm; sin movimientos,
  0 en todos los contactos. El error esperado es de ~0,1 mm.
- Los movimientos son **rígidos y lineales**: no hay trayectorias reales, ni biomecánica, ni control de la
  raíz (no hay raíces en un escaneo intraoral; eso necesitaría el CBCT, Etapa 8).
- No se exporta nada todavía (la exportación para impresión es la etapa siguiente).
- **DoryCast no tiene respaldo médico**: todo es orientativo.

## Pruebas

`tests/setup.test.ts` (ejes, movimientos y sus signos, historial, etapas, IPR), `tests/collision.test.ts`
(cubos con solapamiento conocido, separación de dientes), `tests/features.test.ts` (geometría cerrada y hacia
afuera, orientación, ubicación por rayo, sugerencias), `tests/session.test.ts` (flujo completo sobre una
arcada sintética curva). Total del proyecto: 92 pruebas.

## Agregados posteriores (misma etapa)

### Guardar y abrir el caso (`.dory`)
- Botones **Guardar caso** / **Abrir caso** en la barra de arriba, y atajos Ctrl+S / Ctrl+O. También se puede
  arrastrar un `.dory` al visor.
- Se guarda: los modelos tal cual se abrieron, la orientación, la segmentación (etiquetas por vértice) y los
  dientes elegidos, los anchos de Bolton, y el Setup (movimientos, cantidad de alineadores indicada, ataches y
  rampas, IPR máximo, límites y reglas). **No se guardan** las mediciones puntuales (distancias, resalte,
  sobremordida, Spee, forma de arcada): se vuelven a hacer en segundos.
- Formato (`src/caseFile.ts`): `DORYCASE` + versión + gzip opcional + encabezado JSON + bloques binarios.
  Si el modelo al reabrirse no tiene la misma cantidad de vértices que la segmentación guardada, esa
  segmentación se descarta y se avisa.
- Al guardar se usa el selector de archivos del sistema si existe (WebView2/Chrome) y, si no, una descarga común.
  **No se probó en Windows/Tauri**: en esa ventana puede comportarse distinto.

### Límites y reglas editables
- Pestaña **Etapas** → «Límites por alineador» (6 valores) y pestaña **Ataches y rampas** → «Reglas de las
  sugerencias» (4 umbrales). Se recuerdan entre sesiones (localStorage) y se guardan en cada caso. Los valores
  iniciales son los habituales, orientativos; los correctos los define el profesional.

### Gizmo 3D (`src/setup/gizmo.ts`)
- Sobre el diente elegido (pestaña Mover) aparecen 3 flechas (traslaciones) y 3 aros (giros) alineados con
  los ejes del diente. Arrastrar una manija mueve el parámetro correspondiente, con los mismos rangos y el
  mismo historial (deshacer) que los controles del panel, que se actualizan en vivo.
  Flecha azul = mesial/distal · amarilla = vestibular/lingual · verde = extrusión/intrusión;
  aro verde = rotación · azul = torque · amarillo = angulación.
- Las cuentas del arrastre (punto más cercano sobre el eje, ángulo sobre un plano) están en funciones puras con
  pruebas; también se probó el signo de cada aro contra la transformación real.
- Probado con un arrastre simulado en Chrome headless (sin pantalla real ni mouse): el tamaño, la zona de
  agarre y la comodidad de uso hay que juzgarlos en uso real y pueden necesitar ajustes.

### Choques con la arcada contraria
- Si las dos arcadas están segmentadas, la pestaña Mover lista los choques entre dientes enfrentados (misma
  técnica de muestreo que el IPR, hasta 1,5 mm). Los que ya existían sin mover nada se marcan «ya existía»:
  suelen ser error de registro de la mordida, no del setup.
- Supone que los dos modelos ya están en el mismo espacio (mordida registrada), como los entrega el escáner.
  No hay articulador (movimientos mandibulares): es la Etapa 6.
- La mordida real puede tener contactos oclusales «normales» que acá figuran como solapamiento de unas
  décimas de milímetro; se deben interpretar con criterio.

## Pruebas (total del proyecto: 103)
Se sumaron `tests/caseFile.test.ts`, `tests/gizmo.test.ts` y casos de la arcada contraria en `tests/session.test.ts`.
