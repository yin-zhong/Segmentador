// src/lib/localLoader.ts
import { readLocalXlsx } from "./xlsx"

/* ============================================
   TIPOS
============================================ */
export type LocalCliente = {
  "Identificador Cliente": string
  "RUT": string
  "Nombre": string
  "Email": string
  "Fecha Creación": string
  total_compras: number
  fecha_primera_compra?: string
}

const CLIENTES_XLSX_PATH = "/data/clients.xlsx"

let clientesCache: LocalCliente[] | null = null

/* ============================================
   NORMALIZADOR DE FECHAS
============================================ */
function normalizeIsoDate(value: unknown): string {
  if (value === null || value === undefined) return ""
  const s = String(value).trim()
  if (!s) return ""

  // 1) ISO directo
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10)

  // 2) dd/mm/yyyy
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

  // 4) fallback
  const d = new Date(s)
  return Number.isNaN(d.getTime()) ? "" : d.toISOString().slice(0, 10)
}

/* ============================================
   CLIENTES DESDE EXCEL
============================================ */
export async function loadClientesMerged(): Promise<LocalCliente[]> {
  if (clientesCache) return clientesCache

  console.log("[localLoader] Leyendo clientes desde", CLIENTES_XLSX_PATH)

  const raw = await readLocalXlsx(CLIENTES_XLSX_PATH)

  const cleaned: LocalCliente[] = raw
    .map((r: any) => ({
      "Identificador Cliente": String(r["ID SAP"] ?? "").trim(),
      "RUT": String(r["USU_RUT"] ?? "").trim(),
      "Nombre": String(r["PROS_CLI_RAZON_SOCIAL"] ?? "").trim(),
      "Email": String(r["PROS_CLI_MAIL"] ?? "").trim(),
      "Fecha Creación": normalizeIsoDate(r["PROS_CLI_FECHA_CREACION"] ?? ""),

      total_compras: 0,
      fecha_primera_compra: undefined,
    }))
    .filter(c => c["Identificador Cliente"] !== "")

  clientesCache = cleaned
  return cleaned
}

export async function loadClientesXlsx(): Promise<LocalCliente[]> {
  return loadClientesMerged()
}
