# Instalador con asistente de DoryCast

Ventana propia (Tauri, sin barra de Windows) con el avance de la instalación. Lleva adentro el instalador NSIS común
que genera la app principal, lo extrae a una carpeta temporal y lo corre en silencio (`/S`, para el usuario actual, sin
administrador). Después crea o quita el acceso directo del escritorio según el interruptor. Pide aceptar el aviso legal antes de instalar.

- `ui/index.html`: toda la pantalla (HTML/CSS/JS, sin dependencias). Colores de DoryCast.
- `src-tauri/src/main.rs`: comandos `instalar` y `abrir`; eventos `progreso`, `listo`, `fallo`.
- `src-tauri/payload/setup.exe`: lo copia `release.yml` (el `*-setup.exe` de la app principal). Vacío en compilaciones locales: avisa que falta.
- Compilación (la hace `release.yml`): `cargo build --release --features custom-protocol` dentro de `src-tauri/`.

Límites: el porcentaje no es real (el NSIS de adentro no informa avance): la barra avanza por tiempo hasta que termina. Necesita WebView2
(viene con Windows 10/11 actualizados). Las actualizaciones automáticas siguen usando el NSIS común, sin esta pantalla.
