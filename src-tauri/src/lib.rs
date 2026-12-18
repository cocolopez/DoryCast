// DoryCast - capa nativa.
//
// En la Etapa 1 toda la lógica (visor 3D y análisis) vive en el frontend
// (TypeScript + three.js). La capa de Rust solo abre la ventana con WebView2,
// lo que mantiene el ejecutable muy liviano. Las etapas siguientes sumarán
// aquí los comandos pesados (segmentación, colisiones, exportación, CBCT).

pub fn run() {
    tauri::Builder::default()
        .run(tauri::generate_context!())
        .expect("error al iniciar DoryCast");
}
