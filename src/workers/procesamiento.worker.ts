// procesamiento.worker.ts

// =====================
// TIPOS LOCALES
// =====================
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
  total_compras?: number
  fecha_primera_compra?: string | null
}

// =====================
// LÓGICA DEL WORKER
// =====================

self.onmessage = (event) => {
  const { type, ordenes, clientes } = event.data as {
    type: string
    ordenes: OrdenBase[]
    clientes: ClienteBase[]
  }

  if (type === "procesar") {
    const mapa = new Map<string, { total: number; primera: string }>()

    for (const o of ordenes) {
      const id = String(o["Solicitante"]).replace(/^0+/, "")
      const fecha = String(o["Fecha Creación"]).substring(0, 10)
      if (!id || !fecha) continue

      const entry = mapa.get(id)
      if (!entry) {
        mapa.set(id, { total: 1, primera: fecha })
      } else {
        entry.total++
        if (fecha < entry.primera) entry.primera = fecha
      }
    }

    const enriched: ClienteBase[] = clientes.map((c: ClienteBase) => {
      const id = String(c["Identificador Cliente"]).replace(/^0+/, "")
      const m = mapa.get(id)

      return {
        ...c,
        total_compras: m?.total ?? 0,
        fecha_primera_compra: m?.primera ?? null
      }
    })

    self.postMessage({
      type: "resultado",
      enriched
    })
  }
}
