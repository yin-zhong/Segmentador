// src/lib/segmentadorData.ts
// ======================================================
// DECLARACIONES GLOBALES
// ======================================================

import { loadClientesMerged } from "./localLoader"
import { fetchNewClientes } from "./incrementalFetcher"
import {
  loadDetalleOrdenesAll,
  loadDetalleOrdenesDesde,
  mergeDetalleOrdenes,
  type OrdenDetalle,
} from "./detalleLoader"


import ProcesadorWorker from "../workers/procesamiento.worker.ts?worker"


// ======================================================
// TIPOS
// ======================================================
export type ClienteBase = {
  "Identificador Cliente": string
  "RUT": string
  "Nombre": string
  "Email": string
  "Fecha Creación": string
  total_compras?: number
  fecha_primera_compra?: string
}

// OrdenBase se mantiene igual que antes (el worker espera esto)
export type OrdenBase = {
  "Solicitante": string         // customer_sap_id normalizado
  "Doc. Venta": string          // sap_id u order_id (referencia de la orden)
  "Fecha Creación": string      // fecha_compra (YYYY-MM-DD)
  "Total Facturado": number     // venta_neta
}

// ======================================================
// HELPERS DE NORMALIZACIÓN
// ======================================================
function normalizeId(v: unknown): string {
  if (!v) return ""
  return String(v)
    .trim()
    .replace(/\./g, "")
    .replace(/^0+/, "") // quita ceros a la izquierda
}

function normalizeISO(s?: string | null): string {
  return s ? String(s).substring(0, 10) : ""
}

function isoToNumber(iso: string): number {
  return iso ? Number(iso.replace(/-/g, "")) : 0
}

// ======================================================
// CACHES EN MEMORIA
// ======================================================
let ordenesCache: OrdenBase[] | null = null
let clientesCache: ClienteBase[] | null = null

let ordenesPromise: Promise<OrdenBase[]> | null = null
let clientesPromise: Promise<ClienteBase[]> | null = null

// ======================================================
// FETCH ÓRDENES (GRID DETALLE + INCREMENTAL)
// ======================================================
async function internalFetchOrdenes(): Promise<OrdenBase[]> {
  console.time("[segmentadorData] loadDetalleOrdenesAll")
  let detalle: OrdenDetalle[] = await loadDetalleOrdenesAll()
  console.timeEnd("[segmentadorData] loadDetalleOrdenesAll")

  if (!detalle.length) {
    console.log("[segmentadorData] No hay detalle de órdenes en cache/API.")
    return []
  }

  // 1) Calcular fecha máxima de compra en el grid actual
  let maxFechaNum = 0
  for (const r of detalle) {
    const iso = normalizeISO(r.fecha_compra)
    const num = isoToNumber(iso)
    if (num > maxFechaNum) maxFechaNum = num
  }

  let maxISO = ""
  if (maxFechaNum > 0) {
    const s = String(maxFechaNum)
    maxISO = `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`
  }

  // 2) Intentar traer incrementales desde la última fecha
  if (maxISO) {
    console.time("[segmentadorData] loadDetalleOrdenesDesde (incremental)")
    const nuevos = await loadDetalleOrdenesDesde(maxISO)
    console.timeEnd("[segmentadorData] loadDetalleOrdenesDesde (incremental)")

    if (nuevos.length > 0) {
      console.log(
        `[segmentadorData] Incrementales de detalle recibidos: ${nuevos.length}`
      )
      detalle = mergeDetalleOrdenes(detalle, nuevos)
    }
  }

  console.log("[segmentadorData] Órdenes detalle totales:", detalle.length)

  // 3) Mapear OrdenDetalle → OrdenBase, descartando customer_sap_id nulos
  const mapped: OrdenBase[] = detalle
    .filter((r) => r.customer_sap_id) // descartamos null / vacío
    .map((r) => {
      const solicitante = normalizeId(r.customer_sap_id)
      const fecha = normalizeISO(r.fecha_compra)

      return {
        "Solicitante": solicitante,
        "Doc. Venta": String(r.sap_id ?? ""),
        "Fecha Creación": fecha,
        "Total Facturado": Number(r.venta_neta ?? 0),
      }
    })
    .filter((o) => o["Solicitante"] && o["Fecha Creación"])

  console.log(
    "[segmentadorData] Órdenes mapeadas con solicitante válido:",
    mapped.length
  )

  return mapped
}

export function fetchOrdenesBase(): Promise<OrdenBase[]> {
  if (ordenesCache) return Promise.resolve(ordenesCache)
  if (ordenesPromise) return ordenesPromise

  ordenesPromise = internalFetchOrdenes().then((res) => {
    ordenesCache = res
    return res
  })
  return ordenesPromise
}


// ======================================================
// FETCH + PROCESAMIENTO DE CLIENTES
// ======================================================
async function internalFetchClientes(): Promise<ClienteBase[]> {
  console.time("[segmentadorData] internalFetchClientes total")

  // 1) CLIENTES BASE (Excel)
  console.time("[segmentadorData] loadClientesMerged")
  let baseClientes = await loadClientesMerged()
  console.timeEnd("[segmentadorData] loadClientesMerged")

  baseClientes = baseClientes.filter((c) => c["Identificador Cliente"])
  console.log("[segmentadorData] Clientes base (Excel) sin métricas:", baseClientes.length)

  // 1.b) CLIENTES INCREMENTALES (endpoint) → unión Excel + API
  let clientesUnidos: ClienteBase[] = baseClientes

  if (baseClientes.length > 0) {
    let maxFechaNum = 0
    for (const c of baseClientes) {
      const iso = normalizeISO(c["Fecha Creación"])
      const n = isoToNumber(iso)
      if (n > maxFechaNum) maxFechaNum = n
    }

    let maxClienteISO = ""
    if (maxFechaNum > 0) {
      const s = String(maxFechaNum)
      maxClienteISO = `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`
    }

    if (maxClienteISO) {
      try {
        console.time("[segmentadorData] fetchNewClientes (incremental)")
        const nuevos = await fetchNewClientes(maxClienteISO)
        console.timeEnd("[segmentadorData] fetchNewClientes (incremental)")

        const baseIds = new Set(
          baseClientes.map((c) => normalizeId(c["Identificador Cliente"]))
        )

        const nuevosFiltrados = nuevos.filter((c) => {
          const idNorm = normalizeId(c["Identificador Cliente"])
          return idNorm && !baseIds.has(idNorm)
        })

        if (nuevosFiltrados.length > 0) {
          console.log(
            `[segmentadorData] Clientes incrementales agregados: ${nuevosFiltrados.length}`
          )
          clientesUnidos = [...baseClientes, ...nuevosFiltrados]
        }
      } catch (e) {
        console.warn("[segmentadorData] Error en fetchNewClientes:", e)
      }
    }
  }

  console.log(
    "[segmentadorData] Clientes totales sin métricas (Excel + API):",
    clientesUnidos.length
  )

  if (clientesUnidos.length === 0) {
    console.timeEnd("[segmentadorData] internalFetchClientes total")
    return []
  }

  // 2) ÓRDENES DETALLE (ya mapeadas a OrdenBase)
  const ordenes = await fetchOrdenesBase()
  console.log("[segmentadorData] Órdenes totales (mapeadas):", ordenes.length)

  if (ordenes.length === 0) {
    console.timeEnd("[segmentadorData] internalFetchClientes total")
    return clientesUnidos
  }

  // ====================================================
  // 3) IDENTIFICAR SOLICITANTES QUE COINCIDEN
  // ====================================================
  const clientIdSet = new Set(
    clientesUnidos.map((c) => normalizeId(c["Identificador Cliente"]))
  )

  console.log(
    "[segmentadorData] Ejemplo de IDs de clientes:",
    [...clientIdSet].slice(0, 10)
  )

  console.time("[segmentadorData] filter ordenes relevantes")
  const ordenesRelevantes = ordenes.filter((o) =>
    clientIdSet.has(normalizeId(o["Solicitante"]))
  )
  console.timeEnd("[segmentadorData] filter ordenes relevantes")

  console.log(
    "[segmentadorData] Órdenes relevantes (solo clientes conocidos):",
    ordenesRelevantes.length
  )
  console.log(
    "[segmentadorData] Ejemplos solicitantes relevantes:",
    ordenesRelevantes.slice(0, 10).map((o) => o["Solicitante"])
  )

  // ====================================================
  // 4) PROCESAR EN WORKER (métrica por cliente)
  // ====================================================
  console.time("[segmentadorData] worker total")
  const worker = new ProcesadorWorker()

  const enriched = await new Promise<ClienteBase[]>((resolve) => {
    worker.onmessage = (ev: MessageEvent) => {
      if (ev.data.type === "resultado") {
        console.timeEnd("[segmentadorData] worker total")
        resolve(ev.data.enriched as ClienteBase[])
        worker.terminate()
      }
    }

    worker.postMessage({
      type: "procesar",
      ordenes: ordenesRelevantes,
      clientes: clientesUnidos,
    })
  })

  console.timeEnd("[segmentadorData] internalFetchClientes total")
  return enriched
}

export function fetchClientesBase(): Promise<ClienteBase[]> {
  if (clientesCache) return Promise.resolve(clientesCache)
  if (clientesPromise) return clientesPromise

  clientesPromise = internalFetchClientes().then((res) => {
    clientesCache = res
    return res
  })

  return clientesPromise
}

// ======================================================
// WARMUP
// ======================================================
export function warmupSegmentadorData() {
  if (clientesCache) {
    console.log("[segmentadorData] Cache de clientes ya caliente.")
    return
  }

  console.log("[segmentadorData] Warm-up iniciado...")
  fetchClientesBase()
    .then(() => console.log("[segmentadorData] Warm-up completado."))
    .catch((err) => console.error("[segmentadorData] Warm-up falló:", err))
}
