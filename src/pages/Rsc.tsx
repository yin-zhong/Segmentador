import { useEffect, useMemo, useState } from "react"
import { exportRowsToXlsx } from "@/lib/xlsx"
import { fetchClientesBase, fetchOrdenesBase } from "@/lib/segmentadorData"

// ============================
// Tipos y constantes
// ============================

export type Row = Record<string, unknown>
type Mode = "idle" | "never" | "byDays" | "byRange"
type SortDir = "asc" | "desc" | null
const PAGE_SIZE = 50

// Dummy email
const DUMMY_RE = /^\s*a\d+(?:-[\dk])?@ariztia2?\.com\s*$/i
function isDummyEmail(v: unknown): boolean {
  return DUMMY_RE.test(String(v ?? "").trim())
}

// Normaliza ID cliente
function normalizeId(v: unknown): string {
  let s = String(v ?? "")
  s = s.replace(/[\u200B-\u200D\uFEFF]/g, "").trim()
  if (/^\d+$/.test(s)) s = s.replace(/^0+/, "")
  return s
}

// Agrupa órdenes por cliente usando campo real "Solicitante"
function groupByCliente(rows: Row[]) {
  const acc: Record<string, Row[]> = {}
  for (const r of rows) {
    const id = normalizeId(r["Solicitante"])
    if (!id) continue
    if (!acc[id]) acc[id] = []
    acc[id].push(r)
  }
  return acc
}

// Devuelve fecha más reciente
function maxIsoDate(rows: Row[], key: string): string | undefined {
  let m: string | undefined
  for (const r of rows) {
    const iso = String(r[key] ?? "").slice(0, 10)
    if (!iso) continue
    if (!m || iso > m) m = iso
  }
  return m
}

// Columnas reales
const REG_HEADERS = [
  "Identificador Cliente",
  "RUT",
  "Nombre",
  "Email",
  "Fecha Creación",
] as const

type HeaderKey = (typeof REG_HEADERS)[number]

// Proyección
function project(row: Row, index: number): Row {
  const out: Row = {}
  for (const h of REG_HEADERS) out[h] = row[h] ?? ""
  ;(out as any).__seq = index
  return out
}

// Normaliza para búsqueda
function norm(v: unknown): string {
  return String(v ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
}

// Comparación ordenamiento
function valueForSort(val: unknown, key: HeaderKey) {
  const s = String(val ?? "")
  if (key === "Fecha Creación") {
    const n = Number(s.replace(/-/g, "").slice(0, 8))
    return Number.isFinite(n) ? n : -Infinity
  }
  if (/^-?\d+(?:[.,]\d+)?$/.test(s)) {
    const n = Number(s.replace(/\./g, "").replace(",", "."))
    return Number.isFinite(n) ? n : s
  }
  return norm(s)
}

// ============================
// COMPONENTE PRINCIPAL
// ============================

export default function Rsc() {
  const [mode, setMode] = useState<Mode>("idle")

  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const [rows, setRows] = useState<Row[]>([])
  const [filtered, setFiltered] = useState<Row[]>([])
  const [hasFiltered, setHasFiltered] = useState(false)

  const [stats, setStats] =
    useState<{ initial: number; removed: number; final: number } | null>(null)

  const [search, setSearch] = useState("")
  const [sortKey, setSortKey] = useState<HeaderKey | null>(null)
  const [sortDir, setSortDir] = useState<SortDir>(null)
  const [page, setPage] = useState(1)

  const [dias, setDias] = useState(30)
  const [desde, setDesde] = useState("")
  const [hasta, setHasta] = useState("")

  // ============================
  // CARGA BASES DESDE segmentadorData
  // ============================

  async function loadBases() {
    const [dfc, dfo] = await Promise.all([
      fetchClientesBase(),
      fetchOrdenesBase(),
    ])
    return {
      clientes: dfc as Row[],
      ordenesPorCliente: groupByCliente(dfo as Row[]),
    }
  }

  // ============================
  // ORDENAR
  // ============================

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
    setSortKey(null)
    setSortDir(null)
  }

  // ============================
  // FILTRO 1: NUNCA COMPRARON
  // ============================
  // Ahora se define explícitamente como:
  //   total_compras === 0 (calculado en segmentadorData/procesamiento.worker)

  async function onNeverBought() {
    setLoading(true)
    setError(null)
    setHasFiltered(false)
    setRows([])
    setFiltered([])
    setStats(null)
    setPage(1)
    setSearch("")

    try {
      const { clientes } = await loadBases()

      const base: Row[] = []
      let seq = 0

      for (const c of clientes) {
        const total = Number((c as any).total_compras ?? 0)
        if (!Number.isFinite(total) || total !== 0) continue
        base.push(project(c, seq++))
      }

      const initial = base.length
      const sinDummy = base.filter((r) => !isDummyEmail(r["Email"]))
      const removed = initial - sinDummy.length
      const final = sinDummy.length

      setRows(clientes)
      setFiltered(sinDummy)
      setStats({ initial, removed, final })
      setHasFiltered(true)
    } catch (err: any) {
      setError(err?.message ?? "Error al cargar datos")
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (mode === "never" && !loading && !hasFiltered && filtered.length === 0) {
      onNeverBought()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode])

  // ============================
  // FILTRO 2: NO COMPRAN HACE X DÍAS
  // (mantiene lógica original basada en órdenes)
// ============================

  async function onFiltrarByDays() {
    setLoading(true)
    setError(null)
    setHasFiltered(false)
    setRows([])
    setFiltered([])
    setStats(null)
    setPage(1)
    setSearch("")

    try {
      const { clientes, ordenesPorCliente } = await loadBases()

      const corte = new Date()
      corte.setDate(corte.getDate() - dias)
      const limiteISO = corte.toISOString().slice(0, 10)

      const base: Row[] = []
      let seq = 0

      for (const c of clientes) {
        const id = normalizeId(c["Identificador Cliente"])
        const ords = id ? ordenesPorCliente[id] ?? [] : []

        if (ords.length === 0) {
          base.push(project(c, seq++))
          continue
        }

        // segmentadorData usa "Fecha Creación"
        const lastDate = maxIsoDate(ords, "Fecha Creación")
        if (lastDate && lastDate <= limiteISO) base.push(project(c, seq++))
      }

      const initial = base.length
      const sinDummy = base.filter((r) => !isDummyEmail(r["Email"]))
      const removed = initial - sinDummy.length

      setRows(clientes)
      setFiltered(sinDummy)
      setStats({ initial, removed, final: sinDummy.length })
      setHasFiltered(true)
    } finally {
      setLoading(false)
    }
  }

  // ============================
  // FILTRO 3: NO COMPRAN EN RANGO
  // (mantiene lógica original basada en órdenes)
  // ============================

  function validateRange() {
    if (!desde || !hasta) return "Debes seleccionar desde y hasta."
    if (hasta < desde) return "'Hasta' es anterior a 'Desde'."
    return null
  }

  async function onFiltrarByRange() {
    const err = validateRange()
    if (err) {
      setError(err)
      return
    }

    setLoading(true)
    setError(null)
    setHasFiltered(false)
    setRows([])
    setFiltered([])
    setStats(null)
    setPage(1)
    setSearch("")

    try {
      const { clientes, ordenesPorCliente } = await loadBases()

      const d0 = Number(desde.replaceAll("-", ""))
      const d1 = Number(hasta.replaceAll("-", ""))

      const base: Row[] = []
      let seq = 0

      for (const c of clientes) {
        const id = normalizeId(c["Identificador Cliente"])
        const ords = id ? ordenesPorCliente[id] ?? [] : []

        // nadie compró nunca → entra
        if (ords.length === 0) {
          base.push(project(c, seq++))
          continue
        }

        // Ver si compró dentro del rango
        const comproEnRango = ords.some((o) => {
          const iso = String(o["Fecha Creación"] ?? "").slice(0, 10)
          if (!iso) return false
          const x = Number(iso.replaceAll("-", ""))
          return x >= d0 && x <= d1
        })

        if (!comproEnRango) base.push(project(c, seq++))
      }

      const initial = base.length
      const sinDummy = base.filter((r) => !isDummyEmail(r["Email"]))
      const removed = initial - sinDummy.length

      setRows(clientes)
      setFiltered(sinDummy)
      setStats({ initial, removed, final: sinDummy.length })
      setHasFiltered(true)
    } finally {
      setLoading(false)
    }
  }

  // ============================
  // RESET
  // ============================

  function resetToIdle() {
    setMode("idle")
    setError(null)
    setHasFiltered(false)
    setRows([])
    setFiltered([])
    setStats(null)
    setPage(1)
    setSortKey(null)
    setSortDir(null)
    setSearch("")
  }

  // ============================
  // EXPORT
  // ============================

  function makeExportFilename() {
    const base =
      mode === "never"
        ? "rsc_nunca_compraron"
        : mode === "byDays"
        ? `rsc_sin_compra_${dias}_dias`
        : mode === "byRange"
        ? `rsc_sin_compra_${desde}_a_${hasta}`
        : "rsc_resultado"

    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")
    return `${base}_${stamp}.xlsx`
  }

  // ============================
  // VISIBLE (search + sort)
  // ============================

  const visibleBase = useMemo(() => {
    const q = norm(search)
    if (!q) return filtered
    return filtered.filter((row) =>
      Object.values(row).some((v) => norm(v).includes(q))
    )
  }, [filtered, search])

  const visible = useMemo(() => {
    if (!sortKey || !sortDir) return visibleBase
    const arr = [...visibleBase]

    arr.sort((a, b) => {
      const av = valueForSort(a[sortKey], sortKey)
      const bv = valueForSort(b[sortKey], sortKey)
      let cmp = 0

      if (typeof av === "number" && typeof bv === "number") cmp = av - bv
      else cmp = String(av).localeCompare(String(bv))

      if (cmp === 0) {
        cmp = ((a as any).__seq ?? 0) - ((b as any).__seq ?? 0)
      }

      return sortDir === "asc" ? cmp : -cmp
    })

    return arr
  }, [visibleBase, sortKey, sortDir])

  // ============================
  // PAGINACIÓN
  // ============================

  const totalPages = Math.max(1, Math.ceil(visible.length / PAGE_SIZE))
  const pageSafe = Math.min(page, totalPages)
  const start = (pageSafe - 1) * PAGE_SIZE
  const end = Math.min(start + PAGE_SIZE, visible.length)
  const pageRows = useMemo(
    () => visible.slice(start, end),
    [visible, start, end]
  )

  // ============================
  // UI PRINCIPAL (similar a Activados)
// ============================

  return (
    <div className="space-y-5">
      <header className="space-y-1">
        <h1 className="text-xl sm:text-2xl font-semibold">
          RSC — Registrados sin compra
        </h1>
        <p className="text-sm text-gray-600">
          Clientes registrados que nunca han comprado
        </p>
      </header>

      {/* Modo inicial */}
      {mode === "idle" && (
        <div className="grid gap-3 sm:grid-cols-3 max-w-3xl">
          <button
            className="rounded-xl border p-4 bg-white hover:bg-blue-50 text-left transition"
            onClick={() => setMode("never")}
          >
            <div className="font-semibold">Nunca han comprado</div>
            <p className="mt-1 text-xs text-gray-600">
              Clientes registrados sin ninguna orden asociada.
            </p>
          </button>

          <button
            className="rounded-xl border p-4 bg-white hover:bg-blue-50 text-left transition"
            onClick={() => setMode("byDays")}
          >
            <div className="font-semibold">Sin compra últimos días</div>
            <p className="mt-1 text-xs text-gray-600">
              No registran compras en los últimos N días.
            </p>
          </button>

          <button
            className="rounded-xl border p-4 bg-white hover:bg-blue-50 text-left transition"
            onClick={() => setMode("byRange")}
          >
            <div className="font-semibold">Sin compra en rango</div>
            <p className="mt-1 text-xs text-gray-600">
              No tienen compras dentro de un rango de fechas.
            </p>
          </button>
        </div>
      )}

      {/* ========== NUNCA COMPRARON ========== */}
      {mode === "never" && (
        <>
          <div className="flex items-end gap-3">
            {!hasFiltered && !loading && (
              <button
                onClick={onNeverBought}
                disabled={loading}
                className="px-3 py-2 rounded text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60"
              >
                Filtrar
              </button>
            )}

            <button
              className="px-3 py-2 rounded border hover:bg-gray-50"
              onClick={resetToIdle}
              disabled={loading}
            >
              « Volver
            </button>
          </div>

          {loading && <div>Cargando...</div>}
          {error && <div className="text-red-600 text-sm">{error}</div>}

          {!loading && hasFiltered && stats && <Stats {...stats} />}

          {!loading && hasFiltered && (
            <>
              <ToolbarExportSearch
                total={rows.length}
                count={visible.length}
                onExport={() =>
                  exportRowsToXlsx(makeExportFilename(), [...REG_HEADERS], visible)
                }
                search={search}
                setSearch={setSearch}
              />

              <Pagination
                page={pageSafe}
                totalPages={totalPages}
                setPage={setPage}
              />

              <Tabla
                headers={[...REG_HEADERS]}
                rows={pageRows}
                sortKey={sortKey}
                sortDir={sortDir}
                onToggleSort={toggleSort}
              />
            </>
          )}
        </>
      )}

      {/* ========== SIN COMPRA X DÍAS ========== */}
      {mode === "byDays" && (
        <>
          <div className="flex flex-wrap items-end gap-3">
            <div className="flex flex-col">
              <label className="text-sm font-medium">Últimos días</label>
              <input
                type="number"
                min={1}
                max={3650}
                value={dias}
                onChange={(e) => setDias(Math.max(1, Number(e.target.value)))}
                className="w-32 border rounded px-2 py-1 text-sm"
                disabled={loading}
              />
            </div>

            <button
              onClick={onFiltrarByDays}
              disabled={loading}
              className="px-3 py-2 rounded text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60"
            >
              Filtrar
            </button>

            <button
              className="px-3 py-2 rounded border hover:bg-gray-50"
              onClick={resetToIdle}
              disabled={loading}
            >
              « Volver
            </button>
          </div>

          {loading && <div>Cargando…</div>}
          {error && <div className="text-red-600 text-sm">{error}</div>}
          {!loading && hasFiltered && stats && <Stats {...stats} />}

          {!loading && hasFiltered && (
            <>
              <ToolbarExportSearch
                total={rows.length}
                count={visible.length}
                onExport={() =>
                  exportRowsToXlsx(makeExportFilename(), [...REG_HEADERS], visible)
                }
                search={search}
                setSearch={setSearch}
              />

              <Pagination
                page={pageSafe}
                totalPages={totalPages}
                setPage={setPage}
              />

              <Tabla
                headers={[...REG_HEADERS]}
                rows={pageRows}
                sortKey={sortKey}
                sortDir={sortDir}
                onToggleSort={toggleSort}
              />
            </>
          )}
        </>
      )}

      {/* ========== SIN COMPRA EN RANGO ========== */}
      {mode === "byRange" && (
        <>
          <div className="flex flex-wrap items-end gap-3">
            <div className="flex flex-col">
              <label className="text-sm font-medium">Desde</label>
              <input
                type="date"
                value={desde}
                onChange={(e) => setDesde(e.target.value)}
                className="border rounded px-2 py-1 text-sm"
                disabled={loading}
              />
            </div>

            <div className="flex flex-col">
              <label className="text-sm font-medium">Hasta</label>
              <input
                type="date"
                value={hasta}
                onChange={(e) => setHasta(e.target.value)}
                className="border rounded px-2 py-1 text-sm"
                disabled={loading}
              />
            </div>

            <button
              onClick={onFiltrarByRange}
              disabled={loading}
              className="px-3 py-2 rounded text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60"
            >
              Filtrar
            </button>

            <button
              className="px-3 py-2 rounded border hover:bg-gray-50"
              onClick={resetToIdle}
              disabled={loading}
            >
              « Volver
            </button>
          </div>

          {loading && <div>Cargando…</div>}
          {error && <div className="text-red-600 text-sm">{error}</div>}
          {!loading && hasFiltered && stats && <Stats {...stats} />}

          {!loading && hasFiltered && (
            <>
              <ToolbarExportSearch
                total={rows.length}
                count={visible.length}
                onExport={() =>
                  exportRowsToXlsx(makeExportFilename(), [...REG_HEADERS], visible)
                }
                search={search}
                setSearch={setSearch}
              />

              <Pagination
                page={pageSafe}
                totalPages={totalPages}
                setPage={setPage}
              />

              <Tabla
                headers={[...REG_HEADERS]}
                rows={pageRows}
                sortKey={sortKey}
                sortDir={sortDir}
                onToggleSort={toggleSort}
              />
            </>
          )}
        </>
      )}
    </div>
  )
}

// ============================================
// COMPONENTES DE UI AUXILIARES
// ============================================

function Stats({
  initial,
  removed,
  final,
}: {
  initial: number
  removed: number
  final: number
}) {
  return (
    <div className="text-sm text-gray-600">
      Base inicial: <b>{initial.toLocaleString()}</b> · Eliminados dummy:{" "}
      <b>{removed.toLocaleString()}</b> · Base final:{" "}
      <b>{final.toLocaleString()}</b>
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
    <div className="flex flex-wrap items-center gap-3 text-sm justify-between text-gray-600">
      <div className="flex items-center gap-3">
        <button
          onClick={onExport}
          className="px-3 py-2 rounded text-white bg-emerald-600 hover:bg-emerald-700"
        >
          Exportar Excel
        </button>
        <div>
          Clientes: {total.toLocaleString()} · Resultados:{" "}
          {count.toLocaleString()}
        </div>
      </div>

      <div className="w-full sm:w-auto sm:min-w-[260px]">
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Buscar…"
          className="w-full border rounded px-3 py-2 text-sm"
        />
      </div>
    </div>
  )
}

function Pagination({
  page,
  totalPages,
  setPage,
}: {
  page: number
  totalPages: number
  setPage: (v: number) => void
}) {
  function jump(v: number) {
    if (!Number.isFinite(v)) return
    const tgt = Math.max(1, Math.min(totalPages, Math.floor(v)))
    setPage(tgt)
  }

  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <button
        onClick={() => setPage(1)}
        disabled={page === 1}
        className="px-2 py-1 border rounded disabled:opacity-50"
      >
        «
      </button>

      <button
        onClick={() => setPage(Math.max(1, page - 1))}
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
        onChange={(e) => jump(Number(e.target.value))}
      />

      <span>de {totalPages}</span>

      <button
        onClick={() => setPage(Math.min(totalPages, page + 1))}
        disabled={page === totalPages}
        className="px-2 py-1 border rounded disabled:opacity-50"
      >
        Siguiente
      </button>

      <button
        onClick={() => setPage(totalPages)}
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
  return (
    <div className="overflow-auto border rounded bg-white">
      <table className="min-w-full text-sm">
        <thead className="bg-gray-50">
          <tr>
            {headers.map((h) => {
              const active = sortKey === h
              const arrow =
                active && sortDir === "desc"
                  ? " ▼"
                  : active && sortDir === "asc"
                  ? " ▲"
                  : ""

              return (
                <th
                  key={h}
                  className="px-3 py-2 text-left font-semibold border-b cursor-pointer select-none hover:bg-gray-100"
                  onClick={() => onToggleSort(h as HeaderKey)}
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
                <td key={h} className="px-3 py-2 border-b align-top">
                  {String(r[h] ?? "")}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
