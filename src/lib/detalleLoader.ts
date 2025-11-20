// src/lib/detalleLoader.ts
import {
  apiFetchDetalleOrdenesAll,
  apiFetchDetalleOrdenesSince,
  type OrdenDetalle
} from "./api"

export type { OrdenDetalle }   // ✅ ← NECESARIO para evitar el warning TS2459

const STORAGE_KEY = "ordenes-detalle-cache-v1"

// Caché en memoria (más rápido)
let ordenesDetalleCache: OrdenDetalle[] | null = null

/* ============================================================
   Cargar localStorage (si existe)
============================================================ */
function loadFromLocalStorage(): OrdenDetalle[] | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return null

    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return null

    return parsed as OrdenDetalle[]
  } catch {
    return null
  }
}

/* ============================================================
   Guardar en localStorage
============================================================ */
function saveToLocalStorage(data: OrdenDetalle[]) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data))
  } catch (e) {
    console.warn("[detalleLoader] No se pudo guardar localStorage:", e)
  }
}

/* ============================================================
   Obtener TODO el grid desde memoria o API
============================================================ */
export async function loadDetalleOrdenesAll(): Promise<OrdenDetalle[]> {
  if (ordenesDetalleCache) {
    return ordenesDetalleCache
  }

  // 1) Intentar traer desde localStorage
  const local = loadFromLocalStorage()
  if (local) {
    console.log(`[detalleLoader] Grid cargado desde localStorage: ${local.length} filas`)
    ordenesDetalleCache = local
    return local
  }

  // 2) Si no existe, pedir al endpoint REAL
  console.log("[detalleLoader] Descargando grid completo desde API...")

  const rows = await apiFetchDetalleOrdenesAll()

  console.log(`[detalleLoader] Filas recibidas: ${rows.length}`)

  // Guardamos
  ordenesDetalleCache = rows
  saveToLocalStorage(rows)

  return rows
}

/* ============================================================
   Obtener solo incrementales desde la última fecha
============================================================ */
export async function loadDetalleOrdenesDesde(desdeISO: string): Promise<OrdenDetalle[]> {
  console.log(`[detalleLoader] Descargando incrementales desde ${desdeISO} ...`)

  const rows = await apiFetchDetalleOrdenesSince(desdeISO)

  console.log(`[detalleLoader] Incrementales recibidos: ${rows.length}`)

  return rows
}

/* ============================================================
   Actualizar cache: merge entre full + incrementales
============================================================ */
export function mergeDetalleOrdenes(
  base: OrdenDetalle[],
  nuevos: OrdenDetalle[]
): OrdenDetalle[] {

  if (nuevos.length === 0) return base

  // Evitamos duplicados por sap_id + fecha_compra + sku
  const key = (r: OrdenDetalle) => `${r.sap_id}|${r.fecha_compra}|${r.sku}`

  const map = new Map<string, OrdenDetalle>()

  for (const r of base) map.set(key(r), r)
  for (const r of nuevos) map.set(key(r), r)

  const merged = Array.from(map.values())

  console.log(`[detalleLoader] Merge completado → total final: ${merged.length}`)

  // actualizar caches
  ordenesDetalleCache = merged
  saveToLocalStorage(merged)

  return merged
}

/* ============================================================
   Reset (opcional)
============================================================ */
export function clearDetalleCache() {
  ordenesDetalleCache = null
  localStorage.removeItem(STORAGE_KEY)
  console.log("[detalleLoader] cache borrado.")
}
