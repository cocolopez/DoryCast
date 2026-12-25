# Pendientes para revisar al final de las 8 etapas

Lista viva de límites que quedaron sin resolver. Al terminar todas las etapas se revisan juntos.

## Etapa 1 — Seguimiento (ver `ETAPA10.md`)
- [ ] Movimiento vestibular casi no se distingue en un diente sintético liso; hay que probarlo con escaneos reales.
- [ ] Dientes muy apiñados o con movimientos mayores a ~4 mm: el ajuste puede engancharse al vecino o no llegar (la calidad lo marca «dudosa»).
- [ ] Todo probado sólo con datos sintéticos: falta probar con escaneos reales de dos fechas.

## Etapa 2 — Guía de microtornillos (ver `ETAPA11.md`)
- [ ] El apoyo palatino no se adapta a rugas profundas ni a socavados.
- [ ] El «tope de profundidad» es un collar, no un tope regulable (la profundidad se calcula y se informa).
- [ ] El aviso de raíces depende de la estimación de raíces, no de una segmentación real.
- [ ] Sin probar con modelos/CBCT reales ni impresa; falta validar el calce.

## Etapa 3 — Flujo guiado, Andrews y ejes (ver `ETAPA12.md`)
- [ ] El eje dentario y el punto FA salen de la corona: con coronas desgastadas o segmentación irregular el FA puede variar ~±1 mm y la angulación unos grados; hay que validarlo con escaneos reales.
- [ ] El análisis de Andrews usa la posición inicial de los dientes (no recalcula con los movimientos del Setup).
- [ ] Sin probar con casos reales ni en un teléfono real.

## Etapa 4 — Pónticos y corticotomía (ver `ETAPA13.md`)
- [ ] El póntico es genérico y no controla el espacio contra la arcada contraria.
- [ ] La guía de corticotomía usa raíces estimadas; la cortical depende del registro del CBCT. Sin validar con casos reales.
- [ ] Sin probar con escaneos/CBCT reales ni en un teléfono real.

## Etapa 5 — Alineadores (ver `ETAPA14.md`)
- [ ] Cáscara genérica: sin compensación de termoformado ni de contracción de la impresión; falta validar el calce real.
- [ ] Lento con muchas etapas y archivos grandes (≈10 MB por etapa).
- [ ] Sin probar con escaneos reales, impreso ni en un teléfono real.

## Etapa 6 — Cortes panorámico y rotativo (ver `ETAPA15.md`)
- [ ] Promedio del espesor sobre una curva, no una panorámica calibrada de un equipo real.
- [ ] El rotativo gira solo alrededor de un eje vertical (el de los cortes del volumen).
- [ ] «Usar la arcada» necesita el registro CBCT–modelos.
- [ ] Sin probar con CBCT reales ni en un teléfono real.

## Etapa 7 — Segmentación automática (ver `ETAPA16.md`)
- [ ] Necesita arcada en herradura bien orientada; con apiñamiento severo, rotaciones, ausencias no tildadas o desgaste puede equivocarse (se retoca con el pincel).
- [ ] Probada solo con arcadas sintéticas; falta medir la calidad con escaneos reales.
- [ ] Detecta anchos raros pero no dientes intercambiados de lugar.

## Etapa 8 — Línea de tiempo (ver `ETAPA17.md`)
- [ ] Solo registro: sin avisos ni notificaciones (el .ics se importa al calendario del dispositivo).
- [ ] Fechas sin hora y sin sincronización entre dispositivos.
- [ ] Sin vínculo automático entre una cita y el escaneo de seguimiento de esa fecha.

## Lazo y gestos táctiles (corrección 24/12)
- Lazo inteligente hecho (casilla «Ajustar al diente completo»). Límites: solo completa hacia encía o el propio diente (no corrige un diente vecino mal segmentado: para eso se marca con ese diente y sin la casilla); necesita que el resto de la arcada ya esté segmentado y algo de encía a más de 7 mm; probado solo con arcada sintética.
- Puntos del lazo que caen fuera del modelo se anclan a un plano por el centro de la malla (acompañan la cámara, pero no «pegan» a una superficie).
- Gesto de dos dedos probado solo con toques simulados (CDP), no en un celular real.

## Escaneos reales (25/12)
- [ ] Segmentación automática en escaneos reales: mejoró mucho con semillas de encía densas, pero los premolares 34/44 salen ~11 mm (deberían ser ~7) y los incisivos superiores quedan chicos. Falta ubicar las semillas con la topografía real de las coronas (cúspides) y no solo con anchos estándar.
