fn main() {
    // El instalador real (el .exe de NSIS que genera Tauri) lo copia el flujo de publicación a payload/setup.exe.
    // Si falta (compilación local), se crea vacío para que compile; el programa avisa que no trae nada adentro.
    let p = std::path::Path::new("payload/setup.exe");
    if !p.exists() {
        std::fs::create_dir_all("payload").ok();
        std::fs::write(p, b"").ok();
    }
    println!("cargo:rerun-if-changed=payload/setup.exe");
    tauri_build::build()
}
