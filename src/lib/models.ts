// src/lib/models.ts

// ----- API MODELS (solo campos que realmente usamos) -----

// Respuesta paginada típica de Magento
export type MagentoList<T> = {
  items: T[]
  total_count: number
}

// src/lib/models.ts
export type MagentoOrder = {
  sap_id?: string | number | null
  created_at?: string | null
  grand_total?: number | string | null
  increment_id?: string | null      // <-- AGREGAR ESTO
  entity_id?: number | null         // <-- opcional pero recomendable
}

// Clientes del endpoint custom martech (tus nombres reales)
export type MartechCustomer = {
  sap_id?: string | number | null
  rut_company?: string | null
  razon_social?: string | null
  email?: string | null
  created_at?: string | null
}

// Puede venir como array directo o como {items,total_count}
export type MartechCustomerResponse =
  | MagentoList<MartechCustomer>
  | MartechCustomer[]

// ----- ALIASES para que api.ts y las pages importen nombres consistentes -----
export type ClienteApi = MartechCustomer
export type OrdenApi   = MagentoOrder

// ----- NORMALIZED ROWS (lo que consumen las páginas) -----

export type ClienteRow = {
  "Identificador Cliente": string
  "RUT": string
  "Nombre": string
  "Email": string
  "Fecha Creación": string // YYYY-MM-DD
}

export type OrdenRow = {
  "Identificador Cliente": string
  "Doc. Venta": string            
  "Fecha de Compra": string       // YYYY-MM-DD
  "Total Facturado": number
}