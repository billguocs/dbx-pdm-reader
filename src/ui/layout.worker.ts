import ELK, { type ElkNode } from 'elkjs/lib/elk.bundled.js'
import type { GraphReference, GraphTable } from '../model/types.ts'
import { grid, tableHeight, tableWidth } from './geometry.ts'

const elk = new ELK()
self.onmessage = async ({ data }: MessageEvent<{ tables: GraphTable[]; edges: GraphReference[] }>) => {
  const { tables, edges } = data
  const connected = new Set(edges.filter((edge) => edge.source !== edge.target).flatMap((edge) => [edge.source, edge.target]))
  const linked = tables.filter((table) => connected.has(table.id))
  // Bound layered layout work when expanding large, densely linked schemas.
  if (!linked.length || linked.length > 500 || edges.length > 2000) {
    self.postMessage(grid(tables))
    return
  }
  try {
    const layout = await elk.layout<ElkNode>({
      id: 'root',
      layoutOptions: {
        'elk.algorithm': 'layered', 'elk.direction': 'RIGHT', 'elk.spacing.nodeNode': '48',
        'elk.layered.spacing.nodeNodeBetweenLayers': '102', 'elk.padding': '[top=0,left=0,bottom=0,right=0]',
      },
      children: linked.map((table) => ({ id: table.id, width: tableWidth, height: tableHeight(table) })),
      edges: edges.filter((edge) => edge.source !== edge.target).map((edge) => ({
        id: edge.id, sources: [edge.source], targets: [edge.target],
      })),
    })
    self.postMessage({
      ...grid(tables.filter((table) => !connected.has(table.id)), (layout.height ?? 0) + 62),
      ...Object.fromEntries((layout.children ?? []).map((node) => [node.id, { x: node.x ?? 0, y: node.y ?? 0 }])),
    })
  } catch {
    self.postMessage(grid(tables))
  }
}
