import { defineConfig } from "vite";

// Configuración de Vite pensada para Tauri 2:
// - puerto fijo (1420) que tauri.conf.json espera en modo desarrollo
// - base relativa para que funcione desde el protocolo interno de Tauri
// - target acorde a WebView2 (Chromium) de Windows 10/11
export default defineConfig({
  base: "./",
  clearScreen: false,
  server: { port: 1420, strictPort: true },
  build: {
    target: "chrome105",
    outDir: "dist",
    chunkSizeWarningLimit: 1200,
  },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
  },
});
