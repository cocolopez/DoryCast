# Publicar versiones y actualizaciones automáticas

## Una sola vez
1. Subí `build.yml`, `release.yml` y `src-tauri/` al repositorio (los archivos de `.github/workflows` hay que subirlos **a mano** en GitHub: el dc.zip no los puede modificar).
2. En GitHub: **Settings → Secrets and variables → Actions → New repository secret**
   - Nombre: `TAURI_SIGNING_PRIVATE_KEY`
   - Valor: el contenido del archivo `dorycast-updater.key` (te lo entregué aparte; **no lo subas al repositorio ni lo compartas**).
   La clave pública correspondiente ya está en `src-tauri/tauri.conf.json` (`plugins.updater.pubkey`).
   Si perdés la clave privada, los DoryCast instalados no podrán actualizarse solos (habría que reinstalar a mano con una clave nueva).
3. El repositorio tiene que ser público (o los equipos deben poder leer sus Releases): el programa busca `latest.json` en la última publicación.

## Cada versión nueva
- GitHub → **Releases → Draft a new release** → etiqueta nueva `v0.2.0` (formato `vX.Y.Z`) → **Publish release**; o Actions → «Publicar versión» → Run workflow.
- El flujo corre las pruebas, compila el instalador de Windows y el APK, y los adjunta a la publicación con `latest.json`.
- Los DoryCast de Windows ya instalados, al abrirse (o con «Acerca de → Buscar actualizaciones»), ofrecen la versión nueva, verifican la firma y la instalan.
- Android no se actualiza solo: se baja el `DoryCast.apk` de la publicación y se instala encima.

## Qué archivos genera cada publicación
- `DoryCast_X.Y.Z_Instalador.exe`: **el que hay que descargar** (instalador con asistente, `installer-app/`).
- `DoryCast_X.Y.Z_x64-setup.exe`, `.sig` y `latest.json`: usados por las actualizaciones automáticas (no hace falta descargarlos).
- `DoryCast.apk`: Android.

## Por qué Windows dice «Windows protegió su PC»
El instalador no tiene firma de código comercial (un certificado pago) y el programa es nuevo, sin reputación en SmartScreen. No es un virus: «Más información → Ejecutar de todas formas». Esto se explica también en la pantalla de aceptación del instalador (`src-tauri/installer/licencia.rtf`).
Para quitar la advertencia habría que comprar un certificado de firma de código (o usar Azure Trusted Signing) y configurarlo en el flujo.

## Sin probar
El instalador NSIS, el plugin de actualizaciones y `release.yml` no se pudieron ejecutar fuera de GitHub: la primera publicación es la prueba real. Si algo falla, el registro del job en Actions dice dónde.

## Descripción de la versión (lo que muestra la app al actualizar)
Antes de poner la etiqueta `vX.Y.Z`, agregá a `CHANGELOG.md` una sección `## X.Y.Z` con los cambios (viñetas `- `, grupos `### Nuevo / Mejorado / Corregido`). El flujo toma solo esa sección. Si no existe, la descripción dice «Mejoras y correcciones.».

## ¿Por qué se crean `setup.exe` e `Instalador.exe`?
- `DoryCast_X.Y.Z_Instalador.exe`: el instalador con asistente. **Es el que se descarga para instalar por primera vez.**
- `DoryCast_X.Y.Z_x64-setup.exe`, su `.sig` y `latest.json`: los usa el programa ya instalado para actualizarse solo (descarga ese setup, verifica la firma y lo corre). El Instalador con asistente lleva ese mismo setup adentro. Nadie tiene que descargarlos a mano.
