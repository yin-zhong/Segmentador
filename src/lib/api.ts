// src/lib/api.ts
import { fetchJson } from "@/lib/http"
import type { ClienteApi } from "@/lib/models"

/* ======================================================
   TIPOS
====================================================== */

export type OrdenDetalle = {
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

type MagentoList<T> = {
  items: T[]
  total_count: number
}

/* ======================================================
   SEARCHCRITERIA HELPERS
====================================================== */

function buildSearchCriteriaQS(params: {
  currentPage?: number
  pageSize?: number
  filters?: Array<{ field: string; value: string | number; condition?: string }>
}) {
  const cp = params.currentPage ?? 1
  const ps = params.pageSize ?? 200

  const qs: string[] = [
    `searchCriteria[currentPage]=${cp}`,
    `searchCriteria[pageSize]=${ps}`,
  ]

  if (params.filters?.length) {
    params.filters.forEach((f, idx) => {
      const cond = f.condition ?? "eq"
      qs.push(
        `searchCriteria[filter_groups][0][filters][${idx}][field]=${encodeURIComponent(f.field)}`
      )
      qs.push(
        `searchCriteria[filter_groups][0][filters][${idx}][value]=${encodeURIComponent(String(f.value))}`
      )
      qs.push(
        `searchCriteria[filter_groups][0][filters][${idx}][condition_type]=${encodeURIComponent(cond)}`
      )
    })
  }

  return qs.join("&")
}

async function fetchMagentoPage<T>(
  urlBase: string,
  opts: {
    currentPage?: number
    pageSize?: number
    filters?: Array<{ field: string; value: string | number; condition?: string }>
    signal?: AbortSignal
  }
) {
  const qs = buildSearchCriteriaQS({
    currentPage: opts.currentPage ?? 1,
    pageSize: opts.pageSize ?? 200,
    filters: opts.filters,
  })
  const url = `${urlBase}?${qs}`
  return fetchJson<MagentoList<T>>(url, { signal: opts.signal })
}

async function fetchAllPages<T>(
  urlBase: string,
  pageSize = 200,
  maxPages = 500,
  signal?: AbortSignal,
  filters?: Array<{ field: string; value: string | number; condition?: string }>
): Promise<T[]> {
  const out: T[] = []
  let page = 1
  let total = Infinity

  while (page <= maxPages && out.length < total) {
    const res = await fetchMagentoPage<T>(urlBase, {
      currentPage: page,
      pageSize,
      signal,
      filters,
    })

    const items = res.items ?? []
    total = Number.isFinite(res.total_count) ? res.total_count : total

    out.push(...items)

    if (items.length < pageSize) break
    page += 1
  }

  return out
}

/* ======================================================
   CLIENTES (ACCESS SEARCH)
====================================================== */

const CLIENTES_BASE = "/magento/rest/V1/martech-ariztiacustomers/access/search"

// Todos los clientes
export async function apiFetchClientesAll(
  signal?: AbortSignal
): Promise<ClienteApi[]> {
  return fetchAllPages<ClienteApi>(CLIENTES_BASE, 200, 500, signal)
}

// Incremental de clientes desde created_at >= fromISO
export async function apiFetchClientesByCreatedSince(
  isoYYYYMMDD: string,
  signal?: AbortSignal
): Promise<ClienteApi[]> {
  return fetchAllPages<ClienteApi>(
    CLIENTES_BASE,
    200,
    500,
    signal,
    [
      {
        field: "created_at",
        value: `${isoYYYYMMDD} 00:00:00`,
        condition: "gteq",
      },
    ]
  )
}

/* ======================================================
   DETALLE DE ÓRDENES (GRID)
====================================================== */

const DETALLE_BASE =
  "/rest/default/V1/martech-ariztiacustomers/orders/search?searchCriteria[currentPage]=1&searchCriteria[pageSize]=1"

function mapOrdenDetalle(raw: any): OrdenDetalle {
  return {
    sap_id: Number(raw.sap_id ?? 0),
    customer_sap_id: raw.customer_sap_id ?? null,
    fecha_compra: raw.fecha_compra ?? "",
    email: raw.email ?? "",
    status: raw.status ?? "",
    razon_social: raw.razon_social ?? null,
    rut_company: raw.rut_company ?? null,
    sku: String(raw.sku ?? ""),
    venta_neta: Number(raw.venta_neta ?? 0),
  }
}

// Todas las filas del grid
export async function apiFetchDetalleOrdenesAll(
  signal?: AbortSignal
): Promise<OrdenDetalle[]> {
  const rows = await fetchAllPages<any>(DETALLE_BASE, 200, 500, signal)
  console.log(`[api] Grid detalle total recibido: ${rows.length}`)
  return rows.map(mapOrdenDetalle)
}

// Incremental por fecha_compra >= desdeISO (hasta hoy lo manejamos afuera)
export async function apiFetchDetalleOrdenesSince(
  desdeISO: string,
  signal?: AbortSignal
): Promise<OrdenDetalle[]> {
  const rows = await fetchAllPages<any>(
    DETALLE_BASE,
    200,
    500,
    signal,
    [
      { field: "fecha_compra", value: `${desdeISO}`, condition: "gteq" },
    ]
  )

  console.log(`[api] Incremental grid desde ${desdeISO}: ${rows.length}`)
  return rows.map(mapOrdenDetalle)
}

/* ======================================================
   ALIAS FRIENDLY
====================================================== */

export async function getClientes(signal?: AbortSignal) {
  return apiFetchClientesAll(signal)
}

export async function getOrdenesDetalle(signal?: AbortSignal) {
  return apiFetchDetalleOrdenesAll(signal)
}

export async function getOrdenesDetalleDesde(
  desdeISO: string,
  signal?: AbortSignal
) {
  return apiFetchDetalleOrdenesSince(desdeISO, signal)
}

export { buildSearchCriteriaQS, fetchAllPages }
