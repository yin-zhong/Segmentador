// src/lib/utils.ts

// Normaliza IDs: quita invisibles/espacios y ceros a la izquierda si es numérico
export function normalizeId(v: unknown): string {
  let s = String(v ?? "")
  s = s.replace(/[\u200B-\u200D\uFEFF]/g, "").trim()
  if (/^\d+$/.test(s)) s = s.replace(/^0+/, "")
  return s
}

// Agrupa por clave normalizada y descarta IDs vacíos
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

// Retorna la fecha ISO máxima (YYYY-MM-DD) presente en 'dateKey'
export function maxIsoDate(rows: Record<string, unknown>[], dateKey: string): string | undefined {
  let m: string | undefined
  for (const r of rows) {
    const iso = String(r[dateKey] ?? "")
    if (!iso) continue
    if (!m || iso > m) m = iso
  }
  return m
}

// Convierte "YYYY-MM-DD" a entero YYYYMMDD para comparar con seguridad
export function isoToIntCompact(iso?: unknown): number | null {
  const s = String(iso ?? "")
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s)
  if (!m) return null
  return Number(m[1]) * 10000 + Number(m[2]) * 100 + Number(m[3])
}
