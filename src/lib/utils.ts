// src/lib/utils.ts

// ======================================================
// NORMALIZACIÓN DE IDs
// ======================================================
// Quita espacios invisibles → trim → ceros a la izquierda si es numérico
export function normalizeId(v: unknown): string {
  let s = String(v ?? "")
  s = s.replace(/[\u200B-\u200D\uFEFF]/g, "").trim()
  if (/^\d+$/.test(s)) s = s.replace(/^0+/, "")
  return s
}

// ======================================================
// FECHAS ISO
// ======================================================

// Convierte YYYY-MM-DD a entero YYYYMMDD (solo si es válido)
export function isoToIntCompact(iso?: unknown): number | null {
  const s = String(iso ?? "")
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s)
  if (!m) return null
  return Number(m[1]) * 10000 + Number(m[2]) * 100 + Number(m[3])
}

// Devuelve fecha ISO (YYYY-MM-DD) con slice() seguro
export function normalizeISO(s?: string | null): string {
  return s ? String(s).slice(0, 10) : ""
}

// Devuelve la fecha ISO máxima dentro de un array
export function maxIsoDate(rows: Record<string, unknown>[], key: string): string | undefined {
  let max: string | undefined
  for (const r of rows) {
    const iso = normalizeISO(r[key] as string)
    if (!iso) continue
    if (!max || iso > max) max = iso
  }
  return max
}

// ======================================================
// GROUPING
// ======================================================

export function groupById<T extends Record<string, any>>(rows: T[], idKey: string): Record<string, T[]> {
  const acc: Record<string, T[]> = {}
  for (const r of rows) {
    const k = normalizeId(r[idKey])
    if (!k) continue
    if (!acc[k]) acc[k] = []
    acc[k].push(r)
  }
  return acc
}
