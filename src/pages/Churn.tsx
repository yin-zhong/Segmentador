// src/pages/Churn.tsx
import { useMemo, useState } from "react"
import { exportRowsToXlsx } from "@/lib/xlsx"
import { fetchClientesBase, fetchOrdenesBase } from "@/lib/segmentadorData"

// Tipos
export type Row = Record<string, unknown>
type Mode = "idle" | "byDays" | "byRange"
type SortDir = "asc" | "desc" | null

const PAGE_SIZE = 50

// --- Correos dummy
const DUMMY_RE = /^\s*a\d+(?:-[\dk])?@ariztia2?\.com\s*$/i
function isDummyEmail(v: unknown): boolean {
  const s = String(v ?? "").trim()
  return DUMMY_RE.test(s)
}

// --- Normalizadores
function normalizeId(v: unknown): string {
  let s = String(v ?? "")
  s = s.replace(/[\u200B-\u200D\uFEFF]/g, "").trim()
  if (/^\d+$/.test(s)) s = s.replace(/^0+/, "")
  return s
}

function groupById<T extends Record<string, any>>(rows: T[], idKey: string): Record<string, T[]> {
  const acc: Record<string, T[]> = {}
  for (const r of rows) {
    const k = normalizeId(r[idKey])
    if (!k) continue
    if (!acc[k]) acc[k] = []
    acc[k].push(r)
  }
  return acc
}

function maxIsoDate(rows: Row[], dateKey: string): string | undefined {
  let m: string | undefined
  for (const r of rows) {
    const iso = String(r[dateKey] ?? "")
    if (!iso) continue
    const d = iso.slice(0, 10)
    if (!m || d > m) m = d
  }
  return m
}

// --- Búsqueda normalizada
function norm(v: unknown): string {
  return String(v ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
}

// --- Columnas estándar
const REGISTRO_HEADERS = [
  "Identificador Cliente",
  "RUT",
  "Nombre",
  "Email",
  "Fecha Creación",
] as const

type HeaderKey = typeof REGISTRO_HEADERS[number]
const SORTABLE_HEADERS: HeaderKey[] = [...REGISTRO_HEADERS]

// Proyección
function project(row: Row, headers: readonly string[], index?: number): Row {
  const out: Row = {}
  for (const h of headers) out[h] = row[h] ?? ""
  if (typeof index === "number") (out as any).__seq = index
  return out
}

// Ordenar por tipo
function valueForSort(val: unknown, key: HeaderKey){
  const s = String(val ?? "")
  if (key === "Fecha Creación") {
    const iso = s.slice(0,10).replaceAll("-", "")
    const n = Number(iso)
    return Number.isFinite(n) ? n : -Infinity
  }
  if (/^-?\d+(?:[.,]\d+)?$/.test(s)) {
    const n = Number(s.replace(/\./g,"").replace(",","."))
    if (Number.isFinite(n)) return n
  }
  return norm(s)
}

export default function Churn() {
  const [mode, setMode] = useState<Mode>("idle")

  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const [rows, setRows] = useState<Row[]>([])
  const [filtered, setFiltered] = useState<Row[]>([])
  const [hasFiltered, setHasFiltered] = useState(false)

  const [stats, setStats] =
    useState<{ initial: number; removed: number; final: number } | null>(null)

  const [search, setSearch] = useState<string>("")
  const [sortKey, setSortKey] = useState<HeaderKey | null>(null)
  const [sortDir, setSortDir] = useState<SortDir>(null)

  // Búsqueda aplicada
  const visibleBase = useMemo(() => {
    const q = norm(search)
    if (!q) return filtered
    return filtered.filter(row =>
      Object.values(row).some(val => norm(val).includes(q))
    )
  }, [filtered, search])

  // Orden aplicado
  const visible = useMemo(() => {
    if (!sortKey || !sortDir) return visibleBase

    const arr = [...visibleBase]
    arr.sort((a, b) => {
      const av = valueForSort(a[sortKey], sortKey)
      const bv = valueForSort(b[sortKey], sortKey)
      let cmp = 0

      if (typeof av === "number" && typeof bv === "number")
        cmp = av - bv
      else
        cmp = String(av).localeCompare(String(bv))

      if (cmp === 0) {
        const ia = (a as any).__seq ?? 0
        const ib = (b as any).__seq ?? 0
        cmp = ia - ib
      }

      return sortDir === "asc" ? cmp : -cmp
    })

    return arr
  }, [visibleBase, sortKey, sortDir])

  // Paginación
  const [page, setPage] = useState(1)
  const totalPages = Math.max(1, Math.ceil(visible.length / PAGE_SIZE))
  const pageSafe = Math.min(page, totalPages)

  const startIndex = (pageSafe - 1) * PAGE_SIZE
  const endIndex = Math.min(startIndex + PAGE_SIZE, visible.length)

  const pageRows = useMemo(
    () => visible.slice(startIndex, endIndex),
    [visible, startIndex, endIndex]
  )

  function toggleSort(key: HeaderKey){
    setPage(1)
    if (sortKey !== key) { setSortKey(key); setSortDir("desc"); return }
    if (sortDir === "desc") { setSortDir("asc"); return }
    if (sortDir === "asc")  { setSortKey(null); setSortDir(null); return }
    setSortDir("desc")
  }

  // Filtros
  const [dias, setDias] = useState<number>(90)
  const [desde, setDesde] = useState<string>("")
  const [hasta, setHasta] = useState<string>("")

  function validateRange(): string | null {
    if (!desde || !hasta) return "Debes seleccionar 'Desde' y 'Hasta'."
    if (hasta < desde) return "El rango es inválido."
    return null
  }

  // ⭐ Nueva versión usando segmentadorData.ts
  async function loadBases() {
    const [dfc, dfo] = await Promise.all([
      fetchClientesBase(),
      fetchOrdenesBase(),
    ])
    const byClient = groupById(dfo, "Identificador Cliente")
    return { dfc, byClient }
  }

  // --- CHURN por últimos días ---
  async function onFiltrarByDays() {
    setLoading(true); setError(null); setHasFiltered(false)
    setRows([]); setFiltered([]); setStats(null)
    setPage(1); setSearch(""); setSortKey(null); setSortDir(null)

    try {
      const { dfc, byClient } = await loadBases()

      const today = new Date()
      const todayUTC = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate())
      const corteUTC = todayUTC - dias * 86400000
      const corteISO = new Date(corteUTC).toISOString().slice(0, 10)

      const base: Row[] = []
      let seq = 0

      for (const c of dfc) {
        const id = normalizeId(c["Identificador Cliente"])
        const ords = id ? byClient[id] ?? [] : []
        if (ords.length === 0) continue

        const lastIso = maxIsoDate(ords, "Fecha de Compra")
        if (lastIso && lastIso <= corteISO)
          base.push(project(c, REGISTRO_HEADERS, seq++))
      }

      const initial = base.length
      const sinDummy = base.filter(r => !isDummyEmail(r["Email"]))
      const removed = initial - sinDummy.length
      const final = sinDummy.length

      setRows(dfc)
      setFiltered(sinDummy)
      setStats({ initial, removed, final })
      setHasFiltered(true)
    } catch (err: any) {
      setError(err?.message ?? "Error al cargar datos")
    } finally {
      setLoading(false)
    }
  }

  // --- CHURN por rango ---
  async function onFiltrarByRange() {
    const msg = validateRange()
    if (msg) { setError(msg); return }

    setLoading(true); setError(null); setHasFiltered(false)
    setRows([]); setFiltered([]); setStats(null)
    setPage(1); setSearch(""); setSortKey(null); setSortDir(null)

    try {
      const { dfc, byClient } = await loadBases()

      const d0 = Number(desde.replaceAll("-", ""))
      const d1 = Number(hasta.replaceAll("-", ""))

      const base: Row[] = []
      let seq = 0

      for (const c of dfc) {
        const id = normalizeId(c["Identificador Cliente"])
        const ords = id ? byClient[id] ?? [] : []
        if (ords.length === 0) continue

        const lastIso = maxIsoDate(ords, "Fecha de Compra")
        if (!lastIso) continue

        const x = Number(lastIso.replaceAll("-", ""))
        if (x >= d0 && x <= d1)
          base.push(project(c, REGISTRO_HEADERS, seq++))
      }

      const initial = base.length
      const sinDummy = base.filter(r => !isDummyEmail(r["Email"]))
      const removed = initial - sinDummy.length
      const final = sinDummy.length

      setRows(dfc)
      setFiltered(sinDummy)
      setStats({ initial, removed, final })
      setHasFiltered(true)
    } catch (err: any) {
      setError(err?.message ?? "Error al cargar datos")
    } finally {
      setLoading(false)
    }
  }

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
  }

  function makeExportFilename() {
    const base =
      mode === "byDays" ? `churn_ult_${dias}_dias` :
      mode === "byRange"? `churn_${desde}_a_${hasta}` :
                          "churn_resultado"
    const stamp = new Date().toISOString().slice(0,19).replace(/[:T]/g,"-")
    return `${base}_${stamp}.xlsx`
  }

  return (
    <div className="space-y-5">
      <h1 className="text-xl font-semibold">Churn — Clientes con última compra antigua</h1>

      {/* UI idéntica */}
      {mode === "idle" && (
        <div className="grid gap-3 sm:grid-cols-3 max-w-3xl">
          <button className="rounded-lg border p-4 bg-white hover:bg-blue-50"
            onClick={() => setMode("byDays")}>
            <div className="font-semibold">Churn por últimos días</div>
          </button>

          <button className="rounded-lg border p-4 bg-white hover:bg-blue-50"
            onClick={() => setMode("byRange")}>
            <div className="font-semibold">Churn por rango</div>
          </button>
        </div>
      )}

      {/* CHURN por días */}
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

          {loading && <div className="text-sm text-gray-700">Cargando datos...</div>}
          {error && <div className="text-sm text-red-600">{error}</div>}
          {!loading && hasFiltered && stats && (
            <Stats initial={stats.initial} removed={stats.removed} final={stats.final} />
          )}

          {!loading && hasFiltered && (
            <>
              <ToolbarExportSearch
                total={rows.length}
                count={visible.length}
                onExport={() => exportRowsToXlsx(makeExportFilename(), [...REGISTRO_HEADERS], visible)}
                search={search}
                setSearch={setSearch}
              />

              <Pagination
                page={pageSafe}
                totalPages={totalPages}
                goFirst={() => setPage(1)}
                goPrev={() => setPage(p => Math.max(1, p-1))}
                goNext={() => setPage(p => Math.min(totalPages, p+1))}
                goLast={() => setPage(totalPages)}
                onJump={(v) => {
                  if (!Number.isFinite(v)) return
                  const tgt = Math.max(1, Math.min(totalPages, Math.floor(v)))
                  setPage(tgt)
                }}
              />

              <Tabla
                headers={[...REGISTRO_HEADERS]}
                rows={pageRows}
                sortKey={sortKey}
                sortDir={sortDir}
                onToggleSort={toggleSort}
              />
            </>
          )}
        </>
      )}

      {/* CHURN por rango */}
      {mode === "byRange" && (
        <>
          <div className="flex flex-wrap items-end gap-3">

            <div className="flex flex-col">
              <label className="text-sm font-medium">Desde</label>
              <input
                type="date"
                className="border rounded px-2 py-1 text-sm"
                value={desde}
                onChange={(e) => setDesde(e.target.value)}
                disabled={loading}
              />
            </div>

            <div className="flex flex-col">
              <label className="text-sm font-medium">Hasta</label>
              <input
                type="date"
                className="border rounded px-2 py-1 text-sm"
                value={hasta}
                onChange={(e) => setHasta(e.target.value)}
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

          {loading && <div className="text-sm text-gray-700">Cargando datos...</div>}
          {error && <div className="text-sm text-red-600">{error}</div>}
          {!loading && hasFiltered && stats && (
            <Stats initial={stats.initial} removed={stats.removed} final={stats.final} />
          )}

          {!loading && hasFiltered && (
            <>
              <ToolbarExportSearch
                total={rows.length}
                count={visible.length}
                onExport={() => exportRowsToXlsx(makeExportFilename(), [...REGISTRO_HEADERS], visible)}
                search={search}
                setSearch={setSearch}
              />

              <Pagination
                page={pageSafe}
                totalPages={totalPages}
                goFirst={() => setPage(1)}
                goPrev={() => setPage(p => Math.max(1, p-1))}
                goNext={() => setPage(p => Math.min(totalPages, p+1))}
                goLast={() => setPage(totalPages)}
                onJump={(v) => {
                  if (!Number.isFinite(v)) return
                  const tgt = Math.max(1, Math.min(totalPages, Math.floor(v)))
                  setPage(tgt)
                }}
              />

              <Tabla
                headers={[...REGISTRO_HEADERS]}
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

// --- COMPONENTES (NO SE MODIFICAN) ---
function Stats({ initial, removed, final }: { initial: number; removed: number; final: number }) {
  return (
    <div className="text-sm text-gray-600">
      Base inicial: <b>{initial.toLocaleString()}</b> ·
      Eliminados dummy: <b>{removed.toLocaleString()}</b> ·
      Base final: <b>{final.toLocaleString()}</b>
    </div>
  )
}

function ToolbarExportSearch({
  total, count, onExport, search, setSearch
}: {
  total: number; count: number; onExport: () => void; search: string; setSearch: (v: string) => void
}) {
  return (
    <div className="flex flex-wrap items-center gap-3 text-sm text-gray-600 justify-between">
      <div className="flex items-center gap-3">
        <button
          onClick={onExport}
          className="px-3 py-2 rounded text-white bg-emerald-600 hover:bg-emerald-700">
          Exportar Excel
        </button>
        <div>
          Clientes: {total.toLocaleString()} · Resultados: {count.toLocaleString()}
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

function Pagination({
  page, totalPages, goFirst, goPrev, goNext, goLast, onJump
}: {
  page: number; totalPages: number;
  goFirst: () => void; goPrev: () => void; goNext: () => void; goLast: () => void;
  onJump: (n: number) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <button onClick={goFirst} disabled={page===1}
        className="px-2 py-1 border rounded disabled:opacity-50">«</button>

      <button onClick={goPrev} disabled={page===1}
        className="px-2 py-1 border rounded disabled:opacity-50">Anterior</button>

      <span>Página</span>
      <input
        type="number"
        className="w-16 border rounded px-2 py-1"
        value={page}
        min={1}
        max={totalPages}
        onChange={(e)=>onJump(Number(e.target.value))}
      />

      <span>de {totalPages}</span>

      <button onClick={goNext} disabled={page===totalPages}
        className="px-2 py-1 border rounded disabled:opacity-50">Siguiente</button>

      <button onClick={goLast} disabled={page===totalPages}
        className="px-2 py-1 border rounded disabled:opacity-50">»</button>

      <span className="ml-2 text-gray-500">(50 por página)</span>
    </div>
  )
}

function Tabla({
  headers, rows, sortKey, sortDir, onToggleSort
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
              const isSortable = SORTABLE_HEADERS.includes(h as HeaderKey)
              const active = sortKey === h
              const arrow =
                active && sortDir === "desc" ? " ▼" :
                active && sortDir === "asc"  ? " ▲" : ""

              return (
                <th
                  key={h}
                  className={
                    "px-3 py-2 text-left font-semibold border-b select-none " +
                    (isSortable ? "cursor-pointer hover:bg-gray-100" : "")
                  }
                  onClick={() => isSortable && onToggleSort(h as HeaderKey)}
                >
                  {h}{arrow}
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
