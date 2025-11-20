// src/lib/mappers.ts
import type { ClienteApi, OrdenApi, ClienteRow, OrdenRow } from "@/lib/models"
import { normalizeId } from "@/lib/utils"

// Mapea clientes
export function mapClientesApi(items: ClienteApi[]): ClienteRow[] {
  return items.map(c => ({
    "Identificador Cliente": normalizeId(c.sap_id),
    "RUT": String(c.rut_company ?? ""),
    "Nombre": String(c.razon_social ?? ""),
    "Email": String(c.email ?? ""),
    "Fecha Creación": String(c.created_at ?? "").slice(0, 10),
  }))
}

// Mapea órdenes
export function mapOrdersApi(items: OrdenApi[]): OrdenRow[] {
  return items.map(o => ({
    "Identificador Cliente": normalizeId(o.sap_id),
    "Doc. Venta": String(o.increment_id ?? o.entity_id ?? ""),   // 🔥 Aquí
    "Fecha de Compra": String(o.created_at ?? "").slice(0, 10),
    "Total Facturado": Number(o.grand_total ?? 0),
  }))
}
