// ======================================================
// src/lib/api.ts — Versión turbo optimizada + incremental dual
// con soporte por IDs para ÓRDENES
// ======================================================

import { fetchJson } from "@/lib/http"

/* ======================================================
   TIPOS — API REAL
====================================================== */

export interface ClienteApi {
  sap_id: string | number | null
  rut_company: string | null
  razon_social: string | null
  email: string | null
  created_at: string | null
}

export interface OrdenDetalle {
  sap_id: number
  customer_sap_id: string | null
  fecha_compra: string
  email: string
  status: string
  razon_social: string | null
  rut_company: string | null
  sku: string
  venta_neta: number
}

/* ======================================================
   ENDPOINTS BASE
====================================================== */

const CLIENTES_BASE =
  "/magento/rest/default/V1/martech-ariztiacustomers/access/search"

const DETALLE_BASE =
  "/magento/rest/V1/martech-ariztiacustomers/orders/search"

/* ======================================================
   SORTING
====================================================== */

// CLIENTES → ordenar por fecha de creación ASC
const SORT_CLIENTES =
  "searchCriteria[sortOrders][0][field]=created_at" +
  "&searchCriteria[sortOrders][0][direction]=ASC"

// ÓRDENES → fecha_compra ASC, luego sap_id ASC
const SORT_ORDENES =
  "searchCriteria[sortOrders][0][field]=fecha_compra" +
  "&searchCriteria[sortOrders][0][direction]=ASC" +
  "&searchCriteria[sortOrders][1][field]=sap_id" +
  "&searchCriteria[sortOrders][1][direction]=ASC"

/* ======================================================
   NORMALIZADORES
====================================================== */

function mapOrdenDetalle(r: any): OrdenDetalle {
  return {
    sap_id: Number(r.sap_id ?? 0),
    customer_sap_id: r.customer_sap_id ?? null,
    fecha_compra: r.fecha_compra ?? "",
    email: r.email ?? "",
    status: r.status ?? "",
    razon_social: r.razon_social ?? null,
    rut_company: r.rut_company ?? null,
    sku: String(r.sku ?? ""),
    venta_neta: Number(r.venta_neta ?? 0),
  }
}

/* ======================================================
   FETCH PAGE FLEXIBLE
====================================================== */

async function fetchPage<T>(url: string, signal?: AbortSignal): Promise<T[]> {
  const res = await fetchJson<any>(url, { signal })

  if (Array.isArray(res?.items)) return res.items as T[]
  if (Array.isArray(res)) return res as T[]

  return []
}

/* ======================================================
   PAGINADOR TURBO ROBUSTO (con concurrencia)
//   - concurrency <= 1  → secuencial (igual que antes)
//   - concurrency > 1   → varias páginas en paralelo
====================================================== */

type FetchAllOptions = {
  signal?: AbortSignal
  /** Nº máximo de páginas en paralelo (1 = secuencial) */
  concurrency?: number
}

export async function fetchAllTurbo<T>(
  baseUrl: string,
  pageSize: number,
  maxPages: number,
  filtersQS: string,
  sortQS: string,
  uniqueKeyFn: (row: any) => string,
  tipo: "CLIENTES" | "ORDENES",
  options?: FetchAllOptions
): Promise<{ rows: T[]; rawCount: number; pages: number }> {
  const { signal, concurrency = 1 } = options ?? {}

  console.log(
    `[api] ${tipo} → Inicio extracción (pageSize=${pageSize}, maxPages=${maxPages}, concurrency=${concurrency})…`
  )

  const seenItems = new Set<string>()
  const rows: T[] = []

  let rawCount = 0
  let pagesVisited = 0

  // =========================
  // CAMINO SECUENCIAL (igual que antes)
  // =========================
  if (concurrency <= 1) {
    for (let page = 1; page <= maxPages; page++) {
      if (signal?.aborted) {
        console.warn(`[api] ${tipo} → abortado en página ${page}`)
        break
      }

      const url =
        `${baseUrl}?searchCriteria[currentPage]=${page}` +
        `&searchCriteria[pageSize]=${pageSize}` +
        (filtersQS ? `&${filtersQS}` : "") +
        `&${sortQS}`

      console.log(`[api] ${tipo} → solicitando página ${page} (sec)`)

      const pageRows = await fetchPage<T>(url, signal)

      if (!pageRows.length) {
        console.log(`[api] ${tipo} → página ${page} vacía, fin`)
        break
      }

      rawCount += pageRows.length
      pagesVisited++

      for (const r of pageRows as any[]) {
        const key = uniqueKeyFn(r)
        if (!seenItems.has(key)) {
          seenItems.add(key)
          rows.push(r as T)
        }
      }

      if (pageRows.length < pageSize) {
        console.log(`[api] ${tipo} → página ${page} < pageSize, fin`)
        break
      }
    }

    console.log(`[api] ${tipo} → Páginas leídas: ${pagesVisited}`)
    console.log(`[api] ${tipo} → Registros crudos: ${rawCount}`)
    console.log(`[api] ${tipo} → Final deduplicado: ${rows.length}`)
    return { rows, rawCount, pages: pagesVisited }
  }

  // =========================
  // CAMINO PARALELIZADO
  // =========================

  let nextPage = 1
  let maxPageLimit = maxPages

  async function worker(workerId: number) {
    while (true) {
      if (signal?.aborted) {
        console.warn(
          `[api] ${tipo} → worker ${workerId} abortado (signal.aborted)`
        )
        return
      }

      if (nextPage > maxPageLimit) {
        return
      }

      const page = nextPage++
      const url =
        `${baseUrl}?searchCriteria[currentPage]=${page}` +
        `&searchCriteria[pageSize]=${pageSize}` +
        (filtersQS ? `&${filtersQS}` : "") +
        `&${sortQS}`

      console.log(
        `[api] ${tipo} → [W${workerId}] solicitando página ${page} (par)`
      )

      const pageRows = await fetchPage<T>(url, signal)

      if (!pageRows.length) {
        console.log(
          `[api] ${tipo} → [W${workerId}] página ${page} vacía → recortando límite`
        )
        maxPageLimit = Math.min(maxPageLimit, page - 1)
        return
      }

      rawCount += pageRows.length
      pagesVisited++

      for (const r of pageRows as any[]) {
        const key = uniqueKeyFn(r)
        if (!seenItems.has(key)) {
          seenItems.add(key)
          rows.push(r as T)
        }
      }

      if (pageRows.length < pageSize) {
        console.log(
          `[api] ${tipo} → [W${workerId}] página ${page} < pageSize → recortando límite`
        )
        maxPageLimit = Math.min(maxPageLimit, page)
        return
      }
    }
  }

  const workers: Promise<void>[] = []
  const effectiveConcurrency = Math.max(1, Math.floor(concurrency))

  for (let i = 0; i < effectiveConcurrency; i++) {
    workers.push(worker(i + 1))
  }

  await Promise.all(workers)

  console.log(`[api] ${tipo} → Páginas leídas: ${pagesVisited}`)
  console.log(`[api] ${tipo} → Registros crudos: ${rawCount}`)
  console.log(`[api] ${tipo} → Final deduplicado: ${rows.length}`)

  return { rows, rawCount, pages: pagesVisited }
}

/* ======================================================
   DEDUPE GENÉRICO
====================================================== */

function dedupe<T>(rows: T[], keyFn: (r: any) => string): T[] {
  const seen = new Set<string>()
  const out: T[] = []

  for (const r of rows as any[]) {
    const k = keyFn(r)
    if (!seen.has(k)) {
      seen.add(k)
      out.push(r)
    }
  }
  return out
}

/* ======================================================
   CLIENTES — FULL
====================================================== */

const CLIENTES_PAGE_SIZE = 200
const CLIENTES_MAX_PAGES = 30

export async function getClientesAll(
  signal?: AbortSignal
): Promise<ClienteApi[]> {
  const { rows } = await fetchAllTurbo<ClienteApi>(
    CLIENTES_BASE,
    CLIENTES_PAGE_SIZE,
    CLIENTES_MAX_PAGES,
    "",
    SORT_CLIENTES,
    r => `${r.sap_id}|${r.created_at}`,
    "CLIENTES",
    {
      signal,
      concurrency: 1, // clientes secuencial (no es cuello de botella)
    }
  )

  return rows
}

/* ======================================================
   CLIENTES — INCREMENTAL (solo fecha)
====================================================== */

export async function getClientesDesde(
  fechaISO: string,
  signal?: AbortSignal
): Promise<ClienteApi[]> {
  const filters =
    `searchCriteria[filter_groups][0][filters][0][field]=created_at` +
    `&searchCriteria[filter_groups][0][filters][0][value]=${fechaISO} 00:00:00` +
    `&searchCriteria[filter_groups][0][filters][0][condition_type]=gteq`

  const { rows } = await fetchAllTurbo<ClienteApi>(
    CLIENTES_BASE,
    CLIENTES_PAGE_SIZE,
    CLIENTES_MAX_PAGES,
    filters,
    SORT_CLIENTES,
    r => `${r.sap_id}|${r.created_at}`,
    "CLIENTES",
    {
      signal,
      concurrency: 1,
    }
  )

  return rows
}

/* ======================================================
   CLIENTES — INCREMENTAL DUAL (fecha + id)
   (created_at > fecha) OR (created_at = fecha AND sap_id > lastId)
====================================================== */

export async function getClientesDesdeFechaYId(
  fechaISO: string,
  lastId: number,
  signal?: AbortSignal
): Promise<ClienteApi[]> {
  // ----------------------------------------
  // Query 1: created_at > fecha
  // ----------------------------------------
  const filtersQ1 =
    `searchCriteria[filter_groups][0][filters][0][field]=created_at` +
    `&searchCriteria[filter_groups][0][filters][0][value]=${fechaISO} 00:00:00` +
    `&searchCriteria[filter_groups][0][filters][0][condition_type]=gt`

  const pQ1 = fetchAllTurbo<ClienteApi>(
    CLIENTES_BASE,
    CLIENTES_PAGE_SIZE,
    CLIENTES_MAX_PAGES,
    filtersQ1,
    SORT_CLIENTES,
    r => `${r.sap_id}|${r.created_at}`,
    "CLIENTES",
    { signal, concurrency: 1 }
  )

  // ----------------------------------------
  // Query 2: (created_at = fecha AND sap_id > lastId)
  // ----------------------------------------
  const filtersQ2 =
    `searchCriteria[filter_groups][0][filters][0][field]=created_at` +
    `&searchCriteria[filter_groups][0][filters][0][value]=${fechaISO} 00:00:00` +
    `&searchCriteria[filter_groups][0][filters][0][condition_type]=eq` +
    `&searchCriteria[filter_groups][1][filters][0][field]=sap_id` +
    `&searchCriteria[filter_groups][1][filters][0][value]=${lastId}` +
    `&searchCriteria[filter_groups][1][filters][0][condition_type]=gt`

  const pQ2 = fetchAllTurbo<ClienteApi>(
    CLIENTES_BASE,
    CLIENTES_PAGE_SIZE,
    CLIENTES_MAX_PAGES,
    filtersQ2,
    SORT_CLIENTES,
    r => `${r.sap_id}|${r.created_at}`,
    "CLIENTES",
    { signal, concurrency: 1 }
  )

  const [q1, q2] = await Promise.all([pQ1, pQ2])

  console.log(
    `[api] CLIENTES dual → Q1>fecha: ${q1.rows.length} · Q2=fecha&sap_id>${lastId}: ${q2.rows.length}`
  )

  // Unión deduplicada
  return dedupe<ClienteApi>(
    [...q1.rows, ...q2.rows],
    r => `${r.sap_id}|${r.created_at}`
  )
}

/* ======================================================
   ÓRDENES — FULL (paginado)
   (puede dejarse como fallback, aunque la estrategia principal
    será por Excel + IDs desde otros módulos)
====================================================== */

const ORDENES_PAGE_SIZE = 500
const ORDENES_MAX_PAGES = 200
const ORDENES_CONCURRENCY = 5 // ajustable (3–6 típico)

export async function getOrdenesDetalleAll(
  signal?: AbortSignal
): Promise<OrdenDetalle[]> {
  const { rows } = await fetchAllTurbo<any>(
    DETALLE_BASE,
    ORDENES_PAGE_SIZE,
    ORDENES_MAX_PAGES,
    "",
    SORT_ORDENES,
    r => `${r.sap_id}|${r.fecha_compra}|${r.sku}`,
    "ORDENES",
    {
      signal,
      concurrency: ORDENES_CONCURRENCY,
    }
  )

  return rows.map(mapOrdenDetalle)
}

/* ======================================================
   ÓRDENES — INCREMENTAL (solo fecha_compra)
====================================================== */

export async function getOrdenesDetalleDesde(
  fechaISO: string,
  signal?: AbortSignal
): Promise<OrdenDetalle[]> {
  const filters =
    `searchCriteria[filter_groups][0][filters][0][field]=fecha_compra` +
    `&searchCriteria[filter_groups][0][filters][0][value]=${fechaISO} 00:00:00` +
    `&searchCriteria[filter_groups][0][filters][0][condition_type]=gteq`

  const { rows } = await fetchAllTurbo<any>(
    DETALLE_BASE,
    ORDENES_PAGE_SIZE,
    ORDENES_MAX_PAGES,
    filters,
    SORT_ORDENES,
    r => `${r.sap_id}|${r.fecha_compra}|${r.sku}`,
    "ORDENES",
    {
      signal,
      concurrency: ORDENES_CONCURRENCY,
    }
  )

  return rows.map(mapOrdenDetalle)
}

/* ======================================================
   ÓRDENES — INCREMENTAL DUAL (fecha_compra + sap_id)
   (fecha_compra > fecha) OR (fecha_compra = fecha AND sap_id > lastId)
   → equivalente a la estrategia de clientes, pero aplicada a órdenes
====================================================== */

export async function getOrdenesDetalleDesdeFechaYId(
  fechaISO: string,
  lastSapId: number,
  signal?: AbortSignal
): Promise<OrdenDetalle[]> {
  // Q1: fecha_compra > fechaISO
  const filtersQ1 =
    `searchCriteria[filter_groups][0][filters][0][field]=fecha_compra` +
    `&searchCriteria[filter_groups][0][filters][0][value]=${fechaISO} 00:00:00` +
    `&searchCriteria[filter_groups][0][filters][0][condition_type]=gt`

  const pQ1 = fetchAllTurbo<any>(
    DETALLE_BASE,
    ORDENES_PAGE_SIZE,
    ORDENES_MAX_PAGES,
    filtersQ1,
    SORT_ORDENES,
    r => `${r.sap_id}|${r.fecha_compra}|${r.sku}`,
    "ORDENES",
    { signal, concurrency: ORDENES_CONCURRENCY }
  )

  // Q2: fecha_compra = fechaISO AND sap_id > lastSapId
  const filtersQ2 =
    `searchCriteria[filter_groups][0][filters][0][field]=fecha_compra` +
    `&searchCriteria[filter_groups][0][filters][0][value]=${fechaISO} 00:00:00` +
    `&searchCriteria[filter_groups][0][filters][0][condition_type]=eq` +
    `&searchCriteria[filter_groups][1][filters][0][field]=sap_id` +
    `&searchCriteria[filter_groups][1][filters][0][value]=${lastSapId}` +
    `&searchCriteria[filter_groups][1][filters][0][condition_type]=gt`

  const pQ2 = fetchAllTurbo<any>(
    DETALLE_BASE,
    ORDENES_PAGE_SIZE,
    ORDENES_MAX_PAGES,
    filtersQ2,
    SORT_ORDENES,
    r => `${r.sap_id}|${r.fecha_compra}|${r.sku}`,
    "ORDENES",
    { signal, concurrency: ORDENES_CONCURRENCY }
  )

  const [q1, q2] = await Promise.all([pQ1, pQ2])

  console.log(
    `[api] ORDENES dual → Q1>fecha: ${q1.rows.length} · Q2=fecha&sap_id>${lastSapId}: ${q2.rows.length}`
  )

  const mergedRaw = dedupe<any>(
    [...q1.rows, ...q2.rows],
    r => `${r.sap_id}|${r.fecha_compra}|${r.sku}`
  )

  return mergedRaw.map(mapOrdenDetalle)
}

/* ======================================================
   ÓRDENES — POR LISTA DE IDs SAP (para estrategia Excel)
   Recibe Num Pedido Sap desde orders.xlsx y completa datos
   usando el endpoint de órdenes.
====================================================== */

export async function getOrdenesDetallePorSapIds(
  sapIds: Array<string | number>,
  signal?: AbortSignal
): Promise<OrdenDetalle[]> {
  // Normalizar / limpiar IDs
  const cleanedIds = Array.from(
    new Set(
      sapIds
        .map(x => Number(x))
        .filter(x => Number.isFinite(x))
    )
  )

  if (!cleanedIds.length) {
    console.warn("[api] ORDENES por IDs → lista vacía o inválida")
    return []
  }

  const results: OrdenDetalle[] = []
  const seen = new Set<string>()

  let index = 0
  const concurrency = Math.min(ORDENES_CONCURRENCY, cleanedIds.length)

  async function worker(workerId: number) {
    while (true) {
      if (signal?.aborted) {
        console.warn(
          `[api] ORDENES por IDs → worker ${workerId} abortado (signal.aborted)`
        )
        return
      }

      const current = index++
      if (current >= cleanedIds.length) return

      const sapId = cleanedIds[current]

      const url =
        `${DETALLE_BASE}?searchCriteria[pageSize]=5` +
        `&searchCriteria[filter_groups][0][filters][0][field]=sap_id` +
        `&searchCriteria[filter_groups][0][filters][0][value]=${sapId}` +
        `&searchCriteria[filter_groups][0][filters][0][condition_type]=eq` +
        `&${SORT_ORDENES}`

      console.log(
        `[api] ORDENES por IDs → [W${workerId}] buscando sap_id=${sapId}`
      )

      const pageRows = await fetchPage<any>(url, signal)

      for (const r of pageRows) {
        const key = `${r.sap_id}|${r.fecha_compra}|${r.sku}`
        if (!seen.has(key)) {
          seen.add(key)
          results.push(mapOrdenDetalle(r))
        }
      }
    }
  }

  const workers: Promise<void>[] = []
  for (let i = 0; i < concurrency; i++) {
    workers.push(worker(i + 1))
  }

  await Promise.all(workers)

  console.log(
    `[api] ORDENES por IDs → IDs solicitados: ${cleanedIds.length} · resultados: ${results.length}`
  )

  return results
}

/* ======================================================
   EXPORTS ALIASES
====================================================== */

// CLIENTES
export const apiFetchClientesAll = getClientesAll
export const apiFetchClientesByCreatedSince = getClientesDesde
export const apiFetchClientesDual = getClientesDesdeFechaYId

// ÓRDENES
export const apiFetchOrdenesAll = getOrdenesDetalleAll
export const apiFetchOrdenesDesde = getOrdenesDetalleDesde
export const apiFetchOrdenesDual = getOrdenesDetalleDesdeFechaYId
export const apiFetchOrdenesBySapIds = getOrdenesDetallePorSapIds
