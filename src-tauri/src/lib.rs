// DoryCast - capa nativa.
//
// Toda la lógica (visor 3D y análisis) vive en el frontend (TypeScript + three.js). La capa de
// Rust solo abre la ventana (WebView2 en Windows, WebView del sistema en Android), lo que mantiene
// el programa muy liviano.
//
// Esta misma librería se usa en las dos plataformas:
//  - Windows: `main.rs` llama a `run()`.
//  - Android: Tauri carga la librería (`cdylib`) y llama a `run()` por el punto de entrada móvil.

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    // Actualizaciones desde GitHub (solo escritorio; en Android se instala el APK nuevo a mano).
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_updater::Builder::new().build());
    builder
        .run(tauri::generate_context!())
        .expect("error al iniciar DoryCast");
}
