// Vista de volumen del CBCT en la GPU (WebGL2): el volumen es un objeto más de la escena 3D, así que se gira, se acerca y se mueve
// exactamente igual que los modelos, y queda alineado con ellos por el registro. Trazado de rayos sobre una textura 3D con
// sombreado por gradiente (luz fija a la cámara, brillo especular), color según densidad y arranque aleatorio del rayo para evitar
// bandas. Es la versión de alta calidad de `volumeRender.ts` (que sigue siendo la vista en CPU para «todos los cortes» y las pruebas).
//
// Límites: el volumen se dibuja sobre lo que ya está en pantalla (no se mezcla por profundidad con los modelos), así que las zonas
// densas tapan a los modelos: para ver ambos a la vez conviene bajar la opacidad o apagar el volumen (los modos «rayos X» y «máxima
// densidad» se dibujan sobre fondo negro, como una radiografía).

import { BackSide, BoxGeometry, Camera, Data3DTexture, GLSL3, LinearFilter, Matrix4, Mesh, RedFormat, ShaderMaterial, UnsignedByteType, Vector3 } from "three";
import { VR_PRESETS, VrPreset, prepareVr, VrVolume } from "./volumeRender";
import type { Volume } from "./volume";

export const GPU_MAX_DIM = { escritorio: 600, celular: 320 } as const;

const VERT = /* glsl */ `
out vec3 vLocal;
void main() {
  vLocal = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const FRAG = /* glsl */ `
precision highp float;
precision highp sampler3D;
in vec3 vLocal;
out vec4 outColor;
uniform sampler3D uVol;
uniform vec3 uSize;      // mm del volumen en cada eje
uniform vec3 uCam;       // cámara en coordenadas locales (mm)
uniform vec3 uLight;     // dirección hacia la luz en coordenadas locales
uniform float uLo;       // HU de textura 0
uniform float uHi;       // HU de textura 1
uniform float uFrom;
uniform float uTo;
uniform float uAlpha;
uniform vec3 uColor;
uniform vec3 uColorHi;
uniform int uByDensity;
uniform int uMode;       // 0 volumen, 1 rayos X, 2 máxima densidad
uniform float uStep;     // mm entre muestras
uniform float uOpacity;
uniform vec3 uTexel;     // 1 / dimensiones de la textura

vec3 densityRamp(float h) {
  vec3 c0 = vec3(70.0, 100.0, 230.0), c1 = vec3(60.0, 200.0, 120.0), c2 = vec3(250.0, 220.0, 60.0);
  vec3 c3 = vec3(255.0, 140.0, 50.0), c4 = vec3(255.0, 250.0, 245.0), c5 = vec3(235.0, 60.0, 205.0);
  vec3 c = c0;
  c = mix(c, c1, clamp(h / 450.0, 0.0, 1.0));
  c = mix(c, c2, clamp((h - 450.0) / 400.0, 0.0, 1.0));
  c = mix(c, c3, clamp((h - 850.0) / 550.0, 0.0, 1.0));
  c = mix(c, c4, clamp((h - 1400.0) / 800.0, 0.0, 1.0));
  c = mix(c, c5, clamp((h - 2200.0) / 800.0, 0.0, 1.0));
  return c / 255.0;
}
float hu(float t) { return uLo + t * (uHi - uLo); }
float samp(vec3 p) { return texture(uVol, p / uSize).r; }

float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }

void main() {
  vec3 ro = uCam;
  vec3 rd = normalize(vLocal - uCam);
  // entrada y salida del rayo en el cajón [0, uSize]
  vec3 inv = 1.0 / rd;
  vec3 t0 = (vec3(0.0) - ro) * inv;
  vec3 t1 = (uSize - ro) * inv;
  vec3 tmin = min(t0, t1), tmax = max(t0, t1);
  float tn = max(max(tmin.x, tmin.y), max(tmin.z, 0.0));
  float tf = min(min(tmax.x, tmax.y), tmax.z);
  if (tf <= tn) discard;
  float t = tn + uStep * hash(gl_FragCoord.xy);
  vec3 acc = vec3(0.0);
  float trans = 1.0;
  float sum = 0.0, mx = 0.0;
  vec3 eps = uTexel * uSize;
  for (int i = 0; i < 900; i++) {
    if (t > tf) break;
    vec3 p = ro + rd * t;
    float d = samp(p);
    float h = hu(d);
    float w = clamp((h - uFrom) / max(uTo - uFrom, 1.0), 0.0, 1.0);
    if (w > 0.0) {
      if (uMode == 1) { sum += w; }
      else if (uMode == 2) { mx = max(mx, w); }
      else {
        float a = 1.0 - pow(1.0 - w * uAlpha, uStep / 0.5);
        vec3 g = vec3(
          samp(p + vec3(eps.x, 0.0, 0.0)) - samp(p - vec3(eps.x, 0.0, 0.0)),
          samp(p + vec3(0.0, eps.y, 0.0)) - samp(p - vec3(0.0, eps.y, 0.0)),
          samp(p + vec3(0.0, 0.0, eps.z)) - samp(p - vec3(0.0, 0.0, eps.z)));
        float gl = length(g);
        vec3 col = mix(uColor, uColorHi, clamp((h - uFrom) / max((uTo - uFrom) * 2.2, 1.0), 0.0, 1.0));
        if (uByDensity == 1) col = densityRamp(h);
        float lam = 0.6;
        float spec = 0.0;
        if (gl > 1e-5) {
          vec3 n = -g / gl;
          float nl = max(dot(n, uLight), 0.0);
          lam = 0.28 + 0.72 * nl;
          vec3 hv = normalize(uLight - rd);
          spec = pow(max(dot(n, hv), 0.0), 36.0) * 0.28 * min(1.0, gl * 18.0);
        }
        acc += trans * a * (col * lam + vec3(spec));
        trans *= 1.0 - a;
        if (trans < 0.02) break;
      }
    }
    t += uStep;
  }
  if (uMode == 1) {
    float v = pow(1.0 - exp(-sum * uStep * 0.045), 0.85) * uOpacity;
    outColor = vec4(vec3(v), uOpacity); // sobre fondo negro, como una radiografía (se ve igual con tema claro u oscuro)
    return;
  }
  if (uMode == 2) { outColor = vec4(vec3(mx * uOpacity), uOpacity); return; }
  float alpha = (1.0 - trans) * uOpacity;
  // premultiplicado: el color ya viene multiplicado por la opacidad acumulada
  outColor = vec4(acc * uOpacity, alpha);
}`;

export class GpuVolume {
  readonly mesh: Mesh;
  private readonly mat: ShaderMaterial;
  private readonly tex: Data3DTexture;
  private readonly vr: VrVolume;
  private readonly inv = new Matrix4();
  private readonly cam = new Vector3();
  private readonly lightW = new Vector3();
  /** Cuánto se aleja del paso base (1 = fino; más = más rápido y menos fiel). */
  quality = 1;

  constructor(vol: Volume, maxDim: number = GPU_MAX_DIM.escritorio) {
    this.vr = prepareVr(vol, maxDim);
    const v = this.vr;
    this.tex = new Data3DTexture(v.data as Uint8Array<ArrayBuffer>, v.nx, v.ny, v.nz);
    this.tex.format = RedFormat;
    this.tex.type = UnsignedByteType;
    this.tex.minFilter = LinearFilter;
    this.tex.magFilter = LinearFilter;
    this.tex.unpackAlignment = 1;
    this.tex.needsUpdate = true;
    const size = new Vector3(v.nx * v.sx, v.ny * v.sy, v.nz * v.sz);
    this.mat = new ShaderMaterial({
      glslVersion: GLSL3,
      vertexShader: VERT,
      fragmentShader: FRAG,
      side: BackSide,
      transparent: true,
      depthWrite: false,
      premultipliedAlpha: true,
      uniforms: {
        uVol: { value: this.tex },
        uSize: { value: size },
        uCam: { value: new Vector3() },
        uLight: { value: new Vector3(0, 0, 1) },
        uLo: { value: v.lo },
        uHi: { value: v.hi },
        uFrom: { value: 350 },
        uTo: { value: 1300 },
        uAlpha: { value: 0.9 },
        uColor: { value: new Vector3(0.93, 0.89, 0.8) },
        uColorHi: { value: new Vector3(1, 0.98, 0.93) },
        uMode: { value: 0 },
        uByDensity: { value: 0 },
        uStep: { value: Math.min(v.sx, v.sy, v.sz) * 0.6 },
        uOpacity: { value: 1 },
        uTexel: { value: new Vector3(1 / v.nx, 1 / v.ny, 1 / v.nz) },
      },
    });
    const g = new BoxGeometry(size.x, size.y, size.z);
    g.translate(size.x / 2, size.y / 2, size.z / 2);
    this.mesh = new Mesh(g, this.mat);
    this.mesh.name = "cbct-volumen";
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 10;
    this.mesh.raycast = () => undefined; // los clics no se dan con el volumen
    // De coordenadas locales en mm (i·sx, j·sy, k·sz) a mm del paciente.
    const T = new Matrix4().fromArray(vol.toPatient);
    this.mesh.matrixAutoUpdate = false;
    this.mesh.matrix.multiplyMatrices(T, new Matrix4().makeScale(1 / vol.sx, 1 / vol.sy, 1 / vol.sz));
    this.mesh.matrixWorldNeedsUpdate = true;
    this.mesh.onBeforeRender = (_r, _s, camera: Camera) => this.update(camera);
    this.setPreset("hueso");
  }

  private update(camera: Camera): void {
    this.mesh.updateWorldMatrix(true, false);
    this.inv.copy(this.mesh.matrixWorld).invert();
    camera.getWorldPosition(this.cam).applyMatrix4(this.inv);
    (this.mat.uniforms.uCam.value as Vector3).copy(this.cam);
    // luz fija a la cámara, un poco arriba y a la izquierda
    const m = camera.matrixWorld.elements;
    this.lightW.set(-m[8], -m[9], -m[10]).multiplyScalar(-1); // hacia la cámara
    this.lightW.addScaledVector(new Vector3(m[4], m[5], m[6]), 0.45).addScaledVector(new Vector3(m[0], m[1], m[2]), -0.3).normalize();
    (this.mat.uniforms.uLight.value as Vector3).copy(this.lightW).transformDirection(this.inv).normalize();
  }

  setPreset(id: string, shift = 0): void {
    const p: VrPreset = VR_PRESETS[id] ?? VR_PRESETS.hueso;
    const u = this.mat.uniforms;
    u.uFrom.value = p.from + shift;
    u.uTo.value = p.to + shift;
    u.uAlpha.value = p.alpha;
    u.uMode.value = p.mode === "xray" ? 1 : p.mode === "mip" ? 2 : 0;
    u.uByDensity.value = p.byDensity ? 1 : 0;
    const c = p.color;
    (u.uColor.value as Vector3).set(c[0] / 255, c[1] / 255, c[2] / 255);
    (u.uColorHi.value as Vector3).set(Math.min(1, c[0] / 255 + 0.07), Math.min(1, c[1] / 255 + 0.09), Math.min(1, c[2] / 255 + 0.13));
    this.mat.needsUpdate = false;
  }

  setOpacity(o: number): void {
    this.mat.uniforms.uOpacity.value = Math.max(0.05, Math.min(1, o));
  }

  /** 1 = fino (lento en equipos modestos); 2 = el doble de rápido con algo menos de detalle. */
  setQuality(q: number): void {
    this.quality = q;
    const v = this.vr;
    this.mat.uniforms.uStep.value = Math.min(v.sx, v.sy, v.sz) * 0.6 * q;
  }

  /** Dimensiones de la textura que se subió a la GPU. */
  get dims(): [number, number, number] {
    return [this.vr.nx, this.vr.ny, this.vr.nz];
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mat.dispose();
    this.tex.dispose();
  }
}
