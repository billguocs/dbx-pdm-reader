import { useEffect, useState } from 'react'
import { ArrowDownLeft, ArrowRight, ArrowUpRight, CircleAlert, Database, GitBranch, Maximize2, Minimize2, Table2, X } from 'lucide-react'
import type { Change, Detail, ReferenceDetail, TableDetail } from '../model/types.ts'
import { FieldTable } from './FieldTable.tsx'
import { changeLabels } from './Graph.tsx'

export function ChangeText({ change }: { change: Change }) {
  return change === 'unchanged' ? null : <span className={`change-tag ${change}`}>{changeLabels[change]}</span>
}

interface Props {
  detail: Detail | null
  loading: boolean
  compare: boolean
  onClose: () => void
  onFocus: (id: string) => void
  onReference: (id: string) => void
}

function Relations({ detail, onReference }: { detail: TableDetail; onReference: Props['onReference'] }) {
  return <>
    <h4 className="section-label">表关系 <span>{detail.references.length}</span></h4>
    {detail.references.length ? <ul className="detail-list">
      {detail.references.map((ref) => <li key={ref.id}>
        <button className="relation-row" onClick={() => onReference(ref.id)}>
          {ref.direction === '上游' ? <ArrowUpRight size={15} /> : ref.direction === '下游' ? <ArrowDownLeft size={15} /> : <GitBranch size={15} />}
          <span><strong>{ref.other}</strong><small>{ref.direction} · {ref.code}</small></span>
          <ChangeText change={ref.change} />
        </button>
      </li>)}
    </ul> : <p className="muted compact">此表没有已解析的引用。</p>}
  </>
}

function keyRows(table: TableDetail['table']) {
  const columns = new Map(table.columns.map((col) => [col.id, col.code]))
  return table.keys.map((key) => ({
    code: key.code,
    type: key.primary ? '主键' : '候选键',
    columnCodes: key.columns.map((id) => columns.get(id) ?? id).join('、'),
  }))
}

function KeyList({ rows, label }: { rows: ReturnType<typeof keyRows>; label: string }) {
  return <>
    <h4 className="section-label">{label} <span>{rows.length}</span></h4>
    <ul className="detail-list mapping-list">{rows.map((key, index) => <li key={index}>
      <strong>{key.code}</strong><small>{key.type} · {key.columnCodes}</small>
    </li>)}</ul>
  </>
}

function TablePanel({ detail, compare, fullPage, onReference, onFocus }: {
  detail: TableDetail; compare: boolean; fullPage: boolean; onReference: Props['onReference']; onFocus: Props['onFocus']
}) {
  const { table, before, columns } = detail
  const keys = keyRows(table)
  const previousKeys = before ? keyRows(before) : undefined
  const keysChanged = previousKeys && JSON.stringify(keys) !== JSON.stringify(previousKeys)
  const previousComment = before?.comment === table.comment ? undefined : before?.comment
  return <>
    <div className="detail-heading">
      <div className="detail-overview">
        <div className="detail-icon"><Table2 size={20} /></div>
        <div className="detail-identity">
          <h3>{table.name}</h3>
          <div className="detail-meta">
            {table.code !== table.name && <code>{table.code}</code>}
            <span>{table.packagePath}{table.owner && ` · ${table.owner}`}</span>
            <ChangeText change={detail.change} />
          </div>
        </div>
        <button className="secondary compact-button" onClick={() => onFocus(`${detail.change === 'removed' ? 'b' : 't'}:${table.id}`)}>查看上下游 <ArrowRight size={14} /></button>
      </div>
      {detail.match === 'code' && <p className="compact">按限定编码匹配</p>}
      {before && (before.name !== table.name || before.code !== table.code || before.packagePath !== table.packagePath)
        && <p className="compact">基线：{before.packagePath} / {before.name} ({before.code})</p>}
      {(table.comment || previousComment) && <details className="table-notes">
        <summary>表备注</summary>
        <div className="table-note-content" role="region" aria-label="表备注内容" tabIndex={0}>
          {table.comment && <p>{table.comment}</p>}
          {previousComment && <p><strong>基线备注</strong>{previousComment}</p>}
        </div>
      </details>}
    </div>
    <FieldTable columns={columns} compare={compare} fullPage={fullPage} />
    {(keys.length > 0 || keysChanged) && <KeyList rows={keys} label={keysChanged ? '目标键' : '键'} />}
    {keysChanged && <KeyList rows={previousKeys} label="基线键" />}
    <Relations detail={detail} onReference={onReference} />
  </>
}

function MappingTable({ joins, label }: { joins: ReferenceDetail['joins']; label: string }) {
  return joins.length > 0 ? <table className="detail-table mapping-table" aria-label={label}>
    <thead><tr><th scope="col">子表字段</th><th scope="col">父表字段</th></tr></thead>
    <tbody>{joins.map((join, index) => <tr key={index}>
      <td><code>{join.child}</code></td><td><code>{join.parent}</code></td>
    </tr>)}</tbody>
  </table> : <p className="muted compact">没有已解析的字段映射。</p>
}

function ReferencePanel({ detail }: { detail: ReferenceDetail }) {
  const { reference } = detail
  return <>
    <div className="detail-heading">
      <div className="detail-overview">
        <div className="detail-icon"><GitBranch size={21} /></div>
        <div className="detail-identity">
          <h3>{reference.name}</h3>
          <div className="detail-meta">
            {reference.code !== reference.name && <code>{reference.code}</code>}
            <span>{detail.child} <ArrowRight size={13} /> {detail.parent}</span>
            <span>基数 {reference.cardinality ?? '未知'}</span>
            <ChangeText change={detail.change} />
          </div>
        </div>
      </div>
      {detail.match === 'code' && <p className="compact">按端点与约束编码匹配</p>}
      {reference.incomplete && <div className="inline-warning"><CircleAlert size={15} />字段映射不完整</div>}
    </div>
    <h4 className="section-label">字段映射 <span>{detail.joins.length}</span></h4>
    <MappingTable joins={detail.joins} label="字段映射" />
    {detail.before && detail.change === 'modified' && <>
      <h4 className="section-label">基线关系</h4>
      <p className="muted compact">{detail.before.child} → {detail.before.parent} · 基数 {detail.before.cardinality ?? '未知'}</p>
      <MappingTable joins={detail.before.joins} label="基线字段映射" />
    </>}
  </>
}

export function Details({ detail, loading, compare, onClose, onFocus, onReference }: Props) {
  const [fullPage, setFullPage] = useState(false)

  useEffect(() => {
    if (!fullPage) return
    function exitOnEscape(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.defaultPrevented || document.querySelector('dialog[open]')) return
      event.preventDefault()
      setFullPage(false)
    }
    window.addEventListener('keydown', exitOnEscape)
    return () => window.removeEventListener('keydown', exitOnEscape)
  }, [fullPage])

  return <aside id="object-inspector" className={`inspector ${fullPage ? 'inspector-full' : ''}`} aria-label="对象详情">
    <div className="pane-title">
      <h2>对象详情</h2>
      <div className="inspector-actions">
        {(detail || fullPage) && <button className="secondary compact-button inspector-view-toggle"
          onClick={() => setFullPage(!fullPage)}>
          {fullPage ? <><Minimize2 size={14} />返回 ER 图</> : <><Maximize2 size={14} />全页查看</>}
        </button>}
        {detail && <button className="icon-button" title="清除选择" aria-label="清除选择" onClick={() => {
          setFullPage(false)
          onClose()
        }}><X size={16} /></button>}
      </div>
    </div>
    <div className="inspector-scroll" tabIndex={fullPage ? 0 : undefined}
      role={fullPage ? 'region' : undefined} aria-label={fullPage ? '详情内容' : undefined}
      key={detail ? `${detail.kind}:${detail.kind === 'table' ? detail.table.id : detail.reference.id}` : 'empty'}>
      {loading ? <p className="muted compact" role="status">正在读取详情…</p>
        : detail?.kind === 'table' ? <TablePanel detail={detail} compare={compare} fullPage={fullPage}
          onReference={onReference} onFocus={(id) => { setFullPage(false); onFocus(id) }} />
          : detail?.kind === 'reference' ? <ReferencePanel detail={detail} />
            : <div className="inspector-empty">
              <div><Database size={23} /></div>
              <strong>{compare ? '查看对象变更' : '选择一个对象'}</strong>
              <p>点击表或关系连线，查看字段、键和映射详情。</p>
            </div>}
    </div>
  </aside>
}
