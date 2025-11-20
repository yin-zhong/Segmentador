// src/lib/http.ts
/**
 * Cliente HTTP genérico para consumir los endpoints Magento del ETL.
 * 
 * - Usa el proxy `/magento` definido en vite.config.ts para evitar CORS.
 * - Incluye automáticamente el header Authorization con el Bearer del entorno.
 * - Muestra errores claros si faltan variables de entorno o hay fallos de red.
 * - Devuelve los datos ya parseados como JSON.
 */

export type FetchOptions = {
  method?: string
  headers?: Record<string, string>
  body?: any
  signal?: AbortSignal
}

/**
 * Obtiene el token Bearer del entorno.
 */
function getAuthHeader(): string | undefined {
  const token = (import.meta.env.P_BEARER_TOKEN || '').trim()
  return token ? `Bearer ${token}` : undefined
}

/**
 * Envuelve fetch para manejar errores y asegurar configuración estándar.
 * 
 * @param pathOrUrl Ruta del endpoint (por ejemplo `/magento/rest/V1/orders`)
 * @param opts Opciones opcionales de fetch
 */
export async function fetchJson<T>(
  pathOrUrl: string,
  opts: FetchOptions = {}
): Promise<T> {
  const isAbsolute = /^https?:\/\//i.test(pathOrUrl)
  const url = isAbsolute ? pathOrUrl : pathOrUrl // proxy maneja /magento/...

  const headers: Record<string, string> = {
    'Accept': 'application/json',
    'Content-Type': 'application/json',
    ...(opts.headers || {}),
  }

  const auth = getAuthHeader()
  if (auth) headers['Authorization'] = auth

  try {
    const res = await fetch(url, {
      method: opts.method ?? 'GET',
      headers,
      body: opts.body ? JSON.stringify(opts.body) : undefined,
      signal: opts.signal,
    })

    // Detecta errores HTTP
    if (!res.ok) {
      const text = await res.text().catch(() => '')
      throw new Error(`HTTP ${res.status} ${res.statusText} — ${url}\n${text}`)
    }

    // Magento responde JSON en la mayoría de los casos
    const data = (await res.json()) as T
    return data
  } catch (err: any) {
    if (err.name === 'AbortError') {
      throw new Error('La solicitud fue cancelada por el usuario.')
    }

    // Cuando fetch lanza un TypeError, normalmente es CORS o red
    if (err instanceof TypeError && err.message.includes('Failed to fetch')) {
      console.error('Error de conexión o CORS:', err)
      throw new Error(
        `No se pudo conectar con el backend (${url}).\n` +
        `Verifica que:\n` +
        `  - El servidor Magento (${import.meta.env.P_API_URL || 'no definido'}) está accesible.\n` +
        `  - Estás usando el proxy /magento en vite.config.ts.\n` +
        `  - Reiniciaste "npm run dev" tras editar el .env.`
      )
    }

    console.error('fetchJson error:', err)
    throw err
  }
}

/**
 * Variante para solicitudes grandes (streaming / POST).
 * 
 * Útil cuando el endpoint devuelve grandes cantidades de datos.
 */
export async function fetchText(
  pathOrUrl: string,
  opts: FetchOptions = {}
): Promise<string> {
  const isAbsolute = /^https?:\/\//i.test(pathOrUrl)
  const url = isAbsolute ? pathOrUrl : pathOrUrl

  const headers: Record<string, string> = {
    'Accept': 'application/json',
    'Content-Type': 'application/json',
    ...(opts.headers || {}),
  }

  const auth = getAuthHeader()
  if (auth) headers['Authorization'] = auth

  try {
    const res = await fetch(url, {
      method: opts.method ?? 'GET',
      headers,
      body: opts.body ? JSON.stringify(opts.body) : undefined,
      signal: opts.signal,
    })
    if (!res.ok) {
      const text = await res.text().catch(() => '')
      throw new Error(`HTTP ${res.status} ${res.statusText} — ${url}\n${text}`)
    }
    return await res.text()
  } catch (err: any) {
    console.error('fetchText error:', err)
    throw err
  }
}
