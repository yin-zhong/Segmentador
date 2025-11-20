// src/lib/magento.ts

export type SearchFilter = {
  field: string
  value: string | number
  condition_type?: string // eq, like, in, from, to, etc.
}

export type SearchSort = {
  field: string
  direction: "ASC" | "DESC"
}

export type SearchCriteriaParams = {
  currentPage?: number
  pageSize?: number
  /**
   * filter_groups: Cada grupo puede tener N filtros (OR dentro del grupo; AND entre grupos).
   * Si prefieres un mapeo simple, puedes pasar 1 grupo por filtro.
   */
  filter_groups?: Array<SearchFilter[]>
  sort?: Array<SearchSort>
}

/**
 * Construye query params de Magento para searchCriteria.
 */
export function buildMagentoQuery(sc: SearchCriteriaParams = {}): string {
  const q: string[] = []
  const page = sc.currentPage ?? 1
  const size = sc.pageSize ?? 200

  q.push(`searchCriteria[currentPage]=${page}`)
  q.push(`searchCriteria[pageSize]=${size}`)

  if (sc.filter_groups && sc.filter_groups.length) {
    sc.filter_groups.forEach((group, gi) => {
      group.forEach((f, fi) => {
        const p = `searchCriteria[filter_groups][${gi}][filters][${fi}]`
        q.push(`${p}[field]=${encodeURIComponent(f.field)}`)
        q.push(`${p}[value]=${encodeURIComponent(String(f.value))}`)
        q.push(`${p}[condition_type]=${encodeURIComponent(f.condition_type ?? "eq")}`)
      })
    })
  }

  if (sc.sort && sc.sort.length) {
    sc.sort.forEach((s, i) => {
      const idx = `searchCriteria[sortOrders][${i}]`
      q.push(`${idx}[field]=${encodeURIComponent(s.field)}`)
      q.push(`${idx}[direction]=${s.direction}`)
    })
  }

  return q.join("&")
}

/**
 * Descarga todas las páginas de un recurso Magento con esquema { items, total_count }.
 * - onPage: callback opcional para procesar por página (streaming-like) y evitar acumular.
 * - maxItems: si quieres cortar tras N ítems (ej. pruebas, top-N).
 * - retries/backoff: robustez ante 429/5xx.
 */
export async function fetchAllMagentoPages<T>(
  fetchPage: (page: number, pageSize: number) => Promise<{ items: T[]; total_count: number }>,
  pageSize = 200,
  maxPages = 500,
  opts?: {
    onPage?: (items: T[], page: number, totalCount: number) => Promise<void> | void
    maxItems?: number
    retries?: number
    backoffMs?: number
  }
): Promise<T[]> {
  const out: T[] = []
  let page = 1
  let total = Infinity
  const onPage = opts?.onPage
  const hardCap = opts?.maxItems ?? Infinity
  const baseRetries = opts?.retries ?? 2
  const baseBackoff = opts?.backoffMs ?? 600

  while (out.length < total && out.length < hardCap && page <= maxPages) {
    let attempt = 0
    let got: { items: T[]; total_count: number } | null = null

    while (attempt <= baseRetries) {
      try {
        got = await fetchPage(page, pageSize)
        break
      } catch (err: any) {
        // backoff simple ante errores transitorios
        if (attempt === baseRetries) throw err
        const delay = baseBackoff * Math.pow(2, attempt)
        await sleep(delay)
        attempt++
      }
    }

    const items = got?.items ?? []
    total = Number.isFinite(got?.total_count)
      ? (got!.total_count as number)
      : Math.max(total, out.length + items.length)

    if (onPage) {
      await onPage(items, page, total)
    } else {
      // acumular en memoria
      const remaining = hardCap - out.length
      out.push(...items.slice(0, Math.max(0, remaining)))
    }

    if (!items.length || items.length < pageSize) break
    if (out.length >= hardCap) break

    page += 1
  }

  return out
}

/**
 * Iterador asíncrono para recorrer páginas sin acumular en memoria.
 * Ideal para ETL de gran volumen: for await (const page of fetchMagentoIterator(...)) { ... }
 */
export async function* fetchMagentoIterator<T>(
  fetchPage: (page: number, pageSize: number) => Promise<{ items: T[]; total_count: number }>,
  pageSize = 200,
  maxPages = 500,
  opts?: { retries?: number; backoffMs?: number }
): AsyncGenerator<{ items: T[]; page: number; totalCount: number }, void, unknown> {
  let page = 1
  let total = Infinity
  const baseRetries = opts?.retries ?? 2
  const baseBackoff = opts?.backoffMs ?? 600

  while (page <= maxPages) {
    let attempt = 0
    let got: { items: T[]; total_count: number } | null = null

    while (attempt <= baseRetries) {
      try {
        got = await fetchPage(page, pageSize)
        break
      } catch (err: any) {
        if (attempt === baseRetries) throw err
        const delay = baseBackoff * Math.pow(2, attempt)
        await sleep(delay)
        attempt++
      }
    }

    const items = got?.items ?? []
    total = Number.isFinite(got?.total_count)
      ? (got!.total_count as number)
      : total

    if (!items.length) break

    yield { items, page, totalCount: total }

    if (items.length < pageSize) break
    page += 1
  }
}

/** Utilidad: buscar atributo custom en arrays tipo [{attribute_code, value}] */
export function getCustomAttr(attrs: any[] | undefined, code: string): string | undefined {
  if (!Array.isArray(attrs)) return undefined
  const found = attrs.find((a) => a?.attribute_code === code)
  return found?.value != null ? String(found.value) : undefined
}

/** Normaliza ID tal como en tus páginas */
export function normalizeId(v: unknown): string {
  let s = String(v ?? "")
  s = s.replace(/[\u200B-\u200D\uFEFF]/g, "").trim()
  if (/^\d+$/.test(s)) s = s.replace(/^0+/, "")
  return s
}

/** ISO YYYY-MM-DD seguro (devuelve "" si no calza) */
export function safeIsoDate(iso?: string | null): string {
  const s = String(iso ?? "").slice(0, 10)
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : ""
}

/** Pausa asincrónica */
function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms))
}
