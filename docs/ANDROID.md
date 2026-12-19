# DoryCast en Android

Misma app (Tauri 2 + TypeScript) compilada también como APK. El código es el mismo; las diferencias son:

- `src-tauri/src/lib.rs`: `#[cfg_attr(mobile, tauri::mobile_entry_point)]` (punto de entrada en Android).
- `src-tauri/capabilities/default.json` solo vale en escritorio (`platforms`); `mobile.json` es el de Android.
- `src/ui/chrome.ts`: `isAndroid()`. En Android no se usa la API de ventana (sin minimizar/maximizar/tema).
- `src/main.ts`: agrega `body.android`; el selector de archivos no filtra por `accept` (Android no conoce .stl/.ply).
- `src/ui/layout.ts`: en Android, si el usuario no eligió otra, la disposición inicial es **burbuja flotante**.
- `src/style.css` (final del archivo): reglas `body.android` (barra en varias filas, sin controles de ventana ni
  pantalla completa, botones más grandes, márgenes seguros). **El escritorio no cambia.**

## Compilación (GitHub Actions, `.github/workflows/build.yml`)

Jobs: `preparar` (descomprime dc.zip) → `windows` (instalador) y `android` (APK) en paralelo.
El job Android corre `npx tauri android init --ci` (el proyecto `src-tauri/gen/android` se genera cada vez, está
en .gitignore) y `tauri android build --apk --target aarch64 --target armv7`. Después alinea y firma el APK.

- Artefacto: **DoryCast-apk** → `DoryCast.apk`.
- Firma: `src-tauri/dorycast-release.jks` (clave fija, contraseña `dorycast2026`, alias `dorycast`). Es una clave de uso
  libre, no secreta: sirve para que las actualizaciones se instalen encima de la versión anterior.
- Íconos de Android: `src-tauri/icons/android/` (logo sobre fondo blanco, adaptativo). Como `src-tauri/gen/` se regenera en cada
  compilación, el workflow copia esos íconos al proyecto generado (paso «Poner el ícono de DoryCast»).

## Pendientes / sin probar

- No se pudo compilar el APK en el entorno de desarrollo (sin SDK/NDK): la primera corrida en GitHub puede pedir ajustes.
- Falta probar en un teléfono real: rendimiento con escaneos grandes, gestos táctiles (pincel, selección de puntos)
  y las disposiciones «barra fija» y «cajón» en pantallas angostas (están pensadas para la burbuja).
- Si el APK no instala por «aplicación no compatible», probar con otra ABI (x86_64 no se compila).
