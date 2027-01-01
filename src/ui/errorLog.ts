// Registro de errores: guarda los fallos inesperados para poder copiarlos y enviarlos (lógica pura, sin DOM).

export interface ErrorEntry { time: number; source: string; message: string; stack?: string }

export class ErrorLog {
  private items: ErrorEntry[] = [];
  private listeners: Array<() => void> = [];
  constructor(private readonly cap = 200) {}

  add(source: string, err: unknown, now = Date.now()): void {
    const e = err as { message?: unknown; stack?: unknown } | null;
    const message = e && typeof e === "object" && "message" in e ? String(e.message) : String(err);
    const stack = e && typeof e === "object" && typeof e.stack === "string" ? e.stack : undefined;
    const last = this.items[this.items.length - 1];
    // el mismo error repetido seguido no se duplica
    if (last && last.message === message && last.source === source) { last.time = now; this.notify(); return; }
    this.items.push({ time: now, source, message, stack });
    if (this.items.length > this.cap) this.items.splice(0, this.items.length - this.cap);
    this.notify();
  }
  list(): readonly ErrorEntry[] { return this.items; }
  get count(): number { return this.items.length; }
  clear(): void { this.items = []; this.notify(); }
  onChange(fn: () => void): void { this.listeners.push(fn); }
  private notify(): void { for (const f of this.listeners) f(); }

  /** Texto listo para pegar en un mensaje. */
  format(extra = ""): string {
    const head = `DoryCast — registro de errores (${this.items.length})${extra ? "\n" + extra : ""}`;
    const body = this.items.map((e) => {
      const t = new Date(e.time).toISOString().replace("T", " ").slice(0, 19);
      return `[${t}] ${e.source}: ${e.message}${e.stack ? "\n" + e.stack.split("\n").slice(0, 4).join("\n") : ""}`;
    });
    return [head, ...body].join("\n\n");
  }
}
