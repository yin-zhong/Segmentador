// src/lib/hooks.ts
import { useEffect, useRef, useState } from "react"
import { apiFetchClientesAll, apiFetchOrdenesAll } from "@/lib/api"
import { mapClientesApi, mapOrdersApi } from "@/lib/mappers"
import type { ClienteRow, OrdenRow } from "@/lib/models"

const memory = {
  clientes: null as ClienteRow[] | null,
  ordenes: null as OrdenRow[] | null,
}

async function fetchClientes(signal?: AbortSignal): Promise<ClienteRow[]> {
  const data = await apiFetchClientesAll(signal)
  return mapClientesApi(data) // → filas normalizadas con "Identificador Cliente", etc.
}

async function fetchOrdenes(signal?: AbortSignal): Promise<OrdenRow[]> {
  const data = await apiFetchOrdenesAll(signal)
  return mapOrdersApi(data) // → filas normalizadas con "Fecha de Compra", etc.
}

/**
 * Permite limpiar el caché en memoria de los hooks (por si quieres forzar recargas).
 */
export function clearHooksCache() {
  memory.clientes = null
  memory.ordenes = null
}

export function useClientes() {
  const [data, setData] = useState<ClienteRow[] | null>(memory.clientes)
  const [loading, setLoading] = useState(!memory.clientes)
  const [error, setError] = useState<string | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    if (memory.clientes) return

    abortRef.current?.abort()
    const ac = new AbortController()
    abortRef.current = ac

    setLoading(true)
    setError(null)

    fetchClientes(ac.signal)
      .then(rows => {
        if (!mountedRef.current) return
        memory.clientes = rows
        setData(rows)
      })
      .catch(e => {
        if (!mountedRef.current) return
        setError(e?.message ?? "Error cargando clientes")
      })
      .finally(() => {
        if (!mountedRef.current) return
        setLoading(false)
      })

    return () => {
      mountedRef.current = false
      ac.abort()
    }
  }, [])

  return { data, loading, error }
}

export function useOrdenes() {
  const [data, setData] = useState<OrdenRow[] | null>(memory.ordenes)
  const [loading, setLoading] = useState(!memory.ordenes)
  const [error, setError] = useState<string | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    if (memory.ordenes) return

    abortRef.current?.abort()
    const ac = new AbortController()
    abortRef.current = ac

    setLoading(true)
    setError(null)

    fetchOrdenes(ac.signal)
      .then(rows => {
        if (!mountedRef.current) return
        memory.ordenes = rows
        setData(rows)
      })
      .catch(e => {
        if (!mountedRef.current) return
        setError(e?.message ?? "Error cargando órdenes")
      })
      .finally(() => {
        if (!mountedRef.current) return
        setLoading(false)
      })

    return () => {
      mountedRef.current = false
      ac.abort()
    }
  }, [])

  return { data, loading, error }
}
