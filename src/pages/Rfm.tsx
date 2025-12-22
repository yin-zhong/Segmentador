// src/pages/Rfm.tsx
import { useMemo, useState, useEffect, useRef } from "react"
import { exportRowsToXlsx } from "@/lib/xlsx"
import { fetchClientesBase, fetchOrdenesBase } from "@/lib/segmentadorData"
import { groupById, maxIsoDate, isoToIntCompact } from "@/lib/utils"

export type Row = Record<string, unknown>
const PAGE_SIZE = 50

// Columnas base alineadas con otras páginas
const REGISTRO_HEADERS = [
  "Identificador Cliente",
  "RUT",
  "Nombre",
  "Email",
  "Fecha Creación",
] as const

// Métricas RFM + etiquetas
const RFM_HEADERS = [
  "Recency (días)",
  "Frequency (#compras)",
  "Monetary (total)",
  "R_score (1-5)",
  "F_score (1-5)",
  "M_score (1-5)",
  "RFM_Score",
  "RFM_Segment",
] as const

type HeaderKey =
  | (typeof REGISTRO_HEADERS)[number]
  | (typeof RFM_HEADERS)[number]

type SortDir = "asc" | "desc" | null

// --- Regex de correos dummy
const DUMMY_RE = /^\s*a\d+(?:-[\dk])?@ariztia2?\.com\s*$/i
function isDummyEmail(v: unknown): boolean {
  const s = String(v ?? "").trim()
  return DUMMY_RE.test(s)
}

function projectBase(row: Row, headers: readonly string[]): Row {
  const out: Row = {}
  for (const h of headers) out[h] = row[h] ?? ""
  return out
}

// Proyectar columnas visibles/exportables
function projectFor(headers: readonly string[], rows: Row[]): Row[] {
  return rows.map((r) => {
    const o: Row = {}
    for (const h of headers) o[h] = r[h] ?? ""
    return o
  })
}

// Suma segura monetaria
function sumMonetary(orders: Row[]): number {
  let s = 0
  for (const o of orders) {
    const v = o["Total Facturado"]
    const n =
      typeof v === "number"
        ? v
        : Number(String(v ?? "").replace(/\./g, "").replace(",", "."))
    if (Number.isFinite(n)) s += n
  }
  return s
}

// Días desde fecha ISO hasta hoy
function daysSinceIso(iso?: string): number | null {
  if (!iso) return null
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso)
  if (!m) return null
  const today = new Date()
  const todayUTC = Date.UTC(
    today.getFullYear(),
    today.getMonth(),
    today.getDate()
  )
  const d = new Date(iso + "T00:00:00Z")
  const dUTC = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())
  return Math.max(0, Math.floor((todayUTC - dUTC) / 86400000))
}

// Cuantiles 1–5
function quantileScores(values: number[], invert = false): (x: number) => number {
  if (values.length === 0) return () => 3
  const arr = [...values].filter(Number.isFinite).sort((a, b) => a - b)
  const q = (p: number) => arr[Math.floor((arr.length - 1) * p)]
  const q20 = q(0.2),
    q40 = q(0.4),
    q60 = q(0.6),
    q80 = q(0.8)
  return (x: number) => {
    let b =
      x <= q20
        ? 1
        : x <= q40
        ? 2
        : x <= q60
        ? 3
        : x <= q80
        ? 4
        : 5
    return invert ? 6 - b : b
  }
}

// Búsqueda normalizada
function norm(v: unknown): string {
  return String(v ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
}

// Headers ordenables
const TABLE_HEADERS = [...REGISTRO_HEADERS, ...RFM_HEADERS] as const
const SORTABLE_HEADERS: ReadonlyArray<HeaderKey> = TABLE_HEADERS

// Valor para ordenar
function valueForSort(val: unknown, key: HeaderKey) {
  const sRaw = String(val ?? "")

  if (key === "Fecha Creación") {
    const iso = sRaw.slice(0, 10).replaceAll("-", "")
    const n = Number(iso)
    return Number.isFinite(n) ? n : -Infinity
  }

  const numericCols: HeaderKey[] = [
    "Recency (días)",
    "Frequency (#compras)",
    "Monetary (total)",
    "R_score (1-5)",
    "F_score (1-5)",
    "M_score (1-5)",
  ]
  if (numericCols.includes(key)) {
    const n = Number(sRaw.replace(/\./g, "").replace(",", "."))
    return Number.isFinite(n) ? n : -Infinity
  }

  if (key === "RFM_Score") {
    const n = Number(sRaw)
    return Number.isFinite(n) ? n : norm(val)
  }

  return norm(val)
}

export default function Rfm() {
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const [rfmRows, setRfmRows] = useState<Row[]>([])
  const [hasCalc, setHasCalc] = useState(false)
  const [page, setPage] = useState(1)

  const [stats, setStats] = useState<{
    initial: number
    removed: number
    final: number
  } | null>(null)

  const [useRange, setUseRange] = useState(false)
  const [desde, setDesde] = useState("")
  const [hasta, setHasta] = useState("")

  const [search, setSearch] = useState("")
  const [sortKey, setSortKey] = useState<HeaderKey | null>(null)
  const [sortDir, setSortDir] = useState<SortDir>(null)

  function validateRange(): string | null {
    if (!useRange) return null
    if (!desde || !hasta)
      return "Debes seleccionar 'Desde' y 'Hasta'."
    if (hasta < desde)
      return "El rango es inválido: 'Hasta' es anterior a 'Desde'."
    return null
  }

  // ⭐ Ahora usamos fetchClientesBase + fetchOrdenesBase
  async function loadBase() {
    const [dfc, dfo] = await Promise.all([
      fetchClientesBase(),
      fetchOrdenesBase(),
    ])
    return { dfc, dfo }
  }

  async function onCalcularRFM() {
    const ve = validateRange()
    if (ve) {
      setError(ve)
      return
    }

    setError(null)
    setLoading(true)
    setHasCalc(false)
    setRfmRows([])
    setStats(null)
    setPage(1)
    setSearch("")
    setSortKey(null)
    setSortDir(null)

    try {
      // 1) Obtener bases unificadas
      const { dfc, dfo: allOrders } = await loadBase()

      // 2) Rango opcional sobre órdenes
      let dfo: Row[] = allOrders as Row[]

      if (useRange) {
        const d0 = isoToIntCompact(desde)
        const d1 = isoToIntCompact(hasta)
        dfo = dfo.filter((o) => {
          const x = isoToIntCompact(o["Fecha Creación"])
          return (
            x !== null &&
            d0 !== null &&
            d1 !== null &&
            x >= d0 &&
            x <= d1
          )
        })
      }

      // 3) Agrupación por cliente usando campo real "Solicitante"
      const byClient = groupById(dfo, "Solicitante")

      const recVals: number[] = []
      const freqVals: number[] = []
      const monVals: number[] = []

      type Tmp = Row & {
        __isBuyer: boolean
        __rec?: number | null
        __freq: number
        __mon: number
      }
      const tmp: Tmp[] = []

      // Para cada cliente, calculamos R, F, M desde las órdenes
      for (const c of dfc as Row[]) {
        const base = projectBase(c, REGISTRO_HEADERS as unknown as string[])
        const id = String(base["Identificador Cliente"] ?? "").trim()
        const ords = id ? byClient[id] ?? [] : []

        // Sin compras en el horizonte → "Sin compras"
        if (ords.length === 0) {
          tmp.push({
            ...base,
            "Recency (días)": "",
            "Frequency (#compras)": 0,
            "Monetary (total)": 0,
            __isBuyer: false,
            __rec: null,
            __freq: 0,
            __mon: 0,
          })
          continue
        }

        const lastIso = maxIsoDate(ords, "Fecha Creación")
        const rec = lastIso ? daysSinceIso(lastIso) : null
        const freq = ords.length
        const mon = sumMonetary(ords)

        if (rec !== null) recVals.push(rec)
        freqVals.push(freq)
        monVals.push(mon)

        tmp.push({
          ...base,
          "Recency (días)": rec ?? "",
          "Frequency (#compras)": freq,
          "Monetary (total)": mon,
          __isBuyer: true,
          __rec: rec,
          __freq: freq,
          __mon: mon,
        })
      }

      // 4) Scores de compradores
      const scoreR = quantileScores(recVals, true) // invertimos recency
      const scoreF = quantileScores(freqVals)
      const scoreM = quantileScores(monVals)

      // 5) Construcción final
      const out: Row[] = tmp.map((r) => {
        if (!r.__isBuyer) {
          return {
            ...r,
            "R_score (1-5)": 0,
            "F_score (1-5)": 0,
            "M_score (1-5)": 0,
            "RFM_Score": "000",
            "RFM_Segment": "Sin compras",
          }
        }

        const rS = r.__rec != null ? scoreR(r.__rec) : 1
        const fS = scoreF(r.__freq)
        const mS = scoreM(r.__mon)
        const score = `${rS}${fS}${mS}`

        const seg =
          rS >= 4 && fS >= 4 && mS >= 4
            ? "Campeones"
            : rS >= 4 && fS >= 3
            ? "Leales"
            : rS <= 2 && fS <= 2 && mS <= 2
            ? "Riesgo"
            : "Regular"

        return {
          ...r,
          "R_score (1-5)": rS,
          "F_score (1-5)": fS,
          "M_score (1-5)": mS,
          "RFM_Score": score,
          "RFM_Segment": seg,
        }
      })

      const initial = out.length
      const withoutDummy = out.filter((r) => !isDummyEmail(r["Email"]))
      const removed = initial - withoutDummy.length
      const final = withoutDummy.length

      const withSeq = withoutDummy.map((r, i) => ({ ...r, __seq: i }))

      setRfmRows(withSeq)
      setStats({ initial, removed, final })
      setHasCalc(true)
    } catch (err: any) {
      setError(err?.message ?? "Error al calcular RFM")
    } finally {
      setLoading(false)
    }
  }

  // Búsqueda
  const searched = useMemo(() => {
    const q = norm(search)
    if (!q) return rfmRows
    return rfmRows.filter((r) =>
      Object.values(r).some((v) => norm(v).includes(q))
    )
  }, [rfmRows, search])

  // Ordenamiento
  const visible = useMemo(() => {
    if (!sortKey || !sortDir) return searched
    const arr = [...searched]
    arr.sort((a, b) => {
      const av = valueForSort(a[sortKey], sortKey)
      const bv = valueForSort(b[sortKey], sortKey)
      let cmp =
        typeof av === "number" && typeof bv === "number"
          ? av - bv
          : String(av).localeCompare(String(bv))

      if (cmp === 0) {
        const ia = (a as any).__seq ?? 0
        const ib = (b as any).__seq ?? 0
        cmp = ia - ib
      }
      return sortDir === "asc" ? cmp : -cmp
    })
    return arr
  }, [searched, sortKey, sortDir])

  // Paginación
  const totalPages = Math.max(1, Math.ceil(visible.length / PAGE_SIZE))
  const pageSafe = Math.min(page, totalPages)
  const startIndex = (pageSafe - 1) * PAGE_SIZE
  const endIndex = Math.min(startIndex + PAGE_SIZE, visible.length)
  const pageRows = useMemo(
    () => visible.slice(startIndex, endIndex),
    [visible, startIndex, endIndex]
  )

  function toggleSort(key: HeaderKey) {
    setPage(1)
    if (sortKey !== key) {
      setSortKey(key)
      setSortDir("desc")
      return
    }
    if (sortDir === "desc") {
      setSortDir("asc")
      return
    }
    if (sortDir === "asc") {
      setSortKey(null)
      setSortDir(null)
      return
    }
    setSortDir("desc")
  }

  function makeExportFilename() {
    const base = useRange ? `rfm_${desde}_a_${hasta}` : "rfm_historico"
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")
    return `${base}_${stamp}.xlsx`
  }

  return (
    <div className="space-y-5">
      <h1 className="text-xl font-semibold">RFM — Recency, Frequency, Monetary</h1>

      <SegmentHierarchy />

      {/* CONTROLES */}
      <div className="flex flex-wrap items-end gap-4">
        <label className="inline-flex items-center gap-2">
          <input
            type="checkbox"
            checked={useRange}
            onChange={(e) => setUseRange(e.target.checked)}
            className="accent-blue-600"
          />
          <span>Usar rango de fechas para considerar compras</span>
        </label>

        <div className="flex items-end gap-3">
          <div className="flex flex-col">
            <label className="text-sm font-medium">Desde</label>
            <input
              type="date"
              className="border rounded px-2 py-1 text-sm"
              value={desde}
              onChange={(e) => setDesde(e.target.value)}
              disabled={loading || !useRange}
            />
          </div>
          <div className="flex flex-col">
            <label className="text-sm font-medium">Hasta</label>
            <input
              type="date"
              className="border rounded px-2 py-1 text-sm"
              value={hasta}
              onChange={(e) => setHasta(e.target.value)}
              disabled={loading || !useRange}
            />
          </div>

          <button
            onClick={onCalcularRFM}
            disabled={loading}
            className="px-3 py-2 rounded text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60"
          >
            Calcular RFM
          </button>
        </div>
      </div>

      {loading && (
        <div className="text-sm text-gray-700">Cargando datos...</div>
      )}
      {error && <div className="text-sm text-red-600">{error}</div>}

      {!loading && hasCalc && stats && (
        <div className="text-sm text-gray-600">
          Base inicial: <b>{stats.initial.toLocaleString()}</b> · Eliminados
          dummy: <b>{stats.removed.toLocaleString()}</b> · Base final:{" "}
          <b>{stats.final.toLocaleString()}</b>
        </div>
      )}

      {!loading && hasCalc && visible.length > 0 && (
        <>
          <ToolbarExportSearch
            total={rfmRows.length}
            count={visible.length}
            onExport={() =>
              exportRowsToXlsx(
                makeExportFilename(),
                TABLE_HEADERS as unknown as string[],
                projectFor(TABLE_HEADERS as unknown as string[], visible)
              )
            }
            search={search}
            setSearch={setSearch}
          />

          <Pagination
            page={pageSafe}
            totalPages={totalPages}
            goFirst={() => setPage(1)}
            goPrev={() => setPage((p) => Math.max(1, p - 1))}
            goNext={() => setPage((p) => Math.min(totalPages, p + 1))}
            goLast={() => setPage(totalPages)}
            onJump={(v) => {
              if (!Number.isFinite(v)) return
              const tgt = Math.max(1, Math.min(totalPages, Math.floor(v)))
              setPage(tgt)
            }}
          />

          <Tabla
            headers={TABLE_HEADERS as unknown as string[]}
            rows={pageRows}
            sortKey={sortKey}
            sortDir={sortDir}
            onToggleSort={toggleSort}
          />
        </>
      )}
    </div>
  )
}

function ToolbarExportSearch({
  total,
  count,
  onExport,
  search,
  setSearch,
}: {
  total: number
  count: number
  onExport: () => void
  search: string
  setSearch: (v: string) => void
}) {
  return (
    <div className="flex flex-wrap items-center gap-3 text-sm text-gray-600 justify-between mt-2">
      <div className="flex items-center gap-3">
        <button
          onClick={onExport}
          className="px-3 py-2 rounded text-white bg-emerald-600 hover:bg-emerald-700"
        >
          Exportar Excel
        </button>
        <div>
          Filas calculadas: {total.toLocaleString()} · Visibles:{" "}
          {count.toLocaleString()}
        </div>
      </div>

      <div className="w-full sm:w-auto sm:min-w-[260px]">
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Buscar en todas las columnas…"
          className="w-full border rounded px-3 py-2 text-sm"
        />
      </div>
    </div>
  )
}

function SegmentHierarchy() {
  return (
    <div className="rounded-lg border bg-white p-4 text-sm text-gray-700 space-y-2">
      <div className="font-semibold">Jerarquía de segmentación RFM</div>
      <ul className="list-disc pl-5 space-y-1">
        <li>
          <b>Campeones</b>: reciente, frecuente y con alto gasto.
        </li>
        <li>
          <b>Leales</b>: buena frecuencia/valor, quizás no tan recientes.
        </li>
        <li>
          <b>Regular</b>: término medio en alguna dimensión.
        </li>
        <li>
          <b>Riesgo</b>: poca recencia, baja frecuencia y bajo gasto.
        </li>
        <li>
          <b>Sin compras</b>: registrados sin historial en el horizonte usado.
        </li>
      </ul>
    </div>
  )
}

function Pagination({
  page,
  totalPages,
  goFirst,
  goPrev,
  goNext,
  goLast,
  onJump,
}: {
  page: number
  totalPages: number
  goFirst: () => void
  goPrev: () => void
  goNext: () => void
  goLast: () => void
  onJump: (n: number) => void
}) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <button
        onClick={goFirst}
        disabled={page === 1}
        className="px-2 py-1 border rounded disabled:opacity-50"
      >
        «
      </button>

      <button
        onClick={goPrev}
        disabled={page === 1}
        className="px-2 py-1 border rounded disabled:opacity-50"
      >
        Anterior
      </button>

      <span>Página</span>

      <input
        type="number"
        className="w-16 border rounded px-2 py-1"
        value={page}
        min={1}
        max={totalPages}
        onChange={(e) => onJump(Number(e.target.value))}
      />

      <span>de {totalPages}</span>

      <button
        onClick={goNext}
        disabled={page === totalPages}
        className="px-2 py-1 border rounded disabled:opacity-50"
      >
        Siguiente
      </button>

      <button
        onClick={goLast}
        disabled={page === totalPages}
        className="px-2 py-1 border rounded disabled:opacity-50"
      >
        »
      </button>

      <span className="ml-2 text-gray-500">(50 por página)</span>
    </div>
  )
}

function Tabla({
  headers,
  rows,
  sortKey,
  sortDir,
  onToggleSort,
}: {
  headers: string[]
  rows: Row[]
  sortKey: HeaderKey | null
  sortDir: SortDir
  onToggleSort: (key: HeaderKey) => void
}) {
  const viewportRef = useRef<HTMLDivElement>(null)
  const proxyRef = useRef<HTMLDivElement>(null)
  const [contentWidth, setContentWidth] = useState(0)

  useEffect(() => {
    const el = viewportRef.current
    if (!el) return
    const measure = () => setContentWidth(el.scrollWidth)
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [headers, rows])

  const onViewportScroll = () => {
    if (viewportRef.current && proxyRef.current)
      proxyRef.current.scrollLeft = viewportRef.current.scrollLeft
  }

  const onProxyScroll = () => {
    if (viewportRef.current && proxyRef.current)
      viewportRef.current.scrollLeft = proxyRef.current.scrollLeft
  }

  return (
    <div className="space-y-2">
      <div
        ref={viewportRef}
        onScroll={onViewportScroll}
        className="overflow-x-auto border rounded bg-white hide-scrollbar"
      >
        <table className="w-max min-w-full text-sm table-auto">
          <thead className="bg-gray-50">
            <tr>
              {headers.map((h) => {
                const active = sortKey === (h as HeaderKey)
                const arrow =
                  active && sortDir === "desc"
                    ? " ▼"
                    : active && sortDir === "asc"
                    ? " ▲"
                    : ""

                const sortable = SORTABLE_HEADERS.includes(h as HeaderKey)

                return (
                  <th
                    key={h}
                    className={
                      "px-3 py-2 text-left font-semibold border-b whitespace-nowrap select-none " +
                      (sortable ? "cursor-pointer hover:bg-gray-100" : "")
                    }
                    onClick={() => sortable && onToggleSort(h as HeaderKey)}
                  >
                    {h}
                    {arrow}
                  </th>
                )
              })}
            </tr>
          </thead>

          <tbody>
            {rows.map((r, i) => (
              <tr key={i} className={i % 2 ? "bg-gray-50" : "bg-white"}>
                {headers.map((h) => (
                  <td
                    key={h}
                    className="px-3 py-2 border-b whitespace-nowrap"
                  >
                    {String(r[h] ?? "")}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div
        ref={proxyRef}
        onScroll={onProxyScroll}
        className="overflow-x-auto h-4 rounded bg-gray-100"
        title="Desplaza para ver más columnas"
      >
        <div style={{ width: contentWidth, height: 1 }} />
      </div>
    </div>
  )
}
