import type { Column, Model, Reference, Table } from './types.ts'

function compact(name: string) {
  return name.toLowerCase().replace(/[\s_-]/g, '')
}

function tableNames(code: string) {
  const raw = code.replace(/([a-z\d])([A-Z])/g, '$1_$2').toLowerCase()
  const names = new Set<string>()
  for (const variant of [raw, raw.replace(/^(?:t|tb|tbl|sys|biz|dim|dbo)_+/, '')]) {
    const name = compact(variant)
    if (!name) continue
    names.add(name)
    if (/ies$/.test(name)) names.add(name.slice(0, -3) + 'y')
    else if (/(?:ches|shes|xes|sses)$/.test(name)) names.add(name.slice(0, -2))
    else if (/[^sui]s$/.test(name)) names.add(name.slice(0, -1))
  }
  return names
}

function typeKey(type: string) {
  return type.trim().toLowerCase().replace(/\s+/g, ' ')
    .replace(/^(int|bigint|tinyint|smallint|mediumint)\(\d+\)/, '$1')
    .replace(/^(integer|int4|serial)\b/, 'int').replace(/^(int8|bigserial)\b/, 'bigint')
    .replace(/^int2\b/, 'smallint').replace(/^character varying\b/, 'varchar')
    .replace(/\s*([(),])\s*/g, '$1')
}

interface Candidate {
  parent: Table
  primary: Column[]
  anchor: Column
}

// Only index names tied to a table and a primary key. Never join on bare "id".
export function inferReferences(model: Model): Reference[] {
  const declared = new Set<string>()
  for (const ref of model.references.values()) {
    for (const join of ref.joins) if (join.child) declared.add(join.child)
  }
  const index = new Map<string, Candidate[]>()
  const scopeKey = (table: Table, field: string) => JSON.stringify([table.owner, table.packageId, field])
  for (const parent of model.tables.values()) {
    const key = parent.keys.find(k => k.primary)
    if (!key?.columns.length) continue
    const fields = new Map(parent.columns.map(c => [c.id, c]))
    const primary = Array.from(key.columns, id => fields.get(id)).filter((c): c is Column => !!c)
    if (primary.length !== key.columns.length) continue
    for (const anchor of primary) {
      const pk = compact(anchor.code)
      if (!pk || !typeKey(anchor.type)) continue
      const aliases = new Set<string>()
      for (const name of tableNames(parent.code)) {
        aliases.add(name + pk)
        if (pk.startsWith(name) && pk.length > name.length) aliases.add(pk)
        if (primary.length === 1 && (pk.endsWith('id') || pk === 'key')) aliases.add(name + 'id')
      }
      for (const alias of aliases) {
        const token = scopeKey(parent, alias)
        const entries = index.get(token) ?? []
        entries.push({ parent, primary, anchor })
        index.set(token, entries)
      }
    }
  }

  const result = new Map<string, Reference>()
  for (const child of model.tables.values()) {
    const fields = new Map<string, Column | null>()
    for (const column of child.columns) {
      const name = compact(column.code)
      fields.set(name, fields.has(name) ? null : column)
    }
    for (const [name, column] of fields) {
      if (!column || name === 'id' || declared.has(column.id)) continue
      const matches: Reference[] = []
      for (const { parent, primary, anchor } of index.get(scopeKey(child, name)) ?? []) {
        if (child === parent) continue
        const joins = []
        for (const pk of primary) {
          if (pk !== anchor && compact(pk.code) === 'id') break
          const field = pk === anchor ? column : fields.get(compact(pk.code))
          if (!field || declared.has(field.id) || !typeKey(pk.type) || typeKey(field.type) !== typeKey(pk.type)) break
          joins.push({ child: field.id, parent: pk.id })
        }
        if (new Set(joins.map(j => j.child)).size !== primary.length) continue
        const id = JSON.stringify(['inferred', child.id, parent.id, joins])
        const code = '推断 · ' + column.code + ' → ' + parent.code
        matches.push({ id, name: code, code, child: child.id, parent: parent.id, joins, incomplete: false,
          inference: '字段 ' + column.code + ' 与表 ' + parent.code + ' 的命名匹配，且完整匹配主键 ' +
            primary.map(c => c.code + ' (' + c.type + ')').join('、') + ' 的类型。此关系未经数据库约束确认。' })
      }
      if (matches.length === 1) result.set(matches[0].id, matches[0])
    }
  }
  return [...result.values()]
}
