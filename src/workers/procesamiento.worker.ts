// ======================================================
// procesamiento.worker.ts — Versión TURBO optimizada
// ======================================================

// TIPOS ALINEADOS CON segmentadorData.ts
export type OrdenBase = {
  "Solicitante": string
  "Doc. Venta": string
  "Fecha Creación": string
  "Total Facturado": number
}

export type ClienteBase = {
  "Identificador Cliente": string
  "RUT": string
  "Nombre": string
  "Email": string
  "Fecha Creación": string
  total_compras: number
  fecha_primera_compra: string | null
}

// ======================================================
// HELPERS RÁPIDOS
// ======================================================

// Normaliza ID eliminando ceros a la izquierda
const normId = (v: string): string => v.replace(/^0+/, "")

// Asegura formato YYYY-MM-DD
const normDate = (d: string): string => d.slice(0, 10)

// ======================================================
// LÓGICA DEL WORKER — Súper optimizada
// ======================================================

self.onmessage = (event) => {
  const { type, ordenes, clientes } = event.data as {
    type: string
    ordenes: OrdenBase[]
    clientes: ClienteBase[]
  }

  if (type !== "procesar") return

  // ----------------------------------------------
  // 1) Construir MAPA de órdenes por cliente
  // ----------------------------------------------

  // Usamos un Map con objetos mutables para máxima velocidad
  const mapa = new Map<string, { total: number; primera: string }>()

  for (let i = 0; i < ordenes.length; i++) {
    const o = ordenes[i]

    const id = normId(o["Solicitante"] ?? "")
    if (!id) continue

    const fecha = normDate(o["Fecha Creación"] ?? "")
    if (!fecha) continue

    let entry = mapa.get(id)
    if (!entry) {
      mapa.set(id, { total: 1, primera: fecha })
    } else {
      entry.total++
      // Mantener la fecha mínima (primera compra)
      if (fecha < entry.primera) entry.primera = fecha
    }
  }

  // ----------------------------------------------
  // 2) Enriquecer clientes
  // ----------------------------------------------

  const enriched = new Array<ClienteBase>(clientes.length)

  for (let i = 0; i < clientes.length; i++) {
    const c = clientes[i]
    const id = normId(c["Identificador Cliente"] ?? "")
    const m = mapa.get(id)

    enriched[i] = {
      ...c,
      total_compras: m?.total ?? 0,
      fecha_primera_compra: m?.primera ?? null
    }
  }

  // ----------------------------------------------
  // 3) Responder al thread principal
  // ----------------------------------------------

  self.postMessage({
    type: "resultado",
    enriched
  })
}
