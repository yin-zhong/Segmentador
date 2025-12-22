// ============================================================
// src/lib/detalleLoader.ts — versión extendida
// ============================================================

import {
  getOrdenesDetalleAll,
  getOrdenesDetalleDesde,
  getOrdenesDetalleDesdeFechaYId,
  getOrdenesDetallePorSapIds,
  type OrdenDetalle,
} from "./api"

// Re-export del tipo
export type { OrdenDetalle }

// ============================================================
// TIPOS EXPORTADOS (para segmentadorData)
// ============================================================

export type OrdenesProgressEvent = {
  phase: "start" | "incremental" | "finish"
  message: string
  total?: number
  elapsedMs?: number
}

// Alias interno (para evitar confusión)
type OrdenesProgress = OrdenesProgressEvent

// ============================================================
// CONFIG Y ESTADO
// ============================================================

const STORAGE_KEY = "ordenes-detalle-cache-v1"

let ordenesDetalleCache: OrdenDetalle[] | null = null
let readyEmitted = false // 🔥 evita emitir "ready" múltiples veces

// ============================================================
// Pub/Sub
// ============================================================

const progressSubs = new Set<(p: OrdenesProgressEvent) => void>()
export function onOrdenesProgress(cb: (p: OrdenesProgressEvent) => void) {
  progressSubs.add(cb)
  return () => progressSubs.delete(cb)
}

const readySubs = new Set<() => void>()
export function onOrdenesReady(cb: () => void) {
  if (ordenesDetalleCache && !readyEmitted) {
    cb()
    return () => {}
  }
  readySubs.add(cb)
  return () => readySubs.delete(cb)
}

function emitProgress(p: OrdenesProgressEvent) {
  progressSubs.forEach((cb) => cb(p))
}

function emitReadyOnce() {
  if (readyEmitted) return
  readyEmitted = true
  readySubs.forEach((cb) => cb())
}

// ============================================================
// LocalStorage helpers
// ============================================================

function loadFromLocalStorage(): OrdenDetalle[] | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return null

    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed) || parsed.length === 0) return null

    return parsed as OrdenDetalle[]
  } catch {
    return null
  }
}

function saveToLocalStorage(rows: OrdenDetalle[]) {
  try {
    const json = JSON.stringify(rows)
    const kb = Math.round(json.length / 1024)
    console.log(`[detalleLoader] Guardando cache (~${kb} KB)…`)
    localStorage.setItem(STORAGE_KEY, json)
  } catch (e) {
    console.warn("[detalleLoader] Error guardando en localStorage:", e)
  }
}

// ============================================================
// FULL LOAD
// ============================================================

export async function loadDetalleOrdenesAll(): Promise<OrdenDetalle[]> {
  // Si ya está cargado, retornar
  if (ordenesDetalleCache) return ordenesDetalleCache

  // Revisar localStorage
  const cached = loadFromLocalStorage()
  if (cached) {
    console.log(
      `[detalleLoader] Cargadas desde localStorage: ${cached.length} filas`
    )
    ordenesDetalleCache = cached
    emitProgress({
      phase: "finish",
      message: "Órdenes cargadas desde cache",
      total: cached.length,
    })
    emitReadyOnce()
    return cached
  }

  // Full llamado al API
  console.log("[detalleLoader] FULL carga desde API…")
  const t0 = performance.now()

  emitProgress({
    phase: "start",
    message: "Descargando órdenes (FULL)…",
  })

  const rows = await getOrdenesDetalleAll()

  const t1 = performance.now()
  console.log(
    `[detalleLoader] FULL: ${rows.length} filas en ${(t1 - t0).toFixed(0)} ms`
  )

  ordenesDetalleCache = rows
  saveToLocalStorage(rows)

  emitProgress({
    phase: "finish",
    message: "Órdenes FULL completadas",
    total: rows.length,
    elapsedMs: t1 - t0,
  })

  emitReadyOnce()
  return rows
}

// ============================================================
// INCREMENTAL (solo fecha_compra — modo compat)
// ============================================================

export async function loadDetalleOrdenesDesde(
  desdeISO: string
): Promise<OrdenDetalle[]> {
  emitProgress({
    phase: "incremental",
    message: `Buscando incrementales desde ${desdeISO}…`,
  })

  const rows = await getOrdenesDetalleDesde(desdeISO)

  console.log(`[detalleLoader] Incrementales recibidos: ${rows.length}`)
  return rows
}

// ============================================================
// INCREMENTAL DUAL (fecha_compra + sap_id)
//   (fecha_compra > fecha) OR (fecha_compra = fecha AND sap_id > lastSapId)
//   — Igual que clientes pero aplicado a órdenes
// ============================================================

export async function loadDetalleOrdenesDesdeFechaYId(
  desdeISO: string,
  lastSapId: number
): Promise<OrdenDetalle[]> {
  emitProgress({
    phase: "incremental",
    message: `Buscando incrementales (dual) desde ${desdeISO} y sap_id>${lastSapId}…`,
  })

  const rows = await getOrdenesDetalleDesdeFechaYId(desdeISO, lastSapId)

  console.log(
    `[detalleLoader] Incrementales (dual) recibidos: ${rows.length}`
  )
  return rows
}

// ============================================================
// LOAD POR LISTA DE IDs SAP
//   Pensado para la estrategia basada en orders.xlsx:
//   se pasa la columna "Num Pedido Sap" y se completan
//   los datos contra el endpoint de órdenes.
//   (No hace merge aquí: el merge sigue centralizado en mergeDetalleOrdenes)
// ============================================================

export async function loadDetalleOrdenesBySapIds(
  sapIds: Array<string | number>
): Promise<OrdenDetalle[]> {
  emitProgress({
    phase: "incremental",
    message: `Descargando detalle de órdenes por IDs SAP (${sapIds.length})…`,
  })

  const rows = await getOrdenesDetallePorSapIds(sapIds)

  console.log(
    `[detalleLoader] Órdenes recibidas por IDs sap_id: ${rows.length}`
  )

  return rows
}

// ============================================================
// MERGE
// ============================================================

export function mergeDetalleOrdenes(
  base: OrdenDetalle[],
  nuevos: OrdenDetalle[]
): OrdenDetalle[] {
  if (!nuevos.length) return base

  const key = (r: OrdenDetalle) => `${r.sap_id}|${r.fecha_compra}|${r.sku}`

  const map = new Map<string, OrdenDetalle>()

  for (const r of base) map.set(key(r), r)
  for (const r of nuevos) map.set(key(r), r)

  const merged = Array.from(map.values())

  console.log(`[detalleLoader] Merge completado → total=${merged.length}`)

  ordenesDetalleCache = merged
  saveToLocalStorage(merged)

  emitProgress({
    phase: "finish",
    message: "Merge de incrementales completado",
    total: merged.length,
  })

  emitReadyOnce()
  return merged
}

// ============================================================
// RESET
// ============================================================

export function clearDetalleCache() {
  ordenesDetalleCache = null
  readyEmitted = false
  localStorage.removeItem(STORAGE_KEY)
  console.log("[detalleLoader] Cache de órdenes borrado.")
}
