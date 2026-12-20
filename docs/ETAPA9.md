# Etapa 9 — Pulido: informe en PDF, atajos y rendimiento

**Estado:** primera versión. Probado en Chrome headless con el modelo de muestra; el PDF se verificó renderizándolo con poppler
(`pdftoppm`/`pdftotext`). No se probó en Windows ni con modelos reales pesados.

## Informe en PDF

Botón **Informe (PDF)** en la barra superior (o **Ctrl + P**). Genera un PDF A4 con:

- Encabezado con el nombre del caso, fecha y **captura del visor 3D** tal como lo estás viendo.
- Modelos cargados (archivo y triángulos).
- Análisis de modelos: anchos mesiodistales, Bolton (anterior y total), largo de arcada, resalte, sobremordida y Spee, si están medidos.
- Setup: etapas estimadas, ataches/rampas y tabla de movimientos por diente.
- Cementado indirecto: prescripción, adhesivo, bracket (genérico o propio) y tabla por diente.
- Microtornillos: medida, inclinaciones y, si el CBCT está cargado, el análisis del recorrido con sus avisos.
- Pie con la leyenda «software sin respaldo médico» y número de página.

Solo aparecen las secciones que tienen datos. No incluye datos personales del paciente (no se piden en ningún lado).

Código: `src/report/pdf.ts` (escritor de PDF propio, sin librerías: texto Helvetica WinAnsi, líneas, rectángulos, imágenes JPEG),
`src/report/caseReport.ts` (maquetación; función pura que recibe los datos y devuelve los bytes) y `collectReport()` en `src/main.ts`.
Pruebas: `tests/report.test.ts` (estructura del PDF, tabla de referencias cruzadas, saltos de página y encabezados repetidos).

## Atajos de teclado

Tabla única en `src/ui/shortcuts.ts` (la usa el manejador y la ayuda). Se ven con **?** o **F1** (y se mencionan en «Acerca de»).
No actúan mientras se escribe en un campo.

| Tecla | Acción |
|---|---|
| 1 … 9, 0, - | Herramientas del riel, en orden |
| F · D · I · S · N | Vistas frontal, derecha, izquierda, superior, inferior |
| V | Alterna arcadas: ambas → superior → inferior |
| M | Modo oscuro / claro |
| Ctrl+S · Ctrl+O · Ctrl+P · Ctrl+Z · Esc · F11 | Guardar, abrir, informe, deshacer pincel, cancelar, pantalla completa |

Pruebas: `tests/shortcuts.test.ts`.

## Rendimiento con modelos pesados

Con más de 600 000 triángulos cargados, mientras se gira o se hace zoom el visor baja la resolución de dibujo a 1× (en pantallas de
alta densidad) y la restaura al soltar. Es un ajuste simple y seguro; **no se midió en equipos reales** (el entorno de prueba usa
un renderizador por software).

## Límites conocidos

- El informe usa fuentes estándar del PDF (sin acentos raros ni símbolos fuera de Windows-1252: se reemplazan, p. ej. ≥ por >=).
- La captura del informe es la vista actual; no hay opción de elegir varias vistas ni de agregar logo del consultorio o datos del paciente.
- Los atajos de letra no se pueden cambiar; la 11.ª herramienta usa la tecla «-».
- No se decimó ni se aceleró la carga de modelos pesados (la carga y la segmentación siguen igual que antes).
