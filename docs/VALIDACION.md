# Validación de DoryCast antes del uso clínico

DoryCast es software libre **sin respaldo médico ni certificación**. Esta guía sirve para que el profesional documente sus propias pruebas de exactitud; no reemplaza ningún trámite regulatorio. (Adaptada de la guía de Blewsky, MIT.)

## 1. Pruebas de exactitud (repetir con cada versión nueva)
1. **Pieza medida:** escanear o tomografiar un objeto con medidas conocidas (calibre digital; por ejemplo un bloque o una esfera) y medirlo con la herramienta de distancia. Anotar el error en mm en los tres ejes.
2. **Tamaño de vóxel (CBCT):** confirmar en el panel CBCT que el tamaño de vóxel coincide con el del equipo.
3. **Orientación:** confirmar derecha/izquierda y arriba/abajo con un caso donde el lado se conozca.
4. **Registro modelo–CBCT:** activar «Mapa de error sobre la superficie». Con un buen registro, la mayor parte debe verse verde (≤0,3 mm). Las zonas rojas cerca de metal (brackets, coronas) son esperables; por eso el ICP ignora el metal (por defecto desde 3000 HU; ajustable).
5. **Oclusión:** comparar la oclusión calculada con los bucales contra la del articulado real del paciente. La oclusión calculada desde CBCT es **experimental** (diferencias de 1–2,5 mm medidas en un caso real).
6. **Raíces estimadas:** revisar siempre contra los cortes; son una ayuda visual, no una medida.
7. **Comparación cruzada:** medir el mismo caso en un software validado y registrar las diferencias.

## 2. Registro
Anotar por cada prueba: fecha, versión de DoryCast, equipo, caso, resultado y quién la hizo. Una planilla simple alcanza. Si algo falla, la barra inferior muestra «⚠ N errores»: tocá y «Copiar todo».

## 3. Color por densidad
El preajuste «Color por densidad» del volumen 3D es solo visual: azul (blando), verde (hueso esponjoso), amarillo (cortical), naranja/blanco (esmalte), magenta (metal). Las HU de CBCT no están calibradas como las de una TC médica: no usarlas como valor absoluto.

## 4. Reglas de uso
- Todo resultado (medidas, raíces, oclusión, planes de alineadores) debe ser **revisado por el profesional**.
- Nunca usar un alineador o guía impresa sin comprobar el ajuste sobre el modelo físico.
- Marco regulatorio: si se piensa distribuir o comercializar, consultar antes con un gestor regulatorio (en Argentina, ANMAT).
