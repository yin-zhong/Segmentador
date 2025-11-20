import { create } from "zustand"

export type Row = Record<string, unknown>

type State = {
  headers: string[]
  rows: Row[]          // datos limpios/mapeados
  setData: (headers: string[], rows: Row[]) => void
  clear: () => void
}

export const useDataStore = create<State>((set) => ({
  headers: [],
  rows: [],
  setData: (headers, rows) => set({ headers, rows }),
  clear: () => set({ headers: [], rows: [] }),
}))
