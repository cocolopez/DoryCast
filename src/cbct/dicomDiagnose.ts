// Diagnóstico de un archivo DICOM a partir de su cabecera (los primeros MB), sin cargar el archivo entero.
// Pensado para teléfonos: un DICOM de 500 MB no se puede leer completo. El informe NO incluye datos del paciente
// (nombre, ID, fecha de nacimiento…): solo etiquetas técnicas.

const LONG = new Set(["OB", "OD", "OF", "OL", "OV", "OW", "SQ", "UC", "UN", "UR", "UT", "SV", "UV"]);
const NAMES: Record<string, string> = {
  "00020010": "Sintaxis de transferencia", "00080060": "Modalidad", "00080070": "Fabricante", "00080016": "Clase SOP",
  "00280002": "Muestras por píxel", "00280004": "Interpretación fotométrica", "00280008": "Cantidad de frames",
  "00280010": "Filas", "00280011": "Columnas", "00280100": "Bits asignados", "00280101": "Bits almacenados",
  "00280103": "Representación de píxel", "00280030": "Separación de píxel (mm)", "00180050": "Espesor de corte (mm)",
  "00200013": "Número de instancia", "00281052": "Intercepto", "00281053": "Pendiente", "00080008": "Tipo de imagen",
};
const SHOW_US = new Set(["00280002", "00280010", "00280011", "00280100", "00280101", "00280103"]);

const str = (u: Uint8Array, s: number, n: number): string => {
  let o = "";
  for (let i = 0; i < n && s + i < u.length; i++) o += String.fromCharCode(u[s + i]);
  return o.replace(/[\0 ]+$/g, "").trim();
};

/** Genera el informe de texto. `head` = primeros bytes del archivo; `size` = tamaño total en bytes. */
export function diagnoseDicomHead(head: Uint8Array, size: number, name = "archivo"): string {
  const L: string[] = [`DoryCast – diagnóstico DICOM`, `Archivo: ${name}`, `Tamaño: ${(size / 1048576).toFixed(1)} MB (${size} bytes)`, `Bytes leídos de la cabecera: ${head.length}`];
  const dv = new DataView(head.buffer, head.byteOffset, head.byteLength);
  const hasPre = str(head, 128, 4) === "DICM";
  L.push(`Prefijo DICM: ${hasPre ? "sí" : "no"}`);
  let pos = hasPre ? 132 : 0;
  let syntax = "", explicit = true, metaDone = false, pixel = "";
  let n = 0;
  while (pos + 8 <= head.length && n++ < 5000) {
    const g = dv.getUint16(pos, true), e = dv.getUint16(pos + 2, true);
    if (g === 0xfffe) break;
    if (g !== 2 && !metaDone) { metaDone = true; explicit = syntax !== "1.2.840.10008.1.2"; }
    const ex = g === 2 ? true : explicit;
    let vr = "", len: number, hdr: number;
    if (ex) {
      vr = String.fromCharCode(head[pos + 4], head[pos + 5]);
      if (LONG.has(vr)) { len = dv.getUint32(pos + 8, true); hdr = 12; } else { len = dv.getUint16(pos + 6, true); hdr = 8; }
    } else { len = dv.getUint32(pos + 4, true); hdr = 8; }
    const key = g.toString(16).padStart(4, "0") + e.toString(16).padStart(4, "0");
    const start = pos + hdr;
    if (g === 0x7fe0 && e === 0x0010) {
      pixel = len === 0xffffffff ? "encapsulados (comprimidos)" : `sin comprimir, ${len} bytes`;
      L.push(`Píxeles: ${pixel}, empiezan en el byte ${start}`);
      break;
    }
    if (len === 0xffffffff || start + len > head.length) {
      if (g === 0x5200) L.push(`Grupos funcionales (${key}): presentes (multiframe moderno)`);
      if (len !== 0xffffffff && start + len > head.length) { L.push(`Etiqueta ${key} se pasa del fragmento leído; la cabecera es más larga que ${head.length} bytes.`); break; }
      // secuencia indefinida: no se recorre; se busca el fin dentro del fragmento
      L.push(`Etiqueta ${key} (${vr || "?"}) de longitud indefinida: no se recorre en el diagnóstico.`);
      break;
    }
    if (g === 0x5200) L.push(`Grupos funcionales (${key}): ${len} bytes`);
    else if (NAMES[key]) {
      const v = SHOW_US.has(key) && len >= 2 && vr !== "DS" && vr !== "IS" ? String(dv.getUint16(start, true)) : str(head, start, Math.min(len, 120));
      L.push(`${NAMES[key]} (${key}): ${v}`);
      if (key === "00020010") syntax = v;
    }
    pos = start + len;
  }
  if (!pixel) L.push("No se llegó a los píxeles dentro de la cabecera leída (cabecera muy larga o archivo no estándar).");
  return L.join("\n");
}
