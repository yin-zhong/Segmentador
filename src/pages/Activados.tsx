// src/pages/Activados.tsx

import { useMemo, useState } from "react"
import { exportRowsToXlsx } from "@/lib/xlsx"
import { fetchClientesBase, type ClienteBase } from "@/lib/segmentadorData"

// ======================================================
// CONFIGURACIÓN DE COLUMNAS
// ======================================================
const HEADERS = [
  "Identificador Cliente",
  "RUT",
  "Nombre",
  "Email",
  "Fecha Creación",
  "total_compras",
  "fecha_primera_compra"
] as const

type HeaderKey = typeof HEADERS[number]
type Row = Record<string, string | number | null | undefined>
type Mode = "idle" | "all" | "byDays" | "byRange"
type SortDir = "asc" | "desc" | null

const PAGE_SIZE = 50

// Correos dummy
const DUMMY_RE = /^\s*a\d+(?:-[\dk])?@ariztia2?\.com\s*$/i
const isDummyEmail = (v: unknown) => DUMMY_RE.test(String(v ?? "").trim())

// ======================================================
// HELPERS
// ======================================================
function project(cliente: ClienteBase): Row {
  return {
    "Identificador Cliente": cliente["Identificador Cliente"],
    "RUT": cliente["RUT"],
    "Nombre": cliente["Nombre"],
    "Email": cliente["Email"],
    "Fecha Creación": cliente["Fecha Creación"],
    "total_compras": cliente.total_compras ?? 0,
    "fecha_primera_compra": cliente.fecha_primera_compra ?? "",
  }
}

function norm(v: unknown): string {
  return String(v ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
}

function valueForSort(val: unknown, key: HeaderKey) {
  if (val == null) return -Infinity
  const s = String(val)

  if (key === "total_compras") {
    return Number(val) || 0
  }
  if (key === "Fecha Creación" || key === "fecha_primera_compra") {
    return Number(s.slice(0, 10).replace(/-/g, "")) || 0
  }
  if (/^-?\d+(?:[.,]\d+)?$/.test(s)) {
    return Number(s.replace(/\./g, "").replace(",", ".")) || 0
  }
  return norm(s)
}

function humanErrorMessage(err: unknown): string {
  const raw = String((err as any)?.message ?? err ?? "").trim()
  return raw || "Ocurrió un error desconocido."
}

// ======================================================
// COMPONENTE PRINCIPAL
// ======================================================
export default function Activados() {
  const [mode, setMode] = useState<Mode>("idle")
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Datos
  const [rows, setRows] = useState<Row[]>([])
  const [filtered, setFiltered] = useState<Row[]>([])
  const [stats, setStats] = useState<{ initial: number; removed: number; final: number } | null>(null)
  const [hasData, setHasData] = useState(false)

  // UI state
  const [search, setSearch] = useState("")
  const [sortKey, setSortKey] = useState<HeaderKey | null>(null)
  const [sortDir, setSortDir] = useState<SortDir>(null)
  const [page, setPage] = useState(1)

  // Filtros
  const [dias, setDias] = useState(30)
  const [desde, setDesde] = useState("")
  const [hasta, setHasta] = useState("")

  // ======================================================
  // FILTRADO + ORDENAMIENTO
  // ======================================================
  const visibleBase = useMemo(() => {
    if (!search) return filtered
    const q = norm(search)
    return filtered.filter(row =>
      HEADERS.some(h => norm(row[h]).includes(q))
    )
  }, [filtered, search])

  const visible = useMemo(() => {
    if (!sortKey || !sortDir) return visibleBase
    return [...visibleBase].sort((a, b) => {
      const av = valueForSort(a[sortKey], sortKey)
      const bv = valueForSort(b[sortKey], sortKey)
      if (typeof av === "number" && typeof bv === "number") {
        return sortDir === "asc" ? av - bv : bv - av
      }
      const cmp = String(av).localeCompare(String(bv))
      return sortDir === "asc" ? cmp : -cmp
    })
  }, [visibleBase, sortKey, sortDir])

  const totalPages = Math.max(1, Math.ceil(visible.length / PAGE_SIZE))
  const pageSafe = Math.max(1, Math.min(page, totalPages))
  const pageRows = useMemo(
    () => visible.slice((pageSafe - 1) * PAGE_SIZE, pageSafe * PAGE_SIZE),
    [visible, pageSafe]
  )

  // ======================================================
  // CARGA + PROCESAMIENTO
  // ======================================================
  async function processData(filterFn: (c: ClienteBase) => boolean) {
    console.log("[Activados] Iniciando carga…")

    setLoading(true)
    setError(null)
    setHasData(false)
    setRows([])
    setFiltered([])

    try {
      const dfc = await fetchClientesBase()

      console.log(`[Activados] Clientes recibidos: ${dfc.length}`)

      const base = dfc
        .filter(c => (c.total_compras ?? 0) > 0)
        .filter(filterFn)
        .map(project)

      const initial = base.length
      const cleaned = base.filter(r => !isDummyEmail(r["Email"]))
      const final = cleaned.length

      setRows(base)
      setFiltered(cleaned)
      setStats({ initial, removed: initial - final, final })
      setHasData(true)

      console.log(`[Activados] Final: ${final} filas visibles`)
    } catch (err) {
      setError(humanErrorMessage(err))
      console.warn("[Activados] Error:", err)
    } finally {
      setLoading(false)
    }
  }

  function onAllActivated() {
    console.log("[Activados] Filtrar: Todos")
    processData(() => true)
  }

  function onFiltrarByDays() {
    const limit = new Date(Date.now() - dias * 86400000)
    const iso = limit.toISOString().slice(0, 10)
    console.log("[Activados] Filtrar últimos días:", dias)
    processData(c => (c.fecha_primera_compra || "") >= iso)
  }

  function onFiltrarByRange() {
    if (!desde || !hasta) {
      setError("Debes seleccionar un rango válido.")
      return
    }
    if (hasta < desde) {
      setError("'Hasta' no puede ser menor que 'Desde'.")
      return
    }
    console.log("[Activados] Filtrar rango:", desde, hasta)

    const a = Number(desde.replace(/-/g, ""))
    const b = Number(hasta.replace(/-/g, ""))

    processData(c => {
      const x = Number((c.fecha_primera_compra || "").replace(/-/g, ""))
      return x >= a && x <= b
    })
  }

  function resetToIdle() {
    setMode("idle")
    setHasData(false)
    setError(null)
  }

  function makeExportFilename() {
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")
    return `activados_${stamp}.xlsx`
  }

  // ======================================================
  // RENDER
  // ======================================================
  return (
    <div className="space-y-5 animate-in fade-in duration-500">
      <h1 className="text-xl font-semibold text-gray-800">Activados — Clientes con Compra</h1>

      {/* MENÚ INICIAL */}
      {mode === "idle" && (
        <div className="grid gap-4 sm:grid-cols-3 max-w-3xl mt-8">
          <MenuButton titulo="Todos Históricos" desc="Lista completa" onClick={() => { setMode("all"); setTimeout(onAllActivated, 0); }} />
          <MenuButton titulo="Últimos Días" desc="Primera compra reciente" onClick={() => setMode("byDays")} />
          <MenuButton titulo="Por Rango" desc="Primera compra entre fechas" onClick={() => setMode("byRange")} />
        </div>
      )}

      {/* PANEL DE FILTROS */}
      {mode !== "idle" && (
        <div className="bg-white p-4 rounded-lg border shadow-sm">
          {mode === "all" && (
            <FiltrosModoAll onFiltrar={onAllActivated} onVolver={resetToIdle} loading={loading} hasData={hasData} />
          )}
          {mode === "byDays" && (
            <FiltroDiasUI dias={dias} setDias={setDias} loading={loading} onFiltrar={onFiltrarByDays} onVolver={resetToIdle} />
          )}
          {mode === "byRange" && (
            <FiltroRangoUI desde={desde} hasta={hasta} setDesde={setDesde} setHasta={setHasta}
              loading={loading} onFiltrar={onFiltrarByRange} onVolver={resetToIdle} />
          )}
        </div>
      )}

      <MensajesUI loading={loading} error={error} stats={stats} hasData={hasData} />

      {/* TABLA */}
      {hasData && filtered.length > 0 && (
        <>
          <ToolbarUI
            total={rows.length}
            count={visible.length}
            onExport={() => exportRowsToXlsx(makeExportFilename(), [...HEADERS], visible)}
            search={search}
            setSearch={setSearch}
          />

          <PaginationUI page={pageSafe} totalPages={totalPages} setPage={setPage} />

          <TablaUI
            headers={HEADERS}
            rows={pageRows}
            sortKey={sortKey}
            sortDir={sortDir}
            onToggleSort={(h) => {
              if (sortKey !== h) { setSortKey(h); setSortDir("desc") }
              else if (sortDir === "desc") setSortDir("asc")
              else if (sortDir === "asc") { setSortKey(null); setSortDir(null) }
              else setSortDir("desc")
              setPage(1)
            }}
          />
        </>
      )}
    </div>
  )
}

// ==============================================================================================
// SUBCOMPONENTES UI
// ==============================================================================================
function MenuButton({ titulo, desc, onClick }: { titulo: string; desc: string; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      className="flex flex-col p-5 rounded-xl border bg-white hover:border-[#99D80C] hover:ring-1 hover:ring-[#99D80C] transition-all"
    >
      <span className="font-bold text-lg text-gray-800">{titulo}</span>
      <span className="text-sm text-gray-500">{desc}</span>
    </button>
  )
}

function FiltrosModoAll({ onFiltrar, onVolver, loading, hasData }: any) {
  return (
    <div className="flex items-center justify-between">
      <span className="text-sm text-gray-500 uppercase">Filtro: Todos</span>
      <div className="flex gap-3">
        {!hasData && !loading && <button onClick={onFiltrar} className="btn-primary">Cargar Datos</button>}
        <button onClick={onVolver} className="btn-secondary">« Volver</button>
      </div>
    </div>
  )
}

function FiltroDiasUI({ dias, setDias, loading, onFiltrar, onVolver }: any) {
  return (
    <div className="flex items-end gap-4">
      <div>
        <label className="text-xs font-bold text-gray-500 uppercase">Últimos días</label>
        <input type="number" min={1} max={3650} value={dias}
          onChange={(e) => setDias(Math.max(1, Number(e.target.value)))}
          className="input-field w-24" />
      </div>
      <button onClick={onFiltrar} disabled={loading} className="btn-primary">Filtrar</button>
      <button onClick={onVolver} className="btn-secondary">« Volver</button>
    </div>
  )
}

function FiltroRangoUI({ desde, hasta, setDesde, setHasta, loading, onFiltrar, onVolver }: any) {
  return (
    <div className="flex items-end gap-4">
      <div>
        <label className="text-xs font-bold text-gray-500 uppercase">Desde</label>
        <input type="date" value={desde} onChange={(e) => setDesde(e.target.value)} className="input-field" />
      </div>
      <div>
        <label className="text-xs font-bold text-gray-500 uppercase">Hasta</label>
        <input type="date" value={hasta} onChange={(e) => setHasta(e.target.value)} className="input-field" />
      </div>
      <button onClick={onFiltrar} disabled={loading} className="btn-primary">Filtrar</button>
      <button onClick={onVolver} className="btn-secondary">« Volver</button>
    </div>
  )
}

function MensajesUI({ loading, error, stats, hasData }: any) {
  if (loading) {
    return (
      <div className="p-4 my-4 bg-white border rounded shadow-sm text-center text-gray-600">
        Cargando datos…
      </div>
    )
  }
  if (error) {
    return (
      <div className="p-4 my-4 bg-red-50 text-red-700 rounded border border-red-200">
        {error}
      </div>
    )
  }
  if (hasData && stats) {
    return (
      <div className="flex gap-4 text-xs text-gray-500 bg-gray-50 p-3 rounded border">
        <span>Base: <b className="text-gray-800">{stats.initial}</b></span>
        <span className="text-gray-300">|</span>
        <span>Dummy eliminados: <b className="text-gray-800">{stats.removed}</b></span>
        <span className="text-gray-300">|</span>
        <span>Visualizando: <b className="text-[#99D80C] text-base">{stats.final}</b></span>
      </div>
    )
  }
  return null
}

function ToolbarUI({ count, onExport, search, setSearch }: any) {
  return (
    <div className="flex justify-between items-center bg-gray-50 p-2 rounded-lg border">
      <button
        onClick={onExport} disabled={count === 0}
        className="px-4 py-2 rounded text-sm font-medium text-white bg-emerald-600 hover:bg-emerald-700"
      >
        Exportar Excel
      </button>
      <input
        type="text"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        placeholder="Buscar…"
        className="w-64 input-field"
      />
    </div>
  )
}

function PaginationUI({ page, totalPages, setPage }: any) {
  return (
    <div className="flex justify-end items-center gap-2 text-sm mt-2">
      <button onClick={() => setPage(1)} disabled={page === 1} className="page-btn">«</button>
      <button onClick={() => setPage(page - 1)} disabled={page === 1} className="page-btn">
        Anterior
      </button>
      <span className="px-2 text-gray-600">Página <b>{page}</b> de <b>{totalPages}</b></span>
      <button onClick={() => setPage(page + 1)} disabled={page === totalPages} className="page-btn">
        Siguiente
      </button>
      <button onClick={() => setPage(totalPages)} disabled={page === totalPages} className="page-btn">
        »
      </button>
    </div>
  )
}

function TablaUI({
  headers,
  rows,
  sortKey,
  sortDir,
  onToggleSort
}: {
  headers: readonly HeaderKey[]
  rows: Row[]
  sortKey: HeaderKey | null
  sortDir: SortDir
  onToggleSort: (h: HeaderKey) => void
}) {
  return (
    <div className="overflow-x-auto border rounded-lg bg-white shadow-sm">
      <table className="min-w-full text-sm text-left">
        <thead className="bg-gray-100 text-gray-700 uppercase text-xs font-bold">
          <tr>
            {headers.map(h => {
              const active = sortKey === h
              return (
                <th
                  key={h}
                  onClick={() => onToggleSort(h)}
                  className={`px-4 py-3 cursor-pointer ${
                    active ? "bg-gray-200 text-black" : ""
                  }`}
                >
                  {h} {active && (sortDir === "asc" ? "▲" : "▼")}
                </th>
              )
            })}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="hover:bg-blue-50">
              {headers.map(h => (
                <td key={h} className="px-4 py-2 text-gray-600">
                  {r[h]}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
