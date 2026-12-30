import { t, locale } from '../i18n.ts'
import { Fragment, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, ChevronRight, Search } from 'lucide-react'
import type { Column, TableDetail } from '../model/types.ts'
import { changeLabels } from './Graph.tsx'

type Field = TableDetail['columns'][number]
type Constraint = '' | 'primary' | 'foreign' | 'mandatory' | 'nullable'

const typeKey = (type: string) => `type:${type.trim().replace(/\s+/g, ' ').toUpperCase()}`
const columnSearchText = ({ name, code, comment }: Column) => `${name}\n${code}\n${comment ?? ''}`.toLowerCase()

function matchesConstraint(field: Field, constraint: Constraint) {
  switch (constraint) {
    case 'primary': return field.primary
    case 'foreign': return field.foreign
    case 'mandatory': return field.column.mandatory
    case 'nullable': return !field.column.mandatory
    default: return true
  }
}

function FieldProperties({ column, before }: { column: Column; before?: Column }) {
  return <dl className="field-properties">
    {column.defaultValue !== undefined && <div><dt>{t('默认值')}</dt><dd><code>{column.defaultValue || '空字符串'}</code></dd></div>}
    {column.comment && <div><dt>{t('备注')}</dt><dd>{column.comment}</dd></div>}
    {before && <div>
      <dt>{t('基线')}</dt>
      <dd>
        <span>{before.name}{before.code !== before.name && <> · <code>{before.code}</code></>}</span>
        <span><code>{before.type || '未声明'}</code> · {before.mandatory ? t('必填') : t('可空')}</span>
        {before.defaultValue !== undefined && <span>{t('默认值')} <code>{before.defaultValue || '空字符串'}</code></span>}
        {before.comment && <span>{before.comment}</span>}
      </dd>
    </div>}
  </dl>
}

export function FieldTable({ columns, compare, fullPage }: {
  columns: TableDetail['columns']; compare: boolean; fullPage: boolean
}) {
  const heading = useId()
  const [query, setQuery] = useState('')
  const [type, setType] = useState('')
  const [constraint, setConstraint] = useState<Constraint>('')
  const [changedOnly, setChangedOnly] = useState(false)
  const [expanded, setExpanded] = useState<string | null>(null)
  const section = useRef<HTMLElement>(null)
  const [extraColumns, setExtraColumns] = useState(false)
  const normalizedQuery = query.trim().toLowerCase()
  const filtered = Boolean(normalizedQuery || type || constraint || changedOnly)

  useLayoutEffect(() => {
    const element = section.current
    if (!element) return
    const measure = () => setExtraColumns(element.clientWidth >= 680)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const { indexed, types } = useMemo(() => {
    const declarations = new Map<string, string>()
    const indexed = columns.map((field) => {
      const key = typeKey(field.column.type)
      if (!declarations.has(key)) declarations.set(key, field.column.type.trim() || '未声明')
      return {
        field, key,
        search: field.before ? `${columnSearchText(field.column)}\n${columnSearchText(field.before)}` : columnSearchText(field.column),
      }
    })
    const types = [...declarations].sort(([, a], [, b]) => a.localeCompare(b, locale, { numeric: true }))
    return { indexed, types }
  }, [columns])
  const rows = indexed.filter(({ field, key, search }) => (!normalizedQuery || search.includes(normalizedQuery))
    && (!type || key === type) && matchesConstraint(field, constraint) && (!changedOnly || field.change !== 'unchanged'))

  function clearFilters() {
    setQuery('')
    setType('')
    setConstraint('')
    setChangedOnly(false)
  }

  return <section ref={section} aria-labelledby={heading}>
    <div className="section-label">
      <h4 id={heading}>{t('字段')}</h4>
      <output className="field-count" aria-label={t('字段筛选结果')} aria-live="polite">
        {filtered ? `${rows.length} / ${columns.length}` : columns.length}
      </output>
    </div>
    {columns.length > 0 && <div className="field-toolbar">
      <label className="search-field">
        <Search size={15} />
        <input type="search" aria-label={t('搜索字段')} value={query} placeholder={t('搜索字段名、编码或备注')}
          onChange={(event) => setQuery(event.target.value)} />
      </label>
      <div className="field-filters">
        <label className="field-filter">
          <span>{t('类型')}</span>
          <select aria-label={t('字段类型')} value={type} onChange={(event) => setType(event.target.value)}>
            <option value="">{t('全部')}</option>
            {types.map(([key, label]) => <option value={key} key={key}>{label}</option>)}
          </select>
        </label>
        <label className="field-filter">
          <span>{t('约束')}</span>
          <select aria-label={t('字段约束')} value={constraint} onChange={(event) => setConstraint(event.target.value as Constraint)}>
            <option value="">{t('全部')}</option>
            <option value="primary">{t('主键')}</option>
            <option value="foreign">{t('外键')}</option>
            <option value="mandatory">{t('必填')}</option>
            <option value="nullable">{t('可空')}</option>
          </select>
        </label>
      </div>
      {(compare || filtered) && <div className="field-filter-actions">
        {compare && <label className="check-field">
          <input type="checkbox" checked={changedOnly} onChange={(event) => setChangedOnly(event.target.checked)} />{t('仅显示变更字段')}
        </label>}
        {filtered && <button className="text-button" onClick={clearFilters}>{t('清除筛选')}</button>}
      </div>}
    </div>}
    {rows.length ? <div className="field-table-scroll" role="region" aria-label={t('字段表格滚动区')} tabIndex={fullPage ? undefined : 0}>
      <table className={`detail-table field-table ${extraColumns ? 'field-table-expanded' : ''}`} aria-labelledby={heading}>
        <thead><tr>
          <th scope="col">{t('字段名 / 编码')}</th><th scope="col">{t('数据类型')}</th><th scope="col">{t('约束')}</th>
          {extraColumns && <><th scope="col">{t('默认值')}</th><th scope="col">{t('备注')}</th></>}
        </tr></thead>
        <tbody>{rows.map(({ field }) => {
          const { column, before, change, primary, foreign } = field
          const key = `${change}:${column.id}`
          const previous = change === 'modified' ? before : undefined
          const hasProperties = Boolean(column.defaultValue !== undefined || column.comment || previous)
          return <Fragment key={key}>
            <tr className={`field-row ${change}`}>
              <th scope="row">
                <div className="field-label">
                  <div className="field-identity">
                    <code>{column.code}</code>
                    {hasProperties && <button className="icon-button field-disclosure" type="button" aria-expanded={expanded === key}
                      aria-label={`${expanded === key ? t('收起') : t('展开')}${t('字段')} ${column.code} ${t('的详情')}`}
                      title={expanded === key ? t('收起字段详情') : t('展开字段详情')}
                      onClick={() => setExpanded(expanded === key ? null : key)}>
                      {expanded === key ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                    </button>}
                  </div>
                  {column.name !== column.code && <span className="field-name">{column.name}</span>}
                </div>
              </th>
              <td>
                <code className="field-type">{column.type || '未声明'}</code>
                {previous && previous.type !== column.type && <small className="field-old-type">{t('原')} {previous.type || '未声明'}</small>}
              </td>
              <td><div className="field-badges">
                {primary && <span className="key-chip" title={t('主键')} aria-label={t('主键')}>PK</span>}
                {foreign && <span className="key-chip foreign" title={t('外键')} aria-label={t('外键')}>FK</span>}
                <span className="field-nullability">{column.mandatory ? t('必填') : t('可空')}</span>
                {change !== 'unchanged' && <span className={`change-tag ${change}`}>{t(changeLabels[change])}</span>}
              </div></td>
              {extraColumns && <>
                <td><code className="field-summary">{column.defaultValue === undefined ? '—' : column.defaultValue || '空字符串'}</code></td>
                <td><span className="field-summary">{column.comment || '—'}</span></td>
              </>}
            </tr>
            {expanded === key && hasProperties && <tr><td colSpan={extraColumns ? 5 : 3} className="field-properties-cell">
              <FieldProperties column={column} before={previous} />
            </td></tr>}
          </Fragment>
        })}</tbody>
      </table>
    </div> : <p className="muted compact" role="status">{columns.length ? t('未找到符合条件的字段。') : t('此表没有字段。')}</p>}
  </section>
}
