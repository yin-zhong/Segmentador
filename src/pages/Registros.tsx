// src/pages/Registros.tsx
import { useEffect, useMemo, useState } from "react"
import { exportRowsToXlsx } from "@/lib/xlsx"

// ⚡ Usamos la base rápida (sin métricas, NO espera órdenes ni worker)
import { fetchClientesBasicos, type ClienteBase } from "@/lib/segmentadorData"

// ==================== TIPOS ====================
export type Row = Record<string, unknown>
type Mode = "idle" | "all" | "byDays" | "byRange"
type SortDir = "asc" | "desc" | null

const PAGE_SIZE = 50

// ==================== DUMMY EMAILS ====================
const DUMMY_RE = /^\s*a\d+(?:-[\dk])?@ariztia2?\.com\s*$/i
const isDummyEmail = (v: unknown): boolean =>
  DUMMY_RE.test(String(v ?? "").trim())

// Normalizadores y helpers
function norm(v: unknown): string {
  return String(v ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
}

function normalizeISO(s: unknown): string {
  return s ? String(s).slice(0, 10) : ""
}

function valueForSort(val: unknown, key: HeaderKey) {
  const s = String(val ?? "")

  if (key === "Fecha Creación") {
    const iso = s.slice(0, 10).replaceAll("-", "")
    const n = Number(iso)
    return Number.isFinite(n) ? n : -Infinity
  }

  if (/^-?\d+(?:[.,]\d+)?$/.test(s)) {
    const n = Number(s.replace(/\./g, "").replace(",", "."))
    if (Number.isFinite(n)) return n
  }

  return norm(s)
}

// ==================== HEADERS ====================
const REGISTRO_HEADERS = [
  "Identificador Cliente",
  "RUT",
  "Nombre",
  "Email",
  "Fecha Creación",
] as const

type HeaderKey = typeof REGISTRO_HEADERS[number]
const SORTABLE_HEADERS: HeaderKey[] = [...REGISTRO_HEADERS]

// ==================== PROYECCIÓN ====================
function project(row: ClienteBase, index: number): Row {
  return {
    "Identificador Cliente": row["Identificador Cliente"],
    "RUT": row["RUT"],
    "Nombre": row["Nombre"],
    "Email": row["Email"],
    "Fecha Creación": normalizeISO(row["Fecha Creación"]),
    __seq: index,
  }
}

// ============================================================
// COMPONENTE PRINCIPAL
// ============================================================
export default function Registros() {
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

  // ============================================================
  // BUSQUEDA
  // ============================================================
  const visibleBase = useMemo(() => {
    const q = norm(search)
    if (!q) return filtered

    return filtered.filter((row) =>
      Object.values(row).some((val) => norm(val).includes(q))
    )
  }, [filtered, search])

  // ============================================================
  // ORDEN
  // ============================================================
  const visible = useMemo(() => {
    if (!sortKey || !sortDir) return visibleBase
    const arr = [...visibleBase]

    arr.sort((a, b) => {
      const av = valueForSort(a[sortKey], sortKey)
      const bv = valueForSort(b[sortKey], sortKey)

      let cmp = 0
      if (typeof av === "number" && typeof bv === "number") {
        cmp = av < bv ? -1 : av > bv ? 1 : 0
      } else {
        cmp = String(av).localeCompare(String(bv))
      }

      if (cmp === 0) cmp = ((a as any).__seq ?? 0) - ((b as any).__seq ?? 0)

      return sortDir === "asc" ? cmp : -cmp
    })

    return arr
  }, [visibleBase, sortKey, sortDir])

  // ============================================================
  // PAGINACIÓN
  // ============================================================
  const totalPages = Math.max(1, Math.ceil(visible.length / PAGE_SIZE))
  const pageSafe = Math.min(page, totalPages)
  const startIndex = (pageSafe - 1) * PAGE_SIZE
  const pageRows = visible.slice(startIndex, startIndex + PAGE_SIZE)

  // ============================================================
  // CARGA PRINCIPAL — ⚡ usa fetchClientesBasicos()
  // ============================================================
  async function loadUnifiedBase(): Promise<Row[]> {
    console.log("======================================")
    console.log("📥 [Registros] Cargando clientes BÁSICOS desde segmentadorData…")

    const clientes = await fetchClientesBasicos()
    console.log(`📌 Clientes básicos recibidos: ${clientes.length}`)

    const projected = clientes.map((c, i) => project(c, i))

    const removedId = projected.filter((r) =>
      !String(r["Identificador Cliente"] ?? "").trim()
    ).length

    const baseClean = projected.filter((r) =>
      String(r["Identificador Cliente"] ?? "").trim() !== ""
    )

    console.log(`🔍 Eliminados por ID vacío: ${removedId}`)
    console.log(`📌 Base luego de ID no nulo: ${baseClean.length}`)

    return baseClean
  }

  // ============================================================
  // MODO: TODOS
  // ============================================================
  async function onAllRegistered() {
    try {
      setLoading(true)
      setStats(null)
      setFiltered([])
      setRows([])
      setPage(1)

      const baseClean = await loadUnifiedBase()
      const initial = baseClean.length

      const sinDummy = baseClean.filter((r) => !isDummyEmail(r["Email"]))
      const removed = initial - sinDummy.length

      console.log(`🧹 Dummy eliminados: ${removed}`)
      console.log(`✅ Base final: ${sinDummy.length}`)
      console.log("======================================")

      setRows(baseClean)
      setFiltered(sinDummy)
      setStats({ initial, removed, final: sinDummy.length })
      setHasFiltered(true)
    } catch (e: any) {
      setError(e?.message ?? "Error al cargar clientes")
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (mode === "all" && !loading && !hasFiltered) {
      onAllRegistered()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode])

  // ============================================================
  // MODO: ÚLTIMOS X DÍAS
  // ============================================================
  async function onFiltrarByDays() {
    try {
      setLoading(true)

      const baseClean = await loadUnifiedBase()
      const today = new Date()
      const corteUTC =
        Date.UTC(today.getFullYear(), today.getMonth(), today.getDate()) -
        dias * 86400000

      const corteISO = new Date(corteUTC).toISOString().slice(0, 10)

      const baseByDate = baseClean.filter((r) =>
        String(r["Fecha Creación"]).slice(0, 10) >= corteISO
      )

      const initial = baseByDate.length
      const sinDummy = baseByDate.filter((r) => !isDummyEmail(r["Email"]))
      const removed = initial - sinDummy.length

      console.log(`[Registros] Filtrado por últimos ${dias} días`)
      console.log(`  Inicial: ${initial}`)
      console.log(`  Dummy eliminados: ${removed}`)
      console.log(`  Final: ${sinDummy.length}`)

      setRows(baseByDate)
      setFiltered(sinDummy)
      setStats({ initial, removed, final: sinDummy.length })
      setHasFiltered(true)
    } finally {
      setLoading(false)
    }
  }

  // ============================================================
  // MODO: RANGO DE FECHAS
  // ============================================================
  async function onFiltrarByRange() {
    if (!desde || !hasta) {
      setError("Debes seleccionar 'Desde' y 'Hasta'")
      return
    }
    if (hasta < desde) {
      setError("'Hasta' no puede ser anterior a 'Desde'")
      return
    }

    try {
      setLoading(true)
      const baseClean = await loadUnifiedBase()

      const d0 = Number(desde.replace(/-/g, ""))
      const d1 = Number(hasta.replace(/-/g, ""))

      const baseByRange = baseClean.filter((r) => {
        const iso = String(r["Fecha Creación"]).slice(0, 10)
        const n = Number(iso.replace(/-/g, ""))
        return n >= d0 && n <= d1
      })

      const initial = baseByRange.length
      const sinDummy = baseByRange.filter((r) => !isDummyEmail(r["Email"]))
      const removed = initial - sinDummy.length

      console.log(`[Registros] Rango ${desde} → ${hasta}`)
      console.log(`  Inicial: ${initial}`)
      console.log(`  Dummy eliminados: ${removed}`)
      console.log(`  Final: ${sinDummy.length}`)

      setRows(baseByRange)
      setFiltered(sinDummy)
      setStats({ initial, removed, final: sinDummy.length })
      setHasFiltered(true)
    } finally {
      setLoading(false)
    }
  }

  // ============================================================
  // RESET
  // ============================================================
  function resetToIdle() {
    setMode("idle")
    setHasFiltered(false)
    setFiltered([])
    setRows([])
    setStats(null)
    setPage(1)
    setSortKey(null)
    setSortDir(null)
    setError(null)
    setSearch("")
  }

  function makeExportFilename() {
    const base =
      mode === "all"
        ? "registros_todos"
        : mode === "byDays"
        ? `registros_ult_${dias}_dias`
        : mode === "byRange"
        ? `registros_${desde}_a_${hasta}`
        : "registros"

    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")
    return `${base}_${stamp}.xlsx`
  }

  // ============================================================
  // RENDER
  // ============================================================
  return (
    <div className="space-y-5">
      <h1 className="text-xl font-semibold text-gray-800">
        Registrados — Base de clientes
      </h1>

      {/* ---------------- MODO INICIAL ---------------- */}
      {mode === "idle" && (
        <div className="grid gap-4 sm:grid-cols-3 max-w-4xl mt-8">
          <MenuButton
            titulo="Históricos"
            desc="Lista completa de los clientes registrados"
            onClick={() => setMode("all")}
          />

          <MenuButton
            titulo="Últimos Días"
            desc="Clientes cuyo registro fue creado en los últimos días definidos"
            onClick={() => setMode("byDays")}
          />

          <MenuButton
            titulo="Por Rango"
            desc="Clientes cuya fecha de registro se encuentra entre dos fechas específicas"
            onClick={() => setMode("byRange")}
          />
        </div>
      )}

      {/* ---------------- TODOS ---------------- */}
      {mode === "all" && (
        <>
          <div className="flex items-end gap-3">
            {!hasFiltered && !loading && (
              <button
                onClick={onAllRegistered}
                disabled={loading}
                className="px-3 py-2 rounded text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60"
              >
                Cargar
              </button>
            )}

            <button
              onClick={resetToIdle}
              className="px-3 py-2 rounded border hover:bg-gray-50"
              disabled={loading}
            >
              « Volver
            </button>
          </div>

          {loading && <div className="text-sm text-gray-700">Cargando datos…</div>}
          {error && <div className="text-sm text-red-600">{error}</div>}
          {hasFiltered && stats && <Stats {...stats} />}

          {!loading && hasFiltered && visible.length > 0 && (
            <>
              <ToolbarExportSearch
                total={rows.length}
                count={visible.length}
                onExport={() =>
                  exportRowsToXlsx(makeExportFilename(), [...REGISTRO_HEADERS], visible)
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
                  if (Number.isFinite(v))
                    setPage(Math.max(1, Math.min(totalPages, Math.floor(v))))
                }}
              />

              <Tabla
                headers={[...REGISTRO_HEADERS]}
                rows={pageRows}
                sortKey={sortKey}
                sortDir={sortDir}
                onToggleSort={(key) => {
                  if (sortKey !== key) {
                    setSortKey(key)
                    setSortDir("desc")
                    return
                  }
                  if (sortDir === "desc") setSortDir("asc")
                  else if (sortDir === "asc") {
                    setSortKey(null)
                    setSortDir(null)
                  } else setSortDir("desc")
                }}
              />
            </>
          )}
        </>
      )}

      {/* ---------------- POR DIAS ---------------- */}
      {mode === "byDays" && (
        <>
          <div className="flex flex-wrap items-end gap-3">
            <div>
              <label className="text-sm font-medium">Últimos días</label>
              <input
                type="number"
                value={dias}
                onChange={(e) => setDias(Math.max(1, Number(e.target.value)))}
                className="w-32 border rounded px-2 py-1 text-sm"
                disabled={loading}
              />
            </div>

            <button
              onClick={onFiltrarByDays}
              className="px-3 py-2 rounded text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60"
              disabled={loading}
            >
              Filtrar
            </button>

            <button
              onClick={resetToIdle}
              className="px-3 py-2 rounded border hover:bg-gray-50"
              disabled={loading}
            >
              « Volver
            </button>
          </div>

          {loading && <div className="text-sm text-gray-700">Cargando…</div>}
          {error && <div className="text-sm text-red-600">{error}</div>}
          {hasFiltered && stats && <Stats {...stats} />}

          {!loading && hasFiltered && visible.length > 0 && (
            <>
              <ToolbarExportSearch
                total={rows.length}
                count={visible.length}
                onExport={() =>
                  exportRowsToXlsx(makeExportFilename(), [...REGISTRO_HEADERS], visible)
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
                  if (Number.isFinite(v))
                    setPage(Math.max(1, Math.min(totalPages, Math.floor(v))))
                }}
              />

              <Tabla
                headers={[...REGISTRO_HEADERS]}
                rows={pageRows}
                sortKey={sortKey}
                sortDir={sortDir}
                onToggleSort={(key) => {
                  if (sortKey !== key) {
                    setSortKey(key)
                    setSortDir("desc")
                    return
                  }
                  if (sortDir === "desc") setSortDir("asc")
                  else if (sortDir === "asc") {
                    setSortKey(null)
                    setSortDir(null)
                  } else setSortDir("desc")
                }}
              />
            </>
          )}
        </>
      )}

      {/* ---------------- POR RANGO ---------------- */}
      {mode === "byRange" && (
        <>
          <div className="flex flex-wrap items-end gap-3">
            <div>
              <label className="text-sm font-medium">Desde</label>
              <input
                type="date"
                value={desde}
                onChange={(e) => setDesde(e.target.value)}
                className="border rounded px-2 py-1 text-sm"
                disabled={loading}
              />
            </div>

            <div>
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
              className="px-3 py-2 rounded text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60"
              disabled={loading}
            >
              Filtrar
            </button>

            <button
              onClick={resetToIdle}
              className="px-3 py-2 rounded border hover:bg-gray-50"
              disabled={loading}
            >
              « Volver
            </button>
          </div>

          {loading && <div className="text-sm text-gray-700">Cargando…</div>}
          {error && <div className="text-sm text-red-600">{error}</div>}
          {hasFiltered && stats && <Stats {...stats} />}

          {!loading && hasFiltered && visible.length > 0 && (
            <>
              <ToolbarExportSearch
                total={rows.length}
                count={visible.length}
                onExport={() =>
                  exportRowsToXlsx(makeExportFilename(), [...REGISTRO_HEADERS], visible)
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
                  if (Number.isFinite(v))
                    setPage(Math.max(1, Math.min(totalPages, Math.floor(v))))
                }}
              />

              <Tabla
                headers={[...REGISTRO_HEADERS]}
                rows={pageRows}
                sortKey={sortKey}
                sortDir={sortDir}
                onToggleSort={(key) => {
                  if (sortKey !== key) {
                    setSortKey(key)
                    setSortDir("desc")
                    return
                  }
                  if (sortDir === "desc") setSortDir("asc")
                  else if (sortDir === "asc") {
                    setSortKey(null)
                    setSortDir(null)
                  } else setSortDir("desc")
                }}
              />
            </>
          )}
        </>
      )}
    </div>
  )
}

// ============================================================
// COMPONENTES AUXILIARES
// ============================================================

function MenuButton({
  titulo,
  desc,
  onClick,
}: {
  titulo: string
  desc: string
  onClick: () => void
}) {
  return (
    <button
      onClick={onClick}
      className="
        group w-full h-[190px] rounded-xl border bg-white
        px-6 py-6
        transition-all
        hover:border-[#99D80C] hover:ring-1 hover:ring-[#99D80C] hover:shadow-sm
        focus:outline-none focus-visible:ring-2 focus-visible:ring-[#99D80C]
      "
    >
      <div className="h-full grid grid-rows-2 text-center">
        {/* Mitad superior: título */}
        <div className="flex items-center justify-center">
          <span className="text-xl font-semibold text-gray-900">
            {titulo}
          </span>
        </div>

        {/* Mitad inferior: descripción (parte desde la mitad) */}
        <div className="flex items-start justify-center pt-1">
          <span className="text-sm text-gray-500 leading-snug px-10">
            {desc}
          </span>
        </div>
      </div>
    </button>
  )
}



function Stats({ initial, removed, final }: { initial: number; removed: number; final: number }) {
  return (
    <div className="text-sm text-gray-600">
      Base inicial: <b>{initial.toLocaleString()}</b> · Dummy eliminados:{" "}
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
    <div className="flex flex-wrap items-center gap-3 text-sm text-gray-600 justify-between">
      <div className="flex items-center gap-3">
        <button
          onClick={onExport}
          className="px-3 py-2 rounded text-white bg-emerald-600 hover:bg-emerald-700"
        >
          Exportar Excel
        </button>

        <div>
          Clientes: {total.toLocaleString()} · Resultados: {count.toLocaleString()}
        </div>
      </div>

      <input
        type="text"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        placeholder="Buscar…"
        className="border rounded px-3 py-2 text-sm min-w-[250px]"
      />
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
    <div className="flex items-center gap-2 text-sm">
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

      Página
      <input
        type="number"
        value={page}
        onChange={(e) => onJump(Number(e.target.value))}
        className="w-14 border rounded px-1 py-1"
      />
      de {totalPages}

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
              const sortable = SORTABLE_HEADERS.includes(h as HeaderKey)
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
                  onClick={() => sortable && onToggleSort(h as HeaderKey)}
                  className={
                    "px-3 py-2 border-b font-semibold select-none " +
                    (sortable ? "cursor-pointer hover:bg-gray-100" : "")
                  }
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
                <td key={h} className="px-3 py-2 border-b">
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
