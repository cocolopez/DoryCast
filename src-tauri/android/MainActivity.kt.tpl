// MainActivity de DoryCast para Android. El workflow reemplaza al MainActivity.kt que genera Tauri
// con este archivo (cambiando __PACKAGE__ por el paquete real). Hace dos cosas:
//  1. Ajusta la pantalla a la barra de estado / navegación / teclado (la app dibuja de borde a borde).
//  2. Expone al JavaScript el objeto `AndroidBridge` para guardar archivos en la carpeta Descargas
//     (el WebView no sabe descargar archivos creados en memoria, y el selector de Tauri falla con content://).
package __PACKAGE__

import android.content.ContentValues
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.provider.MediaStore
import android.util.Base64
import android.view.View
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import java.io.File
import java.io.FileOutputStream
import java.io.OutputStream

class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    val content = findViewById<View>(android.R.id.content)
    ViewCompat.setOnApplyWindowInsetsListener(content) { v, insets ->
      val b = insets.getInsets(
        WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime()
      )
      v.setPadding(b.left, b.top, b.right, b.bottom)
      insets
    }
  }

  override fun onWebViewCreate(webView: WebView) {
    webView.addJavascriptInterface(FileSaver(), "AndroidBridge")
  }

  /** Guarda un archivo en Descargas/DoryCast por partes: begin(nombre, mime) → chunk(base64)* → end(). */
  inner class FileSaver {
    private var out: OutputStream? = null
    private var uri: Uri? = null
    private var legacyFile: File? = null

    private fun close() {
      try { out?.close() } catch (_: Exception) {}
      out = null
    }

    @JavascriptInterface
    fun begin(name: String, mime: String): String {
      return try {
        close()
        val safe = name.replace(Regex("[\\\\/:*?\"<>|]"), "_")
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
          val values = ContentValues().apply {
            put(MediaStore.MediaColumns.DISPLAY_NAME, safe)
            put(MediaStore.MediaColumns.MIME_TYPE, mime)
            put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/DoryCast")
          }
          val u = contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
            ?: return "error:no se pudo crear el archivo en Descargas"
          uri = u
          out = contentResolver.openOutputStream(u)
        } else {
          // Android 9 o anterior: carpeta propia de la app (no requiere permisos).
          val dir = getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS) ?: filesDir
          dir.mkdirs()
          val f = File(dir, safe)
          legacyFile = f
          out = FileOutputStream(f)
        }
        if (out == null) "error:no se pudo abrir el archivo" else "ok"
      } catch (e: Exception) {
        "error:" + (e.message ?: e.toString())
      }
    }

    @JavascriptInterface
    fun chunk(b64: String): String {
      return try {
        out!!.write(Base64.decode(b64, Base64.DEFAULT))
        "ok"
      } catch (e: Exception) {
        "error:" + (e.message ?: e.toString())
      }
    }

    @JavascriptInterface
    fun end(): String {
      return try {
        out?.flush()
        close()
        val where = if (legacyFile != null) legacyFile!!.absolutePath else "Descargas/DoryCast"
        "ok:" + where
      } catch (e: Exception) {
        "error:" + (e.message ?: e.toString())
      }
    }

    @JavascriptInterface
    fun abort() {
      close()
      uri?.let { try { contentResolver.delete(it, null, null) } catch (_: Exception) {} }
      legacyFile?.delete()
      uri = null
      legacyFile = null
    }
  }
}
