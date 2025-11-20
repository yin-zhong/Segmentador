// Convierte varios formatos posibles (Date | número serial Excel | strings dd/MM/yyyy, dd-MM-yyyy, ISO)
// -> "YYYY-MM-DD" | undefined
export function toISODateSmart(v: unknown): string | undefined {
  if (v === null || v === undefined || v === "") return undefined;

  // 1) Si ya es Date
  if (v instanceof Date && !isNaN(+v)) {
    return toIsoYYYYMMDDUTC(v);
  }

  // 2) Si es número: intenta como serial de Excel
  if (typeof v === "number" && !isNaN(v)) {
    // Excel serial: día 1 = 1899-12-31 (con bug del 1900). Usamos 1899-12-30 para compensar.
    const ms = Date.UTC(1899, 11, 30) + Math.round(v) * 86400000;
    const d = new Date(ms);
    return toIsoYYYYMMDDUTC(d);
  }

  // 3) Si es string
  const s = String(v).trim();
  if (!s) return undefined;

  // 3a) Intento directo (ISO, o formatos que Date entienda)
  const tryNative = new Date(s);
  if (!isNaN(+tryNative)) return toIsoYYYYMMDDUTC(tryNative);

  // 3b) dd/MM/yyyy o dd-MM-yyyy
  const m = s.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{2,4})$/);
  if (m) {
    const [, d, mo, y] = m;
    const fullY = y.length === 2 ? (Number(y) + 2000) : Number(y);
    const date = new Date(Date.UTC(fullY, Number(mo) - 1, Number(d)));
    if (!isNaN(+date)) return toIsoYYYYMMDDUTC(date);
  }

  return undefined;
}

// Diferencia (en días) entre hoy y una fecha YYYY-MM-DD (UTC, sin horas)
export function diffDaysFromToday(iso?: string): number | undefined {
  if (!iso) return undefined;
  const parts = iso.split("-").map(Number);
  if (parts.length !== 3) return undefined;
  const [y, m, d] = parts;
  const today = new Date();
  const todayUTC = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  const thatUTC = Date.UTC(y, m - 1, d);
  return Math.floor((todayUTC - thatUTC) / 86400000);
}

function toIsoYYYYMMDDUTC(d: Date): string {
  // Fuerza UTC y corta a YYYY-MM-DD
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()))
    .toISOString()
    .slice(0, 10);
}
