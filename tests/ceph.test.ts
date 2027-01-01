import { describe, expect, it } from "vitest";
import { calcularTrazado, conClavesIguales, escalaDeCalibracion, lineasTrazado, MEDIDAS_TRAZADO, puntosDeEstudio, puntosFaltantes, distanciaPx } from "../src/ceph/trazado";
import { PUNTOS_TRAZADO } from "../src/ceph/points";
import { CEFA_INDICE, ESTUDIOS_CEFA, ValoresCefa, edadCefaTexto, evaluarCefa, evaluarVert, fmtCefa, marcasCefa, sugerirPatron } from "../src/ceph/normas";

const pt = (x: number, y: number) => ({ x, y });
// S atrás, N adelante a la misma altura, A justo debajo de N: SNA = 90°
const base = { S: pt(0, 0), N: pt(100, 0), A: pt(100, 100), B: pt(90, 150) };

describe("trazado cefalométrico", () => {
  it("ángulo SNA", () => { expect(calcularTrazado(base).sna).toBeCloseTo(90, 9); });
  it("no depende de para qué lado mira el paciente", () => {
    const espejo = Object.fromEntries(Object.entries(base).map(([k, p]) => [k, pt(1000 - p.x, p.y)]));
    const a = calcularTrazado(base), b = calcularTrazado(espejo);
    expect(b.sna).toBeCloseTo(a.sna, 9);
    expect(b.snb).toBeCloseTo(a.snb, 9);
    expect(b.anb).toBeCloseTo(a.anb, 9);
  });
  it("sin escala no hay medidas en mm", () => {
    const todos: Record<string, ReturnType<typeof pt>> = {};
    PUNTOS_TRAZADO.forEach((p, i) => { todos[p.clave] = pt(50 + i * 13 + (i % 3) * 20, 40 + ((i * 37) % 200)); });
    const r = calcularTrazado(todos, null);
    const enMm = new Set(MEDIDAS_TRAZADO.filter((m) => m.mm).map((m) => m.clave));
    expect(Object.keys(r).some((k) => enMm.has(k))).toBe(false);
    const c = calcularTrazado(todos, 0.1);
    expect(Object.keys(c).some((k) => enMm.has(k))).toBe(true);
    for (const v of Object.values(c)) expect(Number.isFinite(v)).toBe(true);
  });
  it("sin los puntos necesarios la medida no aparece", () => { expect("sna" in calcularTrazado({ S: pt(0, 0) })).toBe(false); });
  it("calibración con una regla", () => {
    expect(escalaDeCalibracion(pt(0, 0), pt(100, 0), 10)).toBeCloseTo(0.1, 12);
    expect(escalaDeCalibracion(pt(0, 0), pt(1, 0), 10)).toBeNull();
    expect(escalaDeCalibracion(pt(0, 0), pt(100, 0), 0)).toBeNull();
    expect(distanciaPx(pt(0, 0), pt(3, 4))).toBeCloseTo(5, 12);
  });
  it("las medidas en mm escalan con la calibración", () => {
    const p = { S: pt(0, 0), N: pt(100, 0) };
    expect(calcularTrazado(p, 0.2).j_bca).toBeCloseTo(20, 9);
  });
  it("Frankfurt horizontal: plano mandibular con ángulo conocido", () => {
    // Po atrás, Or adelante (Frankfurt horizontal); Go-Me baja 25° hacia adelante
    const a = (25 * Math.PI) / 180;
    const p = { N: pt(120, -60), Po: pt(0, 0), Or: pt(100, 0), Go: pt(10, 100), Me: pt(10 + 80 * Math.cos(a), 100 + 80 * Math.sin(a)) };
    const r = calcularTrazado(p);
    expect(r.fma).toBeCloseTo(25, 6);
    expect(r.r_plano).toBeCloseTo(25, 6);
    // y espejado
    const e = Object.fromEntries(Object.entries(p).map(([k, q]) => [k, pt(500 - q.x, q.y)]));
    expect(calcularTrazado(e).fma).toBeCloseTo(25, 6);
  });
  it("resalte y sobremordida con el plano oclusal horizontal", () => {
    // OcP atrás, bordes incisales adelante a la misma altura: plano oclusal horizontal; IS 3 px adelante y 2 px abajo... (y hacia abajo)
    const p = { OcP: pt(0, 0), IS: pt(103, 0), II: pt(100, 2), N: pt(90, -200), S: pt(-50, -200) };
    const r = calcularTrazado(p, 0.5);
    // II.y=2 está más abajo que IS: sobremordida positiva requiere IS más abajo que II; acá es negativa (mordida abierta de 1 mm)
    expect(r.overjet).toBeCloseTo(1.49, 1);
    expect(r.overbite).toBeCloseTo(-1.01, 1);
  });
  it("claves iguales se completan en todos los estudios", () => {
    const r = conClavesIguales({ r_plano: 25 });
    expect(r.fma).toBe(25);
    expect(r.m_plano).toBe(25);
  });
  it("puntos de un estudio sin repetir y en orden del catálogo", () => {
    const p = puntosDeEstudio("steiner");
    expect(new Set(p).size).toBe(p.length);
    for (const c of ["S", "N", "A", "B"]) expect(p).toContain(c);
    const orden = PUNTOS_TRAZADO.map((x) => x.clave);
    expect(p).toEqual(orden.filter((c) => p.includes(c)));
  });
  it("faltantes de una medida", () => {
    const sna = MEDIDAS_TRAZADO.find((m) => m.clave === "sna")!;
    expect(puntosFaltantes(sna, new Set(["S", "N"]))).toEqual(["A"]);
  });
  it("todas las medidas piden puntos que existen en el catálogo y tienen norma", () => {
    const claves = new Set(PUNTOS_TRAZADO.map((p) => p.clave));
    for (const m of MEDIDAS_TRAZADO) {
      for (const c of m.requiere) expect(claves.has(c), `${m.clave} pide ${c}`).toBe(true);
    }
    const cl = new Set([...CEFA_INDICE.keys()]);
    for (const m of MEDIDAS_TRAZADO) expect(cl.has(m.clave), m.clave).toBe(true);
  });
  it("las líneas se dibujan en coordenadas de la imagen (deshaciendo el espejo)", () => {
    const espejo = { S: pt(900, 0), N: pt(800, 0), A: pt(800, 100) };
    const { lineas } = lineasTrazado(espejo);
    const sn = lineas.find((l) => l.nombre === "S-N")!;
    expect(sn.a.x).toBeCloseTo(900, 9);
    expect(sn.b.x).toBeCloseTo(800, 9);
  });
});

describe("normas y evaluación", () => {
  const sna = CEFA_INDICE.get("sna")!; // 82 ± 2
  it("dentro del desvío es normal y sin marcas", () => {
    const r = evaluarCefa(sna, 20, new ValoresCefa({ sna: 83 }))!;
    expect(r.clase).toBe("Normal");
    expect(r.unidades).toBe(0);
    expect(r.dif).toBeCloseTo(1, 9);
  });
  it("cada desvío de más suma una x", () => {
    const alto = evaluarCefa(sna, 20, new ValoresCefa({ sna: 85 }))!;
    expect(alto.clase).toBe("Aumentado");
    expect(alto.unidades).toBe(1);
    const bajo = evaluarCefa(sna, 20, new ValoresCefa({ sna: 75 }))!;
    expect(bajo.clase).toBe("Disminuido");
    expect(bajo.unidades).toBe(-3);
    expect(marcasCefa(bajo.unidades)).toBe("-xxx");
  });
  it("justo en el límite del desvío sigue siendo normal", () => { expect(evaluarCefa(sna, 20, new ValoresCefa({ sna: 84 }))!.unidades).toBe(0); });
  it("sin valor no hay resultado", () => { expect(evaluarCefa(sna, 20, new ValoresCefa({}))).toBeNull(); });
  it("las calculadas se completan solas, y lo cargado manda", () => {
    const v = new ValoresCefa({ h_copg: 120, h_coena: 95 });
    expect(v.leer("h_dif")).toBe(25);
    expect(new ValoresCefa({ h_copg: 120, h_coena: 95, h_dif: 30 }).leer("h_dif")).toBe(30);
    expect(new ValoresCefa({ j_afp: 70, j_afa: 100 }).leer("j_razon1")).toBeCloseTo(70, 9);
    expect(new ValoresCefa({ j_afp: 70 }).leer("j_razon1")).toBeNull();
  });
  it("las normas de Ricketts se mueven con la edad y se topan a los 21", () => {
    const m = CEFA_INDICE.get("r_convex")!;
    expect(m.ref(9).media).toBeCloseTo(2, 9);
    expect(m.ref(14).media).toBeCloseTo(1, 9);
    expect(m.ref(30).media).toBeCloseTo(m.ref(21).media, 9);
  });
  it("hay estudios y claves únicas", () => {
    expect(ESTUDIOS_CEFA.length).toBe(5);
    const n = ESTUDIOS_CEFA.flatMap((e) => e.grupos).flatMap((g) => g.medidas).length;
    expect(CEFA_INDICE.size).toBe(n);
  });
  it("biotipo facial: todo en la media es Meso; necesita las cinco", () => {
    const v = new ValoresCefa({ r_eje: 90, r_prof: 87, r_plano: 26, r_afi: 47, r_arco: 26 });
    const r = evaluarVert(9, v)!;
    expect(r.clase).toBe("Meso Facial");
    expect(Math.abs(r.total)).toBeLessThan(1e-9);
    expect(evaluarVert(9, new ValoresCefa({ r_eje: 90 }))).toBeNull();
    const dolico = evaluarVert(9, new ValoresCefa({ r_eje: 84, r_prof: 81, r_plano: 35, r_afi: 55, r_arco: 19 }))!;
    expect(dolico.clase).toBe("Dólico Facial");
  });
  it("edad y números", () => {
    expect(edadCefaTexto(13.67)).toBe("13A 8M");
    expect(fmtCefa(24.6)).toBe("24,6");
    expect(fmtCefa(-0.04)).toBe("0");
    expect(fmtCefa(3)).toBe("3");
  });
});

describe("patrón esquelético", () => {
  it("ANB alto y Wits alto: Clase II, con la causa", () => {
    const s = sugerirPatron({ anb: 6, wits: 5, sna: 86, snb: 80 }, 20)!;
    expect(s.patron).toBe("clase2");
    expect(s.argumentos.join(" ")).toContain("protrusión maxilar");
  });
  it("ANB negativo: Clase III", () => { expect(sugerirPatron({ anb: -2, wits: -5 }, 20)!.patron).toBe("clase3"); });
  it("ANB normal y Wits normal: Clase I (un solo voto: firmeza baja)", () => {
    const s = sugerirPatron({ anb: 2, wits: 0.5 }, 20)!;
    expect(s.patron).toBe("clase1");
    expect(s.firmeza).toBe("baja"); // solo el ANB vota: el Wits está dentro de lo normal
  });
  it("el ANB pesa el doble ante un empate", () => {
    // ANB Clase II (peso 2) contra Wits Clase III + Harvold... (peso 1 cada una = 2): empata y gana el ANB
    const s = sugerirPatron({ anb: 6, wits: -6 }, 20)!;
    expect(s.patron).toBe("clase2");
  });
  it("sin medidas útiles no sugiere", () => { expect(sugerirPatron({ sna: 82 }, 20)).toBeNull(); });
});
