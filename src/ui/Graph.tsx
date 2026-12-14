import { useEffect, useMemo, useRef, useState } from 'react'
import { Background, BackgroundVariant, BaseEdge, EdgeLabelRenderer, Handle, MarkerType, Position,
  ReactFlow, ReactFlowProvider, useReactFlow, useStore, type Edge, type EdgeProps, type Node, type NodeProps, type XYPosition } from '@xyflow/react'
import { Focus, KeyRound, Minus, Plus, Table2 } from 'lucide-react'
import type { GraphReference, GraphTable } from '../model/types.ts'
import { grid, tableHeight, tableWidth } from './geometry.ts'
import { layoutGraph } from './layout-client.ts'

type TableNode = Node<{ table: GraphTable }, 'table'>
type LinkEdge = Edge<{ reference: GraphReference; lane: number }, 'reference'>
export const changeLabels = { added: '新增', removed: '删除', modified: '修改', unchanged: '未变更' }
const colors = { added: '#198058', removed: '#bf4d66', modified: '#ad6c13', unchanged: '#6c7eaa' }

function TableCard({ data: { table }, selected }: NodeProps<TableNode>) {
  return (
    <article className={`table-card ${table.change} ${selected ? 'selected' : ''}`}>
      <Handle type="target" position={Position.Left} isConnectable={false} />
      <div className="table-card-header">
        <Table2 size={15} />
        <strong title={table.name}>{table.name}</strong>
        {table.change !== 'unchanged' && <span title={changeLabels[table.change]} className="change-dot" />}
      </div>
      {table.fields.map((field) => (
        <div className="table-field" key={field.id}>
          <span className="field-key" title={table.primary.includes(field.id) ? '主键' : table.foreign.includes(field.id) ? '外键' : undefined}>
            {table.primary.includes(field.id) ? <KeyRound size={12} />
              : table.foreign.includes(field.id) ? <small>FK</small> : null}
          </span>
          <span title={field.name}>{field.code}</span>
          <code title={field.type}>{field.type || '—'}</code>
        </div>
      ))}
      {!table.fields.length && <div className="table-field no-fields">无字段</div>}
      {table.columnCount > table.fields.length && <div className="table-card-more">其余 {table.columnCount - table.fields.length} 个字段</div>}
      <Handle type="source" position={Position.Right} isConnectable={false} />
    </article>
  )
}

function RelationEdge({ data, id, source, target, sourceX, sourceY, targetX, targetY, markerEnd, selected }: EdgeProps<LinkEdge>) {
  if (!data) return null
  const { reference, lane } = data
  const bend = Math.max(38, Math.abs(targetX - sourceX) * 0.45)
  const angle = lane * 24
  const self = source === target
  const top = sourceY - 90 - Math.abs(angle)
  const path = self
    ? `M ${sourceX} ${sourceY} C ${sourceX + 76} ${sourceY}, ${sourceX + 54} ${top}, ${(sourceX + targetX) / 2} ${top}
       C ${targetX - 54} ${top}, ${targetX - 76} ${targetY}, ${targetX} ${targetY}`
    : `M ${sourceX} ${sourceY} C ${sourceX + bend} ${sourceY + angle}, ${targetX - bend} ${targetY + angle}, ${targetX} ${targetY}`
  return <>
    <BaseEdge id={id} path={path} markerEnd={markerEnd} interactionWidth={22} style={{
      stroke: colors[reference.change], strokeWidth: selected ? 3 : 1.7, strokeDasharray: reference.incomplete ? '5 4' : undefined,
    }} />
    {(reference.cardinality || selected) && <EdgeLabelRenderer>
      <div className="edge-label" style={{
        transform: `translate(-50%, -50%) translate(${(targetX + sourceX) / 2}px,${self ? top : (targetY + sourceY) / 2 + angle * 0.75}px)`,
      }}>{reference.cardinality ?? reference.code}</div>
    </EdgeLabelRenderer>}
  </>
}

const nodeTypes = { table: TableCard }
const edgeTypes = { reference: RelationEdge }

interface Props {
  tables: GraphTable[]
  edges: GraphReference[]
  selected: { id: string; kind: 'table' | 'reference' } | null
  resizing: boolean
  onSelect: (value: Props['selected']) => void
  onFocus: (id: string) => void
  onReady: () => void
}

function Canvas({ tables, edges, selected, resizing, onSelect, onFocus, onReady }: Props) {
  const flow = useReactFlow<TableNode, LinkEdge>()
  const width = useStore((store) => store.width)
  const height = useStore((store) => store.height)
  const [positions, setPositions] = useState<Record<string, XYPosition>>({})
  const [layoutKey, setLayoutKey] = useState('')
  const key = JSON.stringify([tables.map((table) => [table.id, tableHeight(table)]), edges.map((edge) => [edge.id, edge.source, edge.target])])
  const data = useRef({ tables, edges, onReady })
  data.current = { tables, edges, onReady }
  const ready = tables.length > 0 && layoutKey === key

  useEffect(() => {
    if (!data.current.tables.length) return
    const graph = data.current
    function finish(points: Record<string, XYPosition>) {
      setPositions(points)
      setLayoutKey(key)
    }
    if (!graph.edges.length) {
      finish(grid(graph.tables))
      return
    }
    const controller = new AbortController()
    void layoutGraph(graph.tables, graph.edges, controller.signal).then(finish).catch(() => {
      if (!controller.signal.aborted) finish(grid(graph.tables))
    })
    return () => controller.abort()
  }, [key])

  useEffect(() => {
    if (!ready || !width || !height || resizing) return
    let frame = requestAnimationFrame(() => {
      void flow.fitView({ padding: 0.13, maxZoom: 1.08 })
      frame = requestAnimationFrame(() => data.current.onReady())
    })
    return () => cancelAnimationFrame(frame)
  }, [flow, height, key, ready, resizing, width])

  const nodes = useMemo<TableNode[]>(() => ready ? tables.map((table) => ({
    id: table.id, type: 'table', position: positions[table.id] ?? { x: 0, y: 0 },
    width: tableWidth, height: tableHeight(table), data: { table }, ariaLabel: `表 ${table.name}`,
    selected: selected?.kind === 'table' && selected.id === table.id,
  })) : [], [tables, positions, ready, selected])
  const links = useMemo<LinkEdge[]>(() => {
    if (!ready) return []
    const lanes = new Map<string, number>()
    return edges.map((edge) => {
      const pair = JSON.stringify([edge.source, edge.target])
      const index = lanes.get(pair) ?? 0
      lanes.set(pair, index + 1)
      const lane = index % 2 === 0 ? index / 2 : -(index + 1) / 2
      return {
        id: edge.id, source: edge.source, target: edge.target, type: 'reference', data: { reference: edge, lane },
        ariaLabel: `外键 ${edge.code}`, markerEnd: { type: MarkerType.ArrowClosed, color: colors[edge.change], width: 16, height: 16 },
        selected: selected?.kind === 'reference' && selected.id === edge.id,
      }
    })
  }, [edges, ready, selected])

  return <>
    <ReactFlow nodes={nodes} edges={links} nodeTypes={nodeTypes} edgeTypes={edgeTypes}
      minZoom={0.13} maxZoom={2} nodesDraggable={false} nodesConnectable={false}
      onlyRenderVisibleElements onNodeClick={(_, node) => onSelect({ id: node.id, kind: 'table' })}
      onNodeDoubleClick={(_, node) => onFocus(node.id)} onPaneClick={() => onSelect(null)}
      onEdgeClick={(_, edge) => onSelect({ id: edge.id, kind: 'reference' })} proOptions={{ hideAttribution: true }}>
      <Background variant={BackgroundVariant.Dots} gap={20} size={1.05} color="#ccd4e3" />
    </ReactFlow>
    {tables.length > 0 && !ready && <div className="graph-message" role="status">正在布局 ER 图…</div>}
    {!tables.length && <div className="graph-message">当前范围没有数据表</div>}
    <div className="canvas-controls" aria-label="画布控制">
      <button title="放大" aria-label="放大" onClick={() => { void flow.zoomIn({ duration: 150 }) }}><Plus size={17} /></button>
      <button title="缩小" aria-label="缩小" onClick={() => { void flow.zoomOut({ duration: 150 }) }}><Minus size={17} /></button>
      <button title="适应画布" aria-label="适应画布" onClick={() => { void flow.fitView({ duration: 250, padding: 0.13, maxZoom: 1.08 }) }}><Focus size={17} /></button>
    </div>
  </>
}

export function Graph(props: Props) {
  return <ReactFlowProvider><Canvas {...props} /></ReactFlowProvider>
}
