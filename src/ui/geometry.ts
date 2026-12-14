import type { GraphTable } from '../model/types.ts'

export const tableWidth = 244
export const tableHeight = (table: GraphTable) => 46 + Math.max(table.fields.length, 1) * 24 + (table.columnCount > table.fields.length ? 23 : 0)

export function grid(tables: GraphTable[], startY = 0) {
  const columns = Math.min(5, Math.ceil(Math.sqrt(tables.length * 1.5)))
  const points: Record<string, { x: number; y: number }> = Object.create(null)
  let y = startY
  for (let index = 0; index < tables.length; index += columns) {
    const row = tables.slice(index, index + columns)
    row.forEach((table, column) => { points[table.id] = { x: column * (tableWidth + 54), y } })
    y += Math.max(...row.map(tableHeight)) + 47
  }
  return points
}
