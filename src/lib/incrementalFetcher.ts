// ======================================================
// src/lib/incrementalFetcher.ts — Versión DUAL (fecha + ID)
// ======================================================

import {
  getClientesDesde,
  getClientesDesdeFechaYId,
  getOrdenesDetalleDesde,
  getOrdenesDetalleDesdeFechaYId,
  getOrdenesDetallePorSapIds,
  type ClienteApi,
  type OrdenDetalle,
} from "./api"

/* ============================================================================
   TIPOS LOCALES — usados internamente por segmentadorData
============================================================================ */

export type LocalCliente = {
  "Identificador Cliente": string
  "RUT": string
  "Nombre": string
  "Email": string
  "Fecha Creación": string
  total_compras: number
  fecha_primera_compra: string | undefined
}

export type LocalOrdenDetalle = OrdenDetalle

/* ============================================================================
   MAPEO — ClienteApi → LocalCliente
============================================================================ */

function mapClienteApiToLocal(c: ClienteApi): LocalCliente {
  return {
    "Identificador Cliente": String(c.sap_id ?? ""),
    "RUT": String(c.rut_company ?? ""),
    "Nombre": String(c.razon_social ?? ""),
    "Email": String(c.email ?? ""),
    "Fecha Creación": String(c.created_at ?? "").slice(0, 10),
    total_compras: 0,
    fecha_primera_compra: undefined,
  }
}

/* ============================================================================
   CLIENTES — INCREMENTAL DUAL (fecha + último ID)
============================================================================ */

export async function fetchIncrementalesClientes(
  fechaISO: string,
  lastId: number
): Promise<LocalCliente[]> {
  console.log(
    `[incrementalFetcher] Fetch incremental CLIENTES desde fecha=${fechaISO} y sap_id>${lastId}`
  )

  try {
    const items = await getClientesDesdeFechaYId(fechaISO, lastId)

    console.log(
      `[incrementalFetcher] Incrementales CLIENTES (dual) recibidos: ${items.length}`
    )

    return items.map(mapClienteApiToLocal)
  } catch (e) {
    console.error(
      "[incrementalFetcher] Error obteniendo incrementales duales de clientes:",
      e
    )
    return []
  }
}

/* ============================================================================
   CLIENTES — VERSIÓN COMPATIBLE (solo fecha)
   — Para no romper código antiguo
============================================================================ */

export async function fetchIncrementalesClientesSoloFecha(
  fechaISO: string
): Promise<LocalCliente[]> {
  console.log(
    `[incrementalFetcher] (compat) Fetch incremental CLIENTES desde ${fechaISO}`
  )

  try {
    const items = await getClientesDesde(fechaISO)

    console.log(
      `[incrementalFetcher] (compat) Clientes incrementales recibidos: ${items.length}`
    )

    return items.map(mapClienteApiToLocal)
  } catch (e) {
    console.error(
      "[incrementalFetcher] Error (compat) obteniendo incrementales de clientes:",
      e
    )
    return []
  }
}

/* ============================================================================
   ÓRDENES — INCREMENTAL (solo fecha_compra) [COMPAT]
   — Equivalente al comportamiento antiguo
============================================================================ */

export async function fetchIncrementalesOrdenes(
  fechaISO: string
): Promise<LocalOrdenDetalle[]> {
  console.log(
    `[incrementalFetcher] (compat) Fetch incremental ÓRDENES desde ${fechaISO}`
  )

  try {
    const rows = await getOrdenesDetalleDesde(fechaISO)

    console.log(
      `[incrementalFetcher] (compat) Órdenes incrementales recibidas: ${rows.length}`
    )

    return rows
  } catch (e) {
    console.error(
      "[incrementalFetcher] Error (compat) obteniendo incrementales de órdenes:",
      e
    )
    return []
  }
}

/* ============================================================================
   ÓRDENES — INCREMENTAL DUAL (fecha_compra + sap_id)
   (fecha_compra > fecha) OR (fecha_compra = fecha AND sap_id > lastSapId)
   — Misma lógica dual que en CLIENTES, aplicada a órdenes
============================================================================ */

export async function fetchIncrementalesOrdenesDesdeFechaYId(
  fechaISO: string,
  lastSapId: number
): Promise<LocalOrdenDetalle[]> {
  console.log(
    `[incrementalFetcher] Fetch incremental ÓRDENES (dual) desde fecha=${fechaISO} y sap_id>${lastSapId}`
  )

  try {
    const rows = await getOrdenesDetalleDesdeFechaYId(fechaISO, lastSapId)

    console.log(
      `[incrementalFetcher] Órdenes incrementales (dual) recibidas: ${rows.length}`
    )

    return rows
  } catch (e) {
    console.error(
      "[incrementalFetcher] Error obteniendo incrementales duales de órdenes:",
      e
    )
    return []
  }
}

/* ============================================================================
   ÓRDENES — POR LISTA DE IDs SAP
   — Pensado para estrategia basada en orders.xlsx:
     se pasa la columna "Num Pedido Sap" y se completan los datos
     contra el endpoint de órdenes.
============================================================================ */

export async function fetchOrdenesPorSapIds(
  sapIds: Array<string | number>
): Promise<LocalOrdenDetalle[]> {
  console.log(
    `[incrementalFetcher] Fetch ÓRDENES por lista de sap_id (n=${sapIds.length})`
  )

  try {
    const rows = await getOrdenesDetallePorSapIds(sapIds)

    console.log(
      `[incrementalFetcher] Órdenes recibidas por IDs sap_id: ${rows.length}`
    )

    return rows
  } catch (e) {
    console.error(
      "[incrementalFetcher] Error obteniendo órdenes por lista de sap_id:",
      e
    )
    return []
  }
}
