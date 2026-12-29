// Instalador con asistente de DoryCast (Windows).
//
// Lleva adentro el instalador común que genera Tauri (NSIS, `payload/setup.exe`), lo extrae a una carpeta temporal,
// lo corre en silencio (`/S`, instalación para el usuario actual, sin permisos de administrador) y le muestra a la
// persona una pantalla propia con el avance. Después crea o quita el acceso del escritorio según lo elegido.
// El porcentaje del instalador de adentro no se puede leer, así que la barra avanza por tiempo hasta que termina.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use serde::Serialize;
use std::path::PathBuf;
use std::process::Command;
use std::thread;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

static PAYLOAD: &[u8] = include_bytes!("../payload/setup.exe");

#[derive(Serialize, Clone)]
struct Progreso {
    paso: usize,
    pct: u32,
}

#[derive(Serialize, Clone)]
struct Fallo {
    mensaje: String,
}

fn carpeta_instalacion() -> PathBuf {
    PathBuf::from(std::env::var("LOCALAPPDATA").unwrap_or_default()).join("DoryCast")
}

fn exe_instalado() -> PathBuf {
    carpeta_instalacion().join("dorycast.exe")
}

fn emitir(app: &AppHandle, paso: usize, pct: u32) {
    let _ = app.emit("progreso", Progreso { paso, pct });
}

/// Un comando sin ventana de consola.
fn comando(programa: impl AsRef<std::ffi::OsStr>) -> Command {
    #[allow(unused_mut)]
    let mut c = Command::new(programa);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        c.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    c
}

fn powershell(script: &str) -> bool {
    comando("powershell")
        .args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script])
        .status()
        .map(|s| s.success())
        .unwrap_or(false)
}

fn acceso_escritorio(crear: bool) -> bool {
    let exe = exe_instalado();
    let dir = carpeta_instalacion();
    let script = if crear {
        format!(
            "$d=[Environment]::GetFolderPath('Desktop'); $s=(New-Object -ComObject WScript.Shell).CreateShortcut(\"$d\\DoryCast.lnk\"); $s.TargetPath='{}'; $s.WorkingDirectory='{}'; $s.Save()",
            exe.display(),
            dir.display()
        )
    } else {
        "$d=[Environment]::GetFolderPath('Desktop'); Remove-Item \"$d\\DoryCast.lnk\" -ErrorAction SilentlyContinue".to_string()
    };
    powershell(&script)
}

fn correr(app: &AppHandle, escritorio: bool) -> Result<(), String> {
    if PAYLOAD.len() < 1000 {
        return Err("Este instalador no trae el programa adentro (compilación incompleta). Descargá el instalador de nuevo.".into());
    }
    emitir(app, 0, 3);
    let dir = std::env::temp_dir().join(format!("dorycast-setup-{}", std::process::id()));
    std::fs::create_dir_all(&dir).map_err(|e| format!("No se pudo crear una carpeta temporal: {e}"))?;
    let setup = dir.join("setup.exe");
    std::fs::write(&setup, PAYLOAD).map_err(|e| format!("No se pudieron preparar los archivos: {e}"))?;
    thread::sleep(Duration::from_millis(600));
    emitir(app, 0, 18);

    emitir(app, 1, 20);
    let mut hijo = comando(&setup)
        .arg("/S")
        .spawn()
        .map_err(|e| format!("No se pudo iniciar la instalación: {e}"))?;
    let t0 = Instant::now();
    let estado = loop {
        if let Some(s) = hijo.try_wait().map_err(|e| format!("Error esperando la instalación: {e}"))? {
            break s;
        }
        let t = t0.elapsed().as_secs_f64();
        let pct = 20.0 + 55.0 * (1.0 - (-t / 12.0).exp());
        emitir(app, 1, pct as u32);
        thread::sleep(Duration::from_millis(250));
    };
    if !estado.success() {
        let _ = std::fs::remove_dir_all(&dir);
        return Err(format!("La instalación terminó con un error (código {}). Cerrá DoryCast si está abierto y probá de nuevo.", estado.code().unwrap_or(-1)));
    }

    emitir(app, 2, 82);
    acceso_escritorio(escritorio);
    thread::sleep(Duration::from_millis(400));
    emitir(app, 3, 94);
    let _ = std::fs::remove_dir_all(&dir);
    thread::sleep(Duration::from_millis(400));
    emitir(app, 4, 100);
    let _ = app.emit("listo", ());
    Ok(())
}

#[tauri::command]
fn instalar(app: AppHandle, escritorio: bool) {
    thread::spawn(move || {
        if let Err(mensaje) = correr(&app, escritorio) {
            let _ = app.emit("fallo", Fallo { mensaje });
        }
    });
}

#[tauri::command]
fn abrir() {
    let _ = Command::new(exe_instalado()).current_dir(carpeta_instalacion()).spawn();
}

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![instalar, abrir])
        .run(tauri::generate_context!())
        .expect("error al iniciar el instalador");
}
