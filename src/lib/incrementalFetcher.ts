// src/lib/incrementalFetcher.ts
import { apiFetchClientesByCreatedSince } from "./api"
import {
  loadDetalleOrdenesDesde,
  type OrdenDetalle
} from "./detalleLoader"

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

// El detalle de órdenes viene de OrdenDetalle (api.ts + detalleLoader.ts)
export type LocalOrdenDetalle = OrdenDetalle

/* ============================================================================
   FETCH INCREMENTAL DE CLIENTES DESDE FECHA DE CREACIÓN
============================================================================ */

export async function fetchNewClientes(fromISO: string): Promise<LocalCliente[]> {
  try {
    const items = await apiFetchClientesByCreatedSince(fromISO)

    return items.map((c) => {
      const createdAt = (c.created_at ?? "").slice(0, 10)

      return {
        "Identificador Cliente": String(c.sap_id ?? ""),
        "RUT": String(c.rut_company ?? ""),
        "Nombre": String(c.razon_social ?? ""),
        "Email": String(c.email ?? ""),
        "Fecha Creación": createdAt,

        // Placeholder (segmentadorData recalculará estas métricas)
        total_compras: 0,
        fecha_primera_compra: undefined
      }
    })
  } catch (e) {
    console.warn("[incrementalFetcher] Error al obtener clientes incrementales:", e)
    return []
  }
}

/* ============================================================================
   FETCH INCREMENTAL DE DETALLE DE ÓRDENES DESDE FECHA_COMPRA
============================================================================ */

export async function fetchNewOrdenesDetalle(fromISO: string): Promise<LocalOrdenDetalle[]> {
  try {
    // Esta función usa el endpoint real y filtra por fecha_compra >= fromISO
    const rows = await loadDetalleOrdenesDesde(fromISO)

    console.log(
      `[incrementalFetcher] Detalle incremental desde ${fromISO}: ${rows.length} filas`
    )

    return rows
  } catch (e) {
    console.warn("[incrementalFetcher] Error al obtener detalle incremental:", e)
    return []
  }
}
