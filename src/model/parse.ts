import { SaxesParser, type SaxesTagNS } from 'saxes'
import type { Column, Diagnostic, Key, Model, Reference, Summary, Table } from './types.ts'

const objectKinds = new Set(['Model', 'Package', 'Table', 'Column', 'Key', 'Reference', 'ReferenceJoin', 'User'])
const attributes = new Set([
  'Name', 'Code', 'ObjectID', 'Comment', 'DataType', 'Column.Mandatory', 'Mandatory',
  'DefaultValue', 'Cardinality', 'Reference.Cardinality', 'Owner',
])
const collections = new Set([
  'ParentTable', 'ChildTable', 'ParentKey', 'PrimaryKey', 'Key.Columns', 'Columns',
  'Object1', 'Object2', 'ParentColumn', 'ChildColumn', 'Owner',
])
const relativeId = '{CDE44E21-9669-11D1-9914-006097355D9B}'
export const maxFileSize = 256 * 1024 * 1024
const maxDiagnostics = 500

interface RawObject {
  id: string
  kind: string
  parent?: RawObject
  attributes: Record<string, string>
  refs: Record<string, string[]>
  children: RawObject[]
}

interface Frame {
  object?: RawObject
  collection?: { name: string; owner: RawObject }
  attribute?: { name: string; owner: RawObject; value: string }
}

export const normalizedId = (value?: string): string | undefined =>
  value?.trim().replace(/^\{|\}$/g, '').toLowerCase() || undefined

export function fileKind(filename: string): Summary['kind'] {
  if (/\.pdb$/i.test(filename)) return 'PDB'
  if (/\.pdm$/i.test(filename)) return 'PDM'
  throw new Error('请选择扩展名为 .pdm 或 .pdb 的 PowerDesigner 文件。')
}

function property(object: RawObject, name: string) {
  return object.attributes[name]?.trim() || undefined
}

function identity(object: RawObject) {
  const name = property(object, 'Name') ?? property(object, 'Code') ?? object.id
  return { id: object.id, oid: normalizedId(property(object, 'ObjectID')), name, code: property(object, 'Code') ?? name }
}

function tagAttribute(tag: SaxesTagNS, name: string) {
  return tag.attributes[name]?.value
}

function processingAttributes(body: string) {
  return Object.fromEntries(Array.from(body.matchAll(/([\w.]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g),
    ([, key, quoted, single]) => [key.toLowerCase(), quoted ?? single]))
}

function requiredFileType(pi: Record<string, string>, tables: number) {
  if (pi.signature && pi.signature !== 'PDM_DATA_MODEL_XML') return false
  if (pi.type && pi.type.toUpperCase() !== relativeId) return false
  return Boolean(pi.signature || pi.type || tables)
}

export function createModelParser(filename: string, id: string, bytes: number) {
  const started = performance.now()
  const kind = fileKind(filename)
  const stack: Frame[] = []
  const ids = new Map<string, number>()
  const duplicateIds = new Set<string>()
  const objects = new Map<string, RawObject>()
  let pi: Record<string, string> = {}
  let model: RawObject | undefined
  let root = false
  const parser = new SaxesParser({ xmlns: true })
  parser.on('error', (error) => {
    const position = error.message.match(/^\d+:\d+/)?.[0] ?? String(parser.line)
    throw new Error(`XML 无法解析，请检查文件是否完整（位置 ${position}）。`)
  })
  parser.on('doctype', () => { throw new Error('此文件包含不支持的 XML 文档类型声明。') })
  parser.on('processinginstruction', ({ target, body }) => {
    if (target.toLowerCase() === 'powerdesigner') pi = processingAttributes(body)
  })
  parser.on('opentag', (tag) => {
    if (stack.length > 512) throw new Error('XML 嵌套层级超出读取限制。')
    if (!stack.length) {
      root = tag.local === 'Model' && !tag.uri
      if (!root) throw new Error('XML 根元素与 PowerDesigner 模型格式不符。')
    }
    const parent = stack.at(-1)
    const frame: Frame = {}
    if (tag.uri === 'object') {
      const objectId = tagAttribute(tag, 'Id')
      const linked = tagAttribute(tag, 'Ref') ?? objectId
      if (linked && parent?.collection) {
        const { name, owner } = parent.collection
        ;(owner.refs[name] ??= []).push(linked)
      }
      if (objectId) {
        const occurrences = (ids.get(objectId) ?? 0) + 1
        ids.set(objectId, occurrences)
        if (occurrences > 1) duplicateIds.add(objectId)
        if (objectKinds.has(tag.local)) {
          const owner = stack.at(-2)?.object
          const object: RawObject = {
            id: occurrences === 1 ? objectId : `${objectId}\u0000${occurrences}`,
            kind: tag.local, parent: owner, children: [],
            attributes: Object.create(null), refs: Object.create(null),
          }
          frame.object = object
          objects.set(object.id, object)
          owner?.children.push(object)
          if (tag.local === 'Model' && !model) model = object
        }
      }
    }
    if (parent?.object && tag.uri === 'collection' && collections.has(tag.local)) {
      frame.collection = { name: tag.local, owner: parent.object }
    }
    if (parent?.object && tag.uri === 'attribute' && attributes.has(tag.local)) {
      frame.attribute = { name: tag.local, owner: parent.object, value: '' }
    }
    stack.push(frame)
  })
  function append(text: string) {
    const attribute = stack.at(-1)?.attribute
    if (attribute) {
      if (attribute.value.length + text.length > 1024 * 1024) throw new Error('模型属性超出读取限制。')
      attribute.value += text
    }
  }
  parser.on('text', append)
  parser.on('cdata', append)
  parser.on('closetag', () => {
    const attribute = stack.pop()?.attribute
    if (attribute) attribute.owner.attributes[attribute.name] = attribute.value
  })
  return {
    write: (text: string) => { parser.write(text) },
    close(): Model {
      parser.close()
      if (!root || !model) throw new Error('找不到 PowerDesigner 物理模型对象。')
      const data = resolveModel(model, objects, duplicateIds)
      if (!requiredFileType(pi, data.tables.size)) throw new Error('请选择 PowerDesigner 物理数据模型。')
      const guid = normalizedId(property(model, 'ObjectID'))
      const headerGuid = normalizedId(pi.id)
      if (guid && headerGuid && guid !== headerGuid) {
        data.diagnostics.unshift({ object: model.id, message: '文件头与模型对象 GUID 不一致，文件身份未确认。' })
        data.warningCount += 1
      }
      return {
        tables: data.tables,
        references: data.references,
        diagnostics: data.diagnostics,
        summary: {
          id, filename, kind, bytes,
          name: property(model, 'Name') ?? filename,
          guid: guid && headerGuid && guid !== headerGuid ? undefined : guid ?? headerGuid,
          version: pi.version,
          target: pi.target,
          tables: data.tables.size,
          columns: data.columnCount,
          references: data.references.size,
          warnings: data.warningCount,
          importMs: Math.round(performance.now() - started),
        },
      }
    },
  }
}

function resolveModel(model: RawObject, objects: Map<string, RawObject>, duplicateIds: Set<string>) {
  const tables = new Map<string, Table>()
  const references = new Map<string, Reference>()
  const diagnostics: Diagnostic[] = [...duplicateIds].slice(0, maxDiagnostics).map((id) => ({
    object: id, message: '多个对象共用 XML ID。保留对象数据，但此 ID 的引用无法安全解析。',
  }))
  const columnOwners = new Map<string, string>()
  let columnCount = 0
  let warningCount = duplicateIds.size
  function reference(object: RawObject, name: string) {
    const value = object.refs[name]?.[0]
    return value && !duplicateIds.has(value) ? value : undefined
  }
  function report(object: RawObject, message: string) {
    warningCount += 1
    if (diagnostics.length < maxDiagnostics) diagnostics.push({ object: identity(object).name, message })
  }
  for (const object of objects.values()) {
    if (object.kind !== 'Table') continue
    const packages: RawObject[] = []
    for (let owner = object.parent; owner?.kind === 'Package'; owner = owner.parent) packages.unshift(owner)
    const cols = object.children.filter((child) => child.kind === 'Column')
    const columns: Column[] = cols.map((column) => {
      columnOwners.set(column.id, object.id)
      return {
        ...identity(column),
        type: property(column, 'DataType') ?? '',
        mandatory: /^(1|true|yes)$/i.test(property(column, 'Column.Mandatory') ?? property(column, 'Mandatory') ?? ''),
        comment: property(column, 'Comment'),
        defaultValue: property(column, 'DefaultValue'),
      }
    })
    columnCount += columns.length
    const primaryKey = reference(object, 'PrimaryKey')
    const keys: Key[] = object.children.filter((child) => child.kind === 'Key').map((key) => {
      const sourceColumns = key.refs['Key.Columns'] ?? key.refs.Columns ?? []
      const keyColumns = sourceColumns.filter((column) => !duplicateIds.has(column) && columnOwners.get(column) === object.id)
      if (keyColumns.length !== sourceColumns.length) report(key, '键引用了无法解析的字段。')
      return { code: identity(key).code, columns: keyColumns, primary: key.id === primaryKey }
    })
    if (primaryKey && !keys.some((key) => key.primary)) report(object, '主键引用无法解析。')
    const ownerId = reference(object, 'Owner')
    const ownerObject = ownerId ? objects.get(ownerId) : undefined
    const owner = ownerObject ? identity(ownerObject).code : property(object, 'Owner')
    const tableIdentity = identity(object)
    tables.set(object.id, {
      ...tableIdentity, columns, keys, owner,
      packageId: packages.at(-1)?.id ?? model.id,
      packagePath: packages.map((entry) => identity(entry).name).join(' / ') || '模型根目录',
      qualifiedCode: JSON.stringify([packages.map((entry) => identity(entry).code), owner ?? '', tableIdentity.code]),
      comment: property(object, 'Comment'),
    })
  }
  for (const object of objects.values()) {
    if (object.kind !== 'Reference') continue
    const childId = reference(object, 'ChildTable')
    const parentId = reference(object, 'ParentTable')
    const child = childId && tables.has(childId) ? childId : undefined
    const parent = parentId && tables.has(parentId) ? parentId : undefined
    const joins = object.children.filter((entry) => entry.kind === 'ReferenceJoin').map((join) => {
      let parentColumn = reference(join, 'ParentColumn') ?? reference(join, 'Object1')
      let childColumn = reference(join, 'ChildColumn') ?? reference(join, 'Object2')
      if (parent && child && parent !== child && parentColumn && childColumn
            && columnOwners.get(parentColumn) === child && columnOwners.get(childColumn) === parent) {
        ;[parentColumn, childColumn] = [childColumn, parentColumn]
      }
      return {
        parent: parent && parentColumn && columnOwners.get(parentColumn) === parent ? parentColumn : undefined,
        child: child && childColumn && columnOwners.get(childColumn) === child ? childColumn : undefined,
      }
    })
    if (!child || !parent) report(object, '引用的父表或子表无法解析，可能指向外部模型。')
    const incomplete = !child || !parent || !joins.length || joins.some((join) => !join.child || !join.parent)
    if (child && parent && incomplete) report(object, '引用的字段配对不完整。')
    references.set(object.id, {
      ...identity(object), child, parent, joins, incomplete,
      cardinality: property(object, 'Cardinality') ?? property(object, 'Reference.Cardinality'),
    })
  }
  return { tables, references, diagnostics, columnCount, warningCount }
}

function getDecoder(bytes: Uint8Array) {
  const [a, b] = bytes
  const prefix = new TextDecoder('windows-1252').decode(bytes)
  const encoding = /<\?xml[^>]*\bencoding\s*=\s*["']([^"']+)/i.exec(prefix)?.[1]
  const label = (a === 0xff && b === 0xfe) || (a === 0x3c && b === 0) ? 'utf-16le'
    : (a === 0xfe && b === 0xff) || (a === 0 && b === 0x3c) ? 'utf-16be' : encoding ?? 'utf-8'
  let decoder: TextDecoder
  try {
    decoder = new TextDecoder(label, { fatal: true })
  } catch {
    throw new Error(`当前浏览器不支持文件声明的编码 ${label}。`)
  }
  const opening = new TextDecoder(label).decode(bytes).trimStart()
  if (!opening) throw new Error('文件为空或缺少 XML 内容。')
  if (!opening.startsWith('<')) {
    throw new Error('文件不是可读的 PowerDesigner XML。二进制模型请先在 PowerDesigner 中另存为 XML。')
  }
  return decoder
}

export async function parseFile(file: File, id: string, progress: (fraction: number) => void, signal?: AbortSignal): Promise<Model> {
  fileKind(file.name)
  if (!file.size) throw new Error('文件为空。')
  if (file.size > maxFileSize) throw new Error('文件超过 256 MiB 的单文件读取限制。')
  const started = performance.now()
  const decoder = getDecoder(new Uint8Array(await file.slice(0, 1024).arrayBuffer()))
  const parser = createModelParser(file.name, id, file.size)
  let lastProgress = -1
  const chunkSize = 256 * 1024
  for (let offset = 0; offset < file.size; offset += chunkSize) {
    signal?.throwIfAborted()
    const end = Math.min(offset + chunkSize, file.size)
    const chunk = await file.slice(offset, end).arrayBuffer()
    signal?.throwIfAborted()
    let text: string
    try {
      text = decoder.decode(chunk, { stream: end < file.size })
    } catch {
      throw new Error('文件字节与 XML 声明的编码不一致。')
    }
    parser.write(text)
    const step = Math.floor(18 * end / file.size)
    if (step !== lastProgress) {
      progress(step / 20)
      lastProgress = step
    }
  }
  const result = parser.close()
  result.summary.importMs = Math.round(performance.now() - started)
  progress(1)
  return result
}
