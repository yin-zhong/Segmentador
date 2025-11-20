import ExcelJS from "exceljs"

// =============================================
// Helper para Descarga en Navegador
// =============================================
// Necesario ya que ExcelJS no tiene una función de "guardar archivo" directa
// en entornos de navegador como lo hacía SheetJS.
function saveAs(blob: Blob, filename: string) {
  // Crea una URL temporal para el Blob y simula un click en un link de descarga
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  URL.revokeObjectURL(url)
}

// =============================================
// Leer Archivo Excel
// =============================================
export async function readLocalXlsx(path: string): Promise<Record<string, any>[]> {
  console.log(`[xlsx] Leyendo archivo: ${path}`)
  const res = await fetch(path)

  if (!res.ok) {
    throw new Error(
      `No se pudo cargar el archivo "${path}" (HTTP ${res.status}).`
    )
  }

  const ab = await res.arrayBuffer()
  const workbook = new ExcelJS.Workbook()
  
  // Carga el arrayBuffer en el Workbook
  await workbook.xlsx.load(ab)

  const worksheet = workbook.getWorksheet(1)
  
  if (!worksheet) {
      console.warn(`[xlsx] El archivo ${path} no contiene la primera hoja de trabajo.`)
      return []
  }

  const rows: Record<string, any>[] = []
  const headers: string[] = []
  
  // 1. Extraer Headers de la primera fila
  worksheet.getRow(1)?.eachCell({ includeEmpty: false }, (cell, colNumber) => {
    // Usamos el valor de la celda como header, si está vacío usamos un nombre genérico
    headers.push(String(cell.value || `Col${colNumber}`).trim())
  })
  
  if (headers.length === 0) {
      console.warn(`[xlsx] No se encontraron headers válidos en ${path}.`)
      return []
  }

  // 2. Extraer Data (comenzando desde la segunda fila)
  // El método `eachRow` es el más eficiente para iterar sobre los datos
  worksheet.eachRow((row, rowNumber) => {
    // Saltamos la fila de headers
    if (rowNumber === 1) return

    const rowObject: Record<string, any> = {}
    let isEmpty = true

    row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
      const headerIndex = colNumber - 1
      const header = headers[headerIndex]
      
      if (header) {
        let value = cell.value

        // Manejo específico del tipo de valor de ExcelJS
        if (typeof value === 'object' && value !== null && 'result' in value) {
          // Si es un valor de fórmula, usamos el resultado.
          value = (value as any).result
        } else if (typeof value === 'object' && value !== null && 'text' in value) {
          // Si es un texto enriquecido, extraemos el texto simple.
          value = (value as any).text
        } else if (value instanceof Date) {
          // Si es una fecha, la convertimos a ISO string para consistencia con localLoader
          value = value.toISOString().slice(0, 10) 
        }

        rowObject[header] = value === null || value === undefined ? "" : value
        
        // Verificamos si la fila contiene algún valor real
        if (rowObject[header] !== "" && rowObject[header] !== null) {
          isEmpty = false
        }
      }
    })

    // Solo añadimos filas que contienen al menos un valor no vacío
    if (!isEmpty) {
      rows.push(rowObject)
    }
  })

  return rows
}


// =============================================
// Exportar filas a Excel (Ahora es ASÍNCRONO)
// =============================================
export async function exportRowsToXlsx(
  filename: string,
  headers: string[],
  rows: Record<string, any>[],
): Promise<void> {
  const workbook = new ExcelJS.Workbook()
  const worksheet = workbook.addWorksheet("Hoja1")

  // Definimos las columnas usando el array de headers.
  worksheet.columns = headers.map((h) => ({ 
    header: h, 
    key: h, 
    width: 20 // Ancho por defecto para mejor visualización
  }))

  // Agregamos los objetos (rows) directamente. ExcelJS usa las 'key' de la columna para mapear.
  worksheet.addRows(rows)

  // Generamos el buffer y el Blob
  const buffer = await workbook.xlsx.writeBuffer()
  const blob = new Blob(
    [buffer], 
    { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }
  )

  // Usamos el helper para forzar la descarga en el navegador
  saveAs(blob, filename)
}