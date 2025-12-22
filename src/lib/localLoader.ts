// src/lib/localLoader.ts
import { readLocalXlsx } from "./xlsx"

/* ============================================
   TIPOS (alineado con ClienteBase de segmentadorData)
============================================ */
export type LocalCliente = {
  "Identificador Cliente": string
  "RUT": string
  "Nombre": string
  "Email": string
  "Fecha Creación": string
  total_compras?: number
  fecha_primera_compra?: string | null
}

/* ============================================
   TIPOS ÓRDENES (alineado con OrdenBase)
============================================ */
export type LocalOrden = {
  "Solicitante": string        // ID SAP Cliente
  "Doc. Venta": string         // Num Pedido Sap
  "Fecha Creación": string
  "Total Facturado": number
}

/* ============================================
   RUTAS DE EXCEL
============================================ */
const CLIENTES_XLSX_PATH = "/data/clients.xlsx"
const ORDENES_XLSX_PATH = "/data/orders.xlsx"

/* ============================================
   CACHES
============================================ */
let clientesCache: LocalCliente[] | null = null
let ordenesCache: LocalOrden[] | null = null

/* ============================================
   NORMALIZADOR DE FECHAS
============================================ */
function normalizeIsoDate(value: unknown): string {
  if (value === null || value === undefined) return ""
  const s = String(value).trim()
  if (!s) return ""

  // 1) ISO directo YYYY-MM-DD
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10)

  // 2) dd/mm/yyyy o dd-mm-yyyy
  const m = s.match(/^(\d{2})[\/\-](\d{2})[\/\-](\d{4})$/)
  if (m) {
    const [, dd, mm, yyyy] = m
    return `${yyyy}-${mm}-${dd}`
  }

  // 3) Excel serial
  const n = Number(s)
  if (Number.isFinite(n) && n > 25569) {
    const ms = (n - 25569) * 86400000
    const d = new Date(ms)
    const y = d.getUTCFullYear()
    const mm = String(d.getUTCMonth() + 1).padStart(2, "0")
    const dd = String(d.getUTCDate()).padStart(2, "0")
    return `${y}-${mm}-${dd}`
  }

  // 4) Fallback → Date.parse
  const d = new Date(s)
  return Number.isNaN(d.getTime()) ? "" : d.toISOString().slice(0, 10)
}

/* ============================================
   CLIENTES DESDE EXCEL (BASE HISTÓRICA)
============================================ */
export async function loadClientesMerged(): Promise<LocalCliente[]> {
  if (clientesCache) return clientesCache

  console.log("[localLoader] Leyendo clientes desde", CLIENTES_XLSX_PATH)

  const raw = await readLocalXlsx(CLIENTES_XLSX_PATH)

  const cleaned: LocalCliente[] = raw.map((r: any) => ({
    "Identificador Cliente": String(r["ID SAP"] ?? "").trim(),
    "RUT": String(r["USU_RUT"] ?? "").trim(),
    "Nombre": String(r["PROS_CLI_RAZON_SOCIAL"] ?? "").trim(),
    "Email": String(r["PROS_CLI_MAIL"] ?? "").trim(),
    "Fecha Creación": normalizeIsoDate(r["PROS_CLI_FECHA_CREACION"] ?? ""),

    // segmentadorData rellenará estas métricas usando worker
    total_compras: 0,
    fecha_primera_compra: null,
  }))

  clientesCache = cleaned
  return cleaned
}

export async function loadClientesXlsx(): Promise<LocalCliente[]> {
  return loadClientesMerged()
}

/* ============================================
   ÓRDENES DESDE EXCEL (orders.xlsx)
   — Primera capa de datos para segmentadorData
============================================ */
export async function loadOrdenesMerged(): Promise<LocalOrden[]> {
  if (ordenesCache) return ordenesCache

  console.log("[localLoader] Leyendo órdenes desde", ORDENES_XLSX_PATH)

  const raw = await readLocalXlsx(ORDENES_XLSX_PATH)

  // No hacemos el filtrado duro aquí (eso se hace en segmentadorData),
  // solo normalizamos nombres y formatos para que el resto del código
  // tenga siempre las mismas columnas base.
  const cleaned: LocalOrden[] = raw.map((r: any) => ({
    // ID SAP Cliente
    "Solicitante": String(
      r["Solicitante"] ?? r["ID SAP Cliente"] ?? ""
    ).trim(),

    // Num Pedido Sap
    "Doc. Venta": String(
      r["Doc. Venta"] ?? r["Num Pedido Sap"] ?? ""
    ).trim(),

    // Fecha de la orden
    "Fecha Creación": normalizeIsoDate(
      r["Fecha Creación"] ?? r["Fecha Compra"] ?? ""
    ),

    // Total facturado / neto
    "Total Facturado": Number(
      r["Total Facturado"] ?? r["Total Neto"] ?? 0
    ),
  }))

  console.log(
    "[localLoader] Órdenes (Excel) filas normalizadas:",
    cleaned.length
  )

  ordenesCache = cleaned
  return cleaned
}
