# Lista de pruebas con casos reales

Todo DoryCast se validó solo con datos sintéticos y `tauri build` nunca se corrió en Windows. Esta lista ordena qué probar primero.
Marcá cada ítem y anotá qué falló (archivo, mensaje de pantalla, captura).

## 1. Compilar e instalar (Windows)
- [ ] El flujo de GitHub Actions termina sin errores y genera el instalador.
- [ ] El instalador se instala, abre y muestra el logo y el aviso «software sin respaldo médico».
- [ ] Se abre con doble clic un `.stl`/`.ply`/`.dory`.

## 2. Modelos reales (STL/PLY de escáner intraoral)
- [ ] Abrir un modelo pesado (> 500 000 triángulos): tiempo de carga y fluidez al rotar.
- [ ] Segmentación: colocar semillas y revisar si cada diente queda bien separado (apiñamiento, dientes rotados, ausencias, restauraciones).
- [ ] Anchos, Bolton, espacio y oclusión: comparar 2–3 valores con una medición manual.

## 3. Setup y exportación
- [ ] Mover/rotar dientes, ver la secuencia de alineadores y exportar STL: abrirlos en el programa de la impresora y chequear escala (mm).

## 4. Cementado indirecto
- [ ] Brackets: altura, torque y punta en 3–4 dientes distintos; ¿coinciden con lo esperado?
- [ ] Base adhesiva adaptada: ¿sigue bien la corona? (casilla activada/desactivada).
- [ ] Guía de transferencia: única y en 3 piezas; con/sin asa y ventanas. Imprimirla y probar si calza, si los brackets quedan bien alojados y si el asa no choca con la arcada contraria.
- [ ] Bracket propio (STL): orientación y tamaño correctos.

## 5. CBCT (lo más importante de validar)
- [ ] Cargar una serie real de cada formato que use tu tomógrafo (anotar la sintaxis de transferencia si falla). Probar también cortes sueltos y multiframe.
- [ ] Orientación y medidas: comparar una distancia conocida en los cortes contra el valor real.
- [ ] Superficie 3D con umbral de hueso: ¿se parece al paciente?
- [ ] Registro con los modelos: pares de puntos + ICP; mirar el ajuste en los cortes.
- [ ] Raíces estimadas (ámbar) y afinadas con el CBCT (verde): compararlas con la raíz real en los cortes. Anotar dientes donde se equivoca (metal, apiñamiento, raíces curvas).
- [ ] Microtornillos: colocar uno, revisar cortical, longitud en hueso y distancia a la raíz. **Siempre confirmar en los cortes; no usar para decidir tratamientos.**

## 6. Informe y caso
- [ ] Informe PDF con paciente, logo y 2–3 vistas: abrirlo en otro lector y revisar tildes y tablas.
- [ ] Guardar el caso, cerrar el programa, reabrirlo y comprobar que se recupera todo (setup, brackets, guía, tornillos, casillas).
- [ ] Atajos de teclado (`?`).

## Qué reportar si algo falla
Mensaje exacto de la pantalla, tipo de archivo (y sintaxis de transferencia DICOM), tamaño del modelo/serie y, si se puede, un archivo de ejemplo sin datos del paciente.
