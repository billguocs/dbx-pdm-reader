import { inferReferences } from './infer.ts'
import type {
  Change, Column, Commands, Detail, GraphReference, GraphTable, Model, Reference,
  ReferenceDetail, Scope, Table, TableDetail, TableItem, View,
} from './types.ts'

type Match = 'oid' | 'code'
type Identified = { id: string; oid?: string; code: string }
type Pair<T> = { after: T; before?: T; match?: Match } | { after?: undefined; before: T; match?: undefined }
type Entry<T> = Pair<T> & { id: string; change: Change }

const collator = new Intl.Collator('zh-CN', { numeric: true })
const counts = (): Record<Change, number> => ({ added: 0, removed: 0, modified: 0, unchanged: 0 })
const entryValue = <T>(entry: { after?: T; before?: T }): T => entry.after ?? entry.before!
const snapshotId = (id: string, before = false) => `${before ? 'b' : 't'}:${id}`
const serialize = (value: unknown) => JSON.stringify(value)

function uniqueBy<T>(objects: T[], key: (item: T) => string | undefined) {
  const index = new Map<string, T | null>()
  for (const item of objects) {
    const value = key(item)
    if (value) index.set(value, index.has(value) ? null : item)
  }
  return index
}

function matchObjects<T extends Identified>(before: T[], after: T[], key: (item: T, previous: boolean) => string | undefined): Pair<T>[] {
  const beforeOid = uniqueBy(before, (item) => item.oid)
  const afterOid = uniqueBy(after, (item) => item.oid)
  const beforeCode = uniqueBy(before, (item) => key(item, true))
  const afterCode = uniqueBy(after, (item) => key(item, false))
  const byOid = new Map<string, T>()
  for (const item of after) {
    const original = item.oid && afterOid.get(item.oid) === item ? beforeOid.get(item.oid) : undefined
    if (original) byOid.set(item.id, original)
  }
  const matched = new Set([...byOid.values()].map((item) => item.id))
  const pairs: Pair<T>[] = after.map((item) => {
    const original = byOid.get(item.id)
    if (original) return { after: item, before: original, match: 'oid' }
    const code = key(item, false)
    const sameCode = code && afterCode.get(code) === item ? beforeCode.get(code) : undefined
    if (sameCode && !matched.has(sameCode.id) && (!item.oid || !sameCode.oid || item.oid === sameCode.oid)) {
      matched.add(sameCode.id)
      return { after: item, before: sameCode, match: 'code' }
    }
    return { after: item }
  })
  for (const item of before) {
    if (!matched.has(item.id)) pairs.push({ before: item })
  }
  return pairs
}

function makeEntry<T extends Identified>(pair: Pair<T>, compare: boolean, different: () => boolean): Entry<T> {
  const change = !compare ? 'unchanged' : !pair.after ? 'removed' : !pair.before ? 'added' : different() ? 'modified' : 'unchanged'
  return { ...pair, id: snapshotId(entryValue(pair).id, !pair.after), change }
}

function columnSignature(column: Column) {
  return serialize([column.name, column.code, column.type, column.mandatory, column.comment, column.defaultValue])
}

function columnPairs(pair: Pair<Table>): Pair<Column>[] {
  if (!pair.after) return pair.before.columns.map((before) => ({ before }))
  if (!pair.before) return pair.after.columns.map((after) => ({ after }))
  return matchObjects(pair.before.columns, pair.after.columns, (column) => column.code)
}

function tableChanged(before: Table, after: Table, pairs: Pair<Column>[]) {
  if (serialize([before.name, before.qualifiedCode, before.comment]) !== serialize([after.name, after.qualifiedCode, after.comment])) return true
  if (pairs.some((pair) => !pair.before || !pair.after || columnSignature(pair.before) !== columnSignature(pair.after))) return true
  const beforeColumnIds = new Map(pairs.map((pair) => [pair.before?.id, pair.after?.id]))
  const previousOrder = before.columns.map((column) => beforeColumnIds.get(column.id))
  if (after.columns.some((column, index) => column.id !== previousOrder[index])) return true
  const keySignature = (table: Table, previous: boolean) => table.keys.map((key) => serialize([
    key.code, key.primary, key.columns.map((id) => previous ? beforeColumnIds.get(id) : id),
  ])).sort().join('\n')
  return keySignature(before, true) !== keySignature(after, false)
}

export function createExplorer(target: Model, baseline?: Model, infer = false) {
  const comparing = Boolean(baseline)
  const tableItems = new Map<string, TableItem>()
  const tableEntries = new Map<string, Entry<Table>>()
  const columnLinks = new Map<string, string>()
  const tableLinks = new Map<string, string>()
  const tablePairs = baseline
    ? matchObjects([...baseline.tables.values()], [...target.tables.values()], (table) => table.qualifiedCode)
    : [...target.tables.values()].map((after): Pair<Table> => ({ after }))
  const diff = { tables: counts(), references: counts(), assumedMatches: 0 }
  for (const pair of tablePairs) {
    const table = entryValue(pair)
    const pairs = pair.before && pair.after ? columnPairs(pair) : []
    const entry = makeEntry(pair, comparing, () => tableChanged(pair.before!, pair.after!, pairs))
    tableEntries.set(entry.id, entry)
    tableItems.set(entry.id, {
      id: entry.id, name: table.name, code: table.code,
      packageId: snapshotId(table.packageId, !pair.after), packagePath: table.packagePath,
      columnCount: table.columns.length, change: entry.change,
    })
    if (pair.before) tableLinks.set(pair.before.id, entry.id)
    for (const match of pairs) {
      if (match.before && match.after) columnLinks.set(match.before.id, match.after.id)
      if (match.match === 'code') diff.assumedMatches += 1
    }
    if (pair.match === 'code') diff.assumedMatches += 1
    diff.tables[entry.change] += 1
  }
  const packageLinks = new Map<string, string>()
  for (const entry of tableEntries.values()) {
    if (entry.before && entry.after && entry.before.packagePath === entry.after.packagePath) {
      packageLinks.set(snapshotId(entry.before.packageId, true), snapshotId(entry.after.packageId))
    }
  }
  const packageItems = new Map<string, View['packages'][number]>()
  for (const item of tableItems.values()) {
    item.packageId = packageLinks.get(item.packageId) ?? item.packageId
    const pkg = packageItems.get(item.packageId) ?? { id: item.packageId, name: item.packagePath, count: 0 }
    pkg.count += 1
    packageItems.set(pkg.id, pkg)
  }
  const packages = [...packageItems.values()].sort((a, b) => collator.compare(a.name, b.name))
  const items = [...tableItems.values()].sort((a, b) => collator.compare(a.name, b.name) || a.id.localeCompare(b.id))
  const searchIndex = items.map((item) => [item, `${item.name}\n${item.code}\n${item.packagePath}`.toLocaleLowerCase()] as const)

  function endpoint(id: string | undefined, previous: boolean) {
    return id ? previous ? tableLinks.get(id) : snapshotId(id) : undefined
  }

  const relationCode = (ref: Reference, previous: boolean) => {
    const child = endpoint(ref.child, previous)
    const parent = endpoint(ref.parent, previous)
    return child && parent ? serialize([child, parent, ref.code]) : undefined
  }
  const relationPairs = baseline
    ? matchObjects([...baseline.references.values()], [...target.references.values()], relationCode)
    : [...target.references.values()].map((after): Pair<Reference> => ({ after }))
  if (infer && !baseline) {
    for (const after of inferReferences(target)) relationPairs.push({ after })
  }
  const relationEntries = new Map<string, Entry<Reference>>()
  const adjacency = new Map<string, GraphReference[]>()
  const targetForeign = new Set<string>()
  const baselineForeign = new Set<string>()
  function collectForeign(ref: Reference | undefined, columns: Set<string>) {
    if (ref?.inference || !ref?.child || !ref.parent) return
    for (const join of ref.joins) if (join.child) columns.add(join.child)
  }
  function referenceSignature(ref: Reference, previous: boolean) {
    const column = (id: string | undefined) => id && (previous ? columnLinks.get(id) ?? snapshotId(id, true) : id)
    return serialize([ref.name, ref.code, endpoint(ref.child, previous), endpoint(ref.parent, previous),
      ref.cardinality, ref.incomplete, ref.joins.map((join) => [column(join.child), column(join.parent)])])
  }
  for (const pair of relationPairs) {
    collectForeign(pair.after, targetForeign)
    collectForeign(pair.before, baselineForeign)
    const entry = makeEntry(pair, comparing, () => referenceSignature(pair.before!, true) !== referenceSignature(pair.after!, false))
    const ref = entryValue(entry)
    relationEntries.set(entry.id, entry)
    diff.references[entry.change] += 1
    if (entry.match === 'code') diff.assumedMatches += 1
    const child = endpoint(ref.child, !entry.after)
    const parent = endpoint(ref.parent, !entry.after)
    if (!child || !parent) continue
    const edge = { id: entry.id, source: child, target: parent, code: ref.code, cardinality: ref.cardinality,
      inferred: Boolean(ref.inference), incomplete: ref.incomplete, change: entry.change }
    for (const id of new Set([child, parent])) {
      const neighbors = adjacency.get(id) ?? []
      neighbors.push(edge)
      adjacency.set(id, neighbors)
    }
  }

  function graphIds(scope: Scope): string[] {
    if (scope.focus && tableItems.has(scope.focus)) {
      const visited = new Set([scope.focus])
      let frontier = [scope.focus]
      for (let depth = 0; depth < scope.depth && frontier.length; depth += 1) {
        const next: string[] = []
        for (const id of frontier) {
          for (const edge of adjacency.get(id) ?? []) {
            const other = edge.source === id ? edge.target : edge.source
            if (!visited.has(other)) {
              visited.add(other)
              next.push(other)
            }
          }
        }
        frontier = next
      }
      return [...visited]
    }
    if (scope.changedOnly) {
      const changed = new Set<string>()
      for (const [id, edges] of adjacency) if (edges.some((edge) => edge.change !== 'unchanged')) changed.add(id)
      return items.filter((item) => (item.change !== 'unchanged' || changed.has(item.id))
        && (!scope.packageId || item.packageId === scope.packageId)).map((item) => item.id)
    }
    return items.filter((item) => !scope.packageId || item.packageId === scope.packageId).map((item) => item.id)
  }

  function toGraphTable(id: string): GraphTable {
    const entry = tableEntries.get(id)!
    const table = entryValue(entry)
    const primary = table.keys.filter((key) => key.primary).flatMap((key) => key.columns)
    const foreignColumns = entry.after ? targetForeign : baselineForeign
    const foreign = table.columns.filter((column) => foreignColumns.has(column.id)).map((column) => column.id)
    const keyIds = new Set([...primary, ...foreign])
    const visible = table.columns.filter((column) => keyIds.has(column.id)).slice(0, 6)
    if (visible.length < 6) visible.push(...table.columns.filter((column) => !keyIds.has(column.id)).slice(0, 6 - visible.length))
    return {
      ...tableItems.get(id)!, primary, foreign,
      fields: visible.map(({ id, name, code, type }) => ({ id, name, code, type })),
    }
  }

  function firstGraphTables(ids: string[], scope: Scope, limit: number) {
    if (scope.focus || ids.length <= limit) return new Set(ids.slice(0, limit))
    const available = new Set(ids)
    const visible = new Set<string>()
    for (const id of ids) {
      for (const edge of adjacency.get(id) ?? []) {
        const other = edge.source === id ? edge.target : edge.source
        if (!available.has(other)) continue
        const additions = [...new Set([id, other])].filter((entry) => !visible.has(entry))
        if (visible.size + additions.length <= limit) {
          for (const entry of additions) visible.add(entry)
        }
      }
      if (visible.size === limit) return visible
    }
    for (const id of ids) {
      if (visible.size === limit) break
      visible.add(id)
    }
    return visible
  }

  function view({ scope, query, listLimit, graphLimit }: Omit<Commands['view']['input'], 'source'>): View {
    const searched = query.trim().toLocaleLowerCase()
    const filtered = searchIndex.filter(([item, search]) => (!scope.packageId || item.packageId === scope.packageId)
      && (!scope.changedOnly || item.change !== 'unchanged' || adjacency.get(item.id)?.some((edge) => edge.change !== 'unchanged'))
      && (!searched || search.includes(searched)))
    const ids = graphIds(scope)
    const visible = firstGraphTables(ids, scope, graphLimit)
    const edges = new Map<string, GraphReference>()
    for (const id of visible) {
      for (const edge of adjacency.get(id) ?? []) {
        if (visible.has(edge.target) && visible.has(edge.source)) edges.set(edge.id, edge)
      }
    }
    return {
      packages, items: filtered.slice(0, listLimit).map(([item]) => item), totalItems: filtered.length,
      tables: [...visible].map(toGraphTable), edges: [...edges.values()], graphTotal: ids.length,
      diff: comparing ? diff : undefined,
    }
  }

  function tableDetail(entry: Entry<Table>): TableDetail {
    const table = entryValue(entry)
    const targetPrimary = new Set(entry.after?.keys.filter((key) => key.primary).flatMap((key) => key.columns))
    const baselinePrimary = new Set(entry.before?.keys.filter((key) => key.primary).flatMap((key) => key.columns))
    return {
      kind: 'table', table, before: entry.after ? entry.before : undefined, change: entry.change, match: entry.match,
      columns: columnPairs(entry).map((pair) => {
        const column = entryValue(pair)
        const colEntry = makeEntry(pair, comparing, () => columnSignature(pair.before!) !== columnSignature(pair.after!))
        return { column, before: pair.after ? pair.before : undefined, change: colEntry.change,
          primary: (pair.after ? targetPrimary : baselinePrimary).has(column.id),
          foreign: (pair.after ? targetForeign : baselineForeign).has(column.id) }
      }),
      references: (adjacency.get(entry.id) ?? []).map((edge) => {
        const upstream = edge.source === entry.id
        const other = tableItems.get(upstream ? edge.target : edge.source)!
        return { id: edge.id, code: edge.code, other: other.name, inferred: edge.inferred,
          direction: edge.source === edge.target ? '自引用' : upstream ? '上游' : '下游', change: edge.change }
      }),
    }
  }

  function endpoints(reference: Reference, model: Model) {
    const child = reference.child ? model.tables.get(reference.child) : undefined
    const parent = reference.parent ? model.tables.get(reference.parent) : undefined
    return {
      child: child?.name ?? '未解析', parent: parent?.name ?? '未解析', cardinality: reference.cardinality,
      joins: reference.joins.map((join) => ({
        child: child?.columns.find((col) => col.id === join.child)?.code ?? '未解析',
        parent: parent?.columns.find((col) => col.id === join.parent)?.code ?? '未解析',
      })),
    }
  }

  function detail(id: string, kind: Detail['kind']): Detail | null {
    if (kind === 'table') {
      const entry = tableEntries.get(id)
      return entry ? tableDetail(entry) : null
    }
    const entry = relationEntries.get(id)
    if (!entry) return null
    const reference = entryValue(entry)
    const value: ReferenceDetail = {
      kind, reference, change: entry.change, match: entry.match,
      ...endpoints(reference, entry.after ? target : baseline!),
      before: entry.after && entry.before && baseline ? endpoints(entry.before, baseline) : undefined,
    }
    return value
  }
  return { view, detail }
}
