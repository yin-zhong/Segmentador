// ======================================================
// src/lib/segmentadorData.ts — PRO con progreso y bloqueo inteligente
// ======================================================

import { loadClientesMerged, loadOrdenesMerged } from "./localLoader"

import {
  fetchIncrementalesClientes,
  fetchIncrementalesClientesSoloFecha,
  fetchIncrementalesOrdenes,
  fetchIncrementalesOrdenesDesdeFechaYId,
} from "./incrementalFetcher"

import {
  onOrdenesProgress,
  type OrdenesProgressEvent, // ✅ tipo real
} from "./detalleLoader"

import { normalizeId, normalizeISO, maxIsoDate } from "./utils"

import ProcesadorWorker from "../workers/procesamiento.worker.ts?worker"

// ======================================================
// TIPOS PÚBLICOS
// ======================================================

export type ClienteBase = {
  "Identificador Cliente": string
  "RUT": string
  "Nombre": string
  "Email": string
  "Fecha Creación": string
  total_compras: number
  fecha_primera_compra: string | null
  // el worker puede agregar más campos (fecha_ultima_compra, compro, etc.)
}

export type OrdenBase = {
  "Solicitante": string        // == ID SAP Cliente
  "Doc. Venta": string         // == Num Pedido Sap
  "Fecha Creación": string
  "Total Facturado": number
}

export type ClienteEnriquecido = ClienteBase

export type { OrdenesProgressEvent } // 👈 export real del tipo

// ======================================================
// CACHES
// ======================================================

let clientesBasicos: ClienteBase[] | null = null
let clientesBasicosPromise: Promise<ClienteBase[]> | null = null

let ordenesCache: OrdenBase[] | null = null
let ordenesPromise: Promise<OrdenBase[]> | null = null

let clientesEnriquecidos: ClienteEnriquecido[] | null = null
let clientesEnriquecidosPromise: Promise<ClienteEnriquecido[]> | null = null

// ======================================================
// EVENTO: clientes listos
// ======================================================

const clientesReadySubs = new Set<() => void>()

export function onClientesReady(cb: () => void) {
  if (clientesEnriquecidos) {
    cb()
    return () => {}
  }
  clientesReadySubs.add(cb)
  return () => clientesReadySubs.delete(cb)
}

function emitClientesReady() {
  clientesReadySubs.forEach((cb) => cb())
}

// ======================================================
// LOGS DE PROGRESO DE ÓRDENES (desde detalleLoader)
// ======================================================

onOrdenesProgress((p) => {
  const msg =
    `[segmentadorData] ÓRDENES → ${p.phase}: ${p.message}` +
    (p.total != null ? ` | total=${p.total}` : "") +
    (p.elapsedMs != null ? ` | ${p.elapsedMs.toFixed(0)} ms` : "")

  console.log(msg)
})

// ======================================================
// CLIENTES BÁSICOS
// ======================================================

async function internalFetchClientesBasicos(): Promise<ClienteBase[]> {
  console.time("[segmentadorData] Excel clientes")
  const excel = await loadClientesMerged()
  console.timeEnd("[segmentadorData] Excel clientes")

  console.log("[segmentadorData] Excel CLIENTES (crudos):", excel.length)

  const maxISO = maxIsoDate(excel as any[], "Fecha Creación")
  let unidos = [...excel]

  if (maxISO) {
    const delDia = excel.filter(
      (c) => String(c["Fecha Creación"]).slice(0, 10) === maxISO
    )
    const lastId =
      delDia.length > 0
        ? Math.max(
            ...delDia.map(
              (c) => Number(normalizeId(c["Identificador Cliente"])) || 0
            )
          )
        : 0

    console.log(
      `[segmentadorData] Incremental dual CLIENTES → fecha=${maxISO} | lastId=${lastId}`
    )

    console.time("[segmentadorData] Incremental clientes")

    const nuevos =
      lastId > 0
        ? await fetchIncrementalesClientes(maxISO, lastId)
        : await fetchIncrementalesClientesSoloFecha(maxISO)

    console.timeEnd("[segmentadorData] Incremental clientes")
    console.log(
      "[segmentadorData] Incremental CLIENTES recibidos (endpoint):",
      nuevos.length
    )

    const ids = new Set(
      unidos.map((c) => normalizeId(c["Identificador Cliente"]))
    )
    let added = 0

    for (const c of nuevos) {
      const id = normalizeId(c["Identificador Cliente"])
      if (id && !ids.has(id)) {
        unidos.push(c)
        ids.add(id)
        added++
      }
    }

    console.log("[segmentadorData] Clientes incrementales agregados:", added)
  }

  clientesBasicos = unidos.map((c) => ({
    ...c,
    total_compras: 0,
    fecha_primera_compra: null,
  }))

  return clientesBasicos
}

export function fetchClientesBasicos(): Promise<ClienteBase[]> {
  if (clientesBasicosPromise) return clientesBasicosPromise
  clientesBasicosPromise = internalFetchClientesBasicos()
  return clientesBasicosPromise
}

// ======================================================
// ÓRDENES (Excel + incremental dual desde API)
//   + limpieza:
//     - sin Num Pedido Sap
//     - sin ID SAP Cliente
//     - sin Status = "canceled"
//   + logs detallados
// ======================================================

async function internalFetchOrdenes(): Promise<OrdenBase[]> {
  console.time("[segmentadorData] Excel órdenes")
  const excel: any[] = await loadOrdenesMerged()
  console.timeEnd("[segmentadorData] Excel órdenes")

  // 1) LOG: total de filas extraídas desde Excel
  console.log(
    "[segmentadorData] ÓRDENES Excel → filas crudas:",
    excel.length
  )

  // 🔥 Limpieza base:
  // - eliminar filas sin Num Pedido Sap (Doc. Venta)
  // - eliminar filas sin ID SAP Cliente (Solicitante)
  // - eliminar filas con Status = "canceled"
  const cleanedExcel = excel.filter((o) => {
    const idSapCliente = normalizeId(o["Solicitante"] ?? "")
    const numPedidoSap = normalizeId(o["Doc. Venta"] ?? "")
    const status = String(o["Status"] ?? "").trim().toLowerCase()

    if (status === "canceled") return false
    return !!idSapCliente && !!numPedidoSap
  })

  // 2) LOG: cuántas órdenes quedaron después de la limpieza
  console.log(
    "[segmentadorData] ÓRDENES Excel → filas tras limpieza (ID SAP Cliente + Num Pedido Sap presentes, Status != canceled):",
    cleanedExcel.length
  )

  let unidos: OrdenBase[] = cleanedExcel.map((o) => ({
    // ID SAP Cliente
    "Solicitante": normalizeId(o["Solicitante"] ?? ""),
    // Num Pedido Sap
    "Doc. Venta": String(o["Doc. Venta"] ?? ""),
    "Fecha Creación": normalizeISO(
      o["Fecha Creación"] ?? o["Fecha Compra"] ?? ""
    ),
    "Total Facturado": Number(o["Total Facturado"] ?? o["Total Neto"] ?? 0),
  }))

  const maxISO = maxIsoDate(unidos as any[], "Fecha Creación")

  if (maxISO) {
    const delDia = unidos.filter(
      (o) => String(o["Fecha Creación"]).slice(0, 10) === maxISO
    )

    // lastSapId basado en Num Pedido Sap (Doc. Venta)
    const lastSapId =
      delDia.length > 0
        ? Math.max(
            ...delDia.map(
              (o) => Number(normalizeId(o["Doc. Venta"])) || 0
            )
          )
        : 0

    console.log(
      `[segmentadorData] Incremental dual ÓRDENES → fecha=${maxISO} | lastSapId=${lastSapId}`
    )

    console.time("[segmentadorData] Incremental órdenes")

    const nuevosDetalle =
      lastSapId > 0
        ? await fetchIncrementalesOrdenesDesdeFechaYId(maxISO, lastSapId)
        : await fetchIncrementalesOrdenes(maxISO)

    console.timeEnd("[segmentadorData] Incremental órdenes")

    // 3) LOG: cuántos registros llegaron desde el endpoint (sin mapear)
    console.log(
      "[segmentadorData] Incremental ÓRDENES (endpoint) → registros crudos:",
      nuevosDetalle.length
    )

    // 🔥 Limpieza también en incrementales:
    //   - eliminar órdenes sin sap_id (Num Pedido Sap)
    //   - sin customer_sap_id (ID SAP Cliente)
    //   - con status = "canceled"
    const nuevos: OrdenBase[] = nuevosDetalle
      .filter((r) => {
        const hasCliente = !!normalizeId(r.customer_sap_id ?? "")
        const hasOrden = Number(r.sap_id ?? 0) > 0
        const status = String(r.status ?? "").trim().toLowerCase()
        if (status === "canceled") return false
        return hasCliente && hasOrden
      })
      .map((r) => ({
        // ID SAP Cliente
        "Solicitante": normalizeId(r.customer_sap_id ?? ""),
        // Num Pedido Sap
        "Doc. Venta": String(r.sap_id ?? ""),
        "Fecha Creación": normalizeISO(r.fecha_compra),
        "Total Facturado": Number(r.venta_neta ?? 0),
      }))

    // LOG extra: cuántos quedaron después de la limpieza del endpoint
    console.log(
      "[segmentadorData] Incremental ÓRDENES (endpoint) → registros tras limpieza (Status != canceled):",
      nuevos.length
    )

    const existing = new Set(unidos.map((o) => String(o["Doc. Venta"])))
    let added = 0

    for (const o of nuevos) {
      const key = String(o["Doc. Venta"])
      if (key && !existing.has(key)) {
        existing.add(key)
        unidos.push(o)
        added++
      }
    }

    // LOG: cuántos se integraron finalmente a la base unificada
    console.log(
      "[segmentadorData] ÓRDENES incrementales agregadas a la base:",
      added
    )
  }

  console.log(
    "[segmentadorData] ÓRDENES base final (Excel + endpoint, sin canceled):",
    unidos.length
  )

  ordenesCache = unidos
  return unidos
}

export function fetchOrdenesBase(): Promise<OrdenBase[]> {
  if (ordenesPromise) return ordenesPromise
  ordenesPromise = internalFetchOrdenes()
  return ordenesPromise
}

// ======================================================
// WORKER DE ENRIQUECIMIENTO
// ======================================================

async function enrichWithWorker(
  clientes: ClienteBase[],
  ordenes: OrdenBase[]
): Promise<ClienteEnriquecido[]> {
  console.time("[segmentadorData] Worker")

  const worker = new ProcesadorWorker()

  const enriched = await new Promise<ClienteEnriquecido[]>((resolve) => {
    worker.onmessage = (ev: MessageEvent) => {
      if (ev.data.type === "resultado") {
        console.timeEnd("[segmentadorData] Worker")
        worker.terminate()
        resolve(ev.data.enriched as ClienteEnriquecido[])
      }
    }

    worker.postMessage({
      type: "procesar",
      clientes,
      ordenes,
    })
  })

  return enriched
}

// ======================================================
// CLIENTES ENRIQUECIDOS (con bloqueo inteligente)
// ======================================================

export async function fetchClientesBase(): Promise<ClienteEnriquecido[]> {
  if (clientesEnriquecidos) return clientesEnriquecidos

  const basicos = clientesBasicos ?? (await fetchClientesBasicos())
  const ordenes = ordenesCache ?? (await fetchOrdenesBase())

  if (!clientesEnriquecidosPromise) {
    clientesEnriquecidosPromise = enrichWithWorker(basicos, ordenes).then(
      (final) => {
        clientesEnriquecidos = final
        emitClientesReady()
        return final
      }
    )
  }

  return clientesEnriquecidosPromise
}

// ======================================================
// WARM-UP
// ======================================================

let warmupPromise: Promise<void> | null = null

export function warmupSegmentadorDataTurbo(): Promise<void> {
  if (warmupPromise) return warmupPromise

  warmupPromise = (async () => {
    console.log("[segmentadorData] Warm-up TURBO iniciando…")

    const pClientes = fetchClientesBasicos()
    const pOrdenes = fetchOrdenesBase()

    await Promise.all([pClientes, pOrdenes])

    // Dispara el enriquecimiento en segundo plano
    fetchClientesBase().catch(() => {})
  })()

  return warmupPromise
}

export const warmupSegmentadorData = warmupSegmentadorDataTurbo

// == REEXPORTAR EVENTOS PARA ACTIVADOS ==
export { onOrdenesProgress, onOrdenesReady } from "./detalleLoader"
