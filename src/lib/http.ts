// src/lib/http.ts

/**
 * Cliente HTTP genérico del proyecto.
 * 
 * - Usa el proxy `/magento` en vite.config.ts
 * - Agrega automáticamente el Bearer Token
 * - Maneja errores y respuestas no JSON
 * - Devuelve datos parseados (o lanza error claro)
 * - Es utilizado por api.ts como capa delgada de transporte
 */

export type FetchOptions = {
  method?: string
  headers?: Record<string, string>
  body?: any
  signal?: AbortSignal
}

/* ============================================================================
   AUTH HEADER — obtiene el Bearer desde variables de entorno Vite
============================================================================ */

function getAuthHeader(): string | undefined {
  const token = (import.meta.env.P_BEARER_TOKEN || "").trim()
  return token ? `Bearer ${token}` : undefined
}

/* ============================================================================
   fetchJson — cliente HTTP estándar para Magento/REST
============================================================================ */

export async function fetchJson<T>(
  pathOrUrl: string,
  opts: FetchOptions = {}
): Promise<T> {
  const isAbsolute = /^https?:\/\//i.test(pathOrUrl)
  const url = isAbsolute ? pathOrUrl : pathOrUrl

  const headers: Record<string, string> = {
    Accept: "*/*",
    ...(opts.headers || {}),
  }

  // Agregar token si existe
  const auth = getAuthHeader()
  if (auth) headers["Authorization"] = auth

  // Content-Type solo si hay body
  if (opts.body) {
    headers["Content-Type"] = "application/json"
  }

  try {
    const res = await fetch(url, {
      method: opts.method ?? "GET",
      headers,
      body: opts.body ? JSON.stringify(opts.body) : undefined,
      signal: opts.signal,
    })

    if (!res.ok) {
      const text = await res.text().catch(() => "")
      console.error(`[api] ERROR HTTP ${res.status} → ${url}`)
      console.error(text)
      throw new Error(`HTTP ${res.status} ${res.statusText}`)
    }

    const rawText = await res.text()

    try {
      return JSON.parse(rawText) as T
    } catch {
      console.error("[api] ERROR: respuesta no es JSON válido")
      console.error(rawText)
      throw new Error("Respuesta no es JSON válido")
    }
  } catch (err) {
    console.error("[api] ERROR DE RED:", err)
    throw err
  }
}

/* ============================================================================
   fetchText — para respuestas grandes o streaming
============================================================================ */

export async function fetchText(
  pathOrUrl: string,
  opts: FetchOptions = {}
): Promise<string> {
  const isAbsolute = /^https?:\/\//i.test(pathOrUrl)
  const url = isAbsolute ? pathOrUrl : pathOrUrl

  const headers: Record<string, string> = {
    Accept: "application/json",
    ...(opts.headers || {}),
  }

  const auth = getAuthHeader()
  if (auth) headers["Authorization"] = auth

  if (opts.body) headers["Content-Type"] = "application/json"

  try {
    const res = await fetch(url, {
      method: opts.method ?? "GET",
      headers,
      body: opts.body ? JSON.stringify(opts.body) : undefined,
      signal: opts.signal,
    })

    if (!res.ok) {
      const text = await res.text().catch(() => "")
      console.error(`[api] ERROR HTTP ${res.status} → ${url}`)
      console.error(text)
      throw new Error(`HTTP ${res.status} ${res.statusText}`)
    }

    return await res.text()
  } catch (err) {
    console.error("[api] ERROR DE RED (fetchText):", err)
    throw err
  }
}

/* ============================================================================
   fetchXml — para endpoints XML específicos (poco usado)
============================================================================ */

export async function fetchXml(
  pathOrUrl: string,
  opts: FetchOptions = {}
): Promise<Document> {
  const isAbsolute = /^https?:\/\//i.test(pathOrUrl)
  const url = isAbsolute ? pathOrUrl : pathOrUrl

  const headers: Record<string, string> = {
    Accept: "application/xml",
    ...(opts.headers || {}),
  }

  const auth = getAuthHeader()
  if (auth) headers["Authorization"] = auth

  const res = await fetch(url, {
    method: opts.method ?? "GET",
    headers,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
    signal: opts.signal,
  })

  if (!res.ok) {
    const t = await res.text().catch(() => "")
    console.error(`[api] ERROR XML HTTP ${res.status} → ${url}`)
    console.error(t)
    throw new Error(`HTTP ${res.status}`)
  }

  const text = await res.text()
  return new DOMParser().parseFromString(text, "application/xml")
}
