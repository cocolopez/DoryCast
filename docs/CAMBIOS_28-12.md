# Cambios pedidos el 28/12

## 1. La segmentación se va junto con el modelo
- Al **Quitar** un modelo (o abrir otro en la misma arcada) se borran su segmentación, números de diente,
  dientes dudosos, anchos de Bolton, largo de arco y medida de oclusión (`discardArchData` en `main.ts`).
- «Quitar segmentación» (sin quitar el modelo) también borra los anchos que se habían calculado con ella.
