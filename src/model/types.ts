export type Change = 'added' | 'removed' | 'modified' | 'unchanged'

export interface Column {
  id: string
  oid?: string
  name: string
  code: string
  type: string
  mandatory: boolean
  comment?: string
  defaultValue?: string
}

export interface Key {
  code: string
  columns: string[]
  primary: boolean
}

export interface Table {
  id: string
  oid?: string
  name: string
  code: string
  owner?: string
  packageId: string
  packagePath: string
  qualifiedCode: string
  comment?: string
  columns: Column[]
  keys: Key[]
}

export interface Join {
  child?: string
  parent?: string
}

export interface Reference {
  inference?: string
  id: string
  oid?: string
  name: string
  code: string
  child?: string
  parent?: string
  joins: Join[]
  cardinality?: string
  incomplete: boolean
}

export interface Diagnostic {
  object: string
  message: string
}

export interface Summary {
  id: string
  filename: string
  name: string
  kind: 'PDM' | 'PDB' | 'DB'
  guid?: string
  version?: string
  target?: string
  bytes: number
  tables: number
  columns: number
  references: number
  warnings: number
  importMs: number
}

export interface Model {
  summary: Summary
  tables: Map<string, Table>
  references: Map<string, Reference>
  diagnostics: Diagnostic[]
}

export interface TableItem {
  id: string
  name: string
  code: string
  packageId: string
  packagePath: string
  columnCount: number
  change: Change
}

export interface GraphTable extends TableItem {
  fields: Pick<Column, 'id' | 'name' | 'code' | 'type'>[]
  primary: string[]
  foreign: string[]
}

export interface GraphReference {
  inferred?: boolean
  id: string
  source: string
  target: string
  code: string
  cardinality?: string
  incomplete: boolean
  change: Change
}

export interface Scope {
  packageId: string
  focus: string | null
  depth: number
  changedOnly: boolean
}

export interface View {
  packages: { id: string; name: string; count: number }[]
  items: TableItem[]
  totalItems: number
  tables: GraphTable[]
  edges: GraphReference[]
  graphTotal: number

  diff?: { tables: Record<Change, number>; references: Record<Change, number>; assumedMatches: number }
}

export interface TableDetail {
  kind: 'table'
  table: Table
  before?: Table
  change: Change
  match?: 'oid' | 'code'
  columns: { column: Column; before?: Column; change: Change; primary: boolean; foreign: boolean }[]
  references: { id: string; code: string; other: string; inferred?: boolean; direction: '上游' | '下游' | '自引用'; change: Change }[]
}

export interface ReferenceDetail {
  kind: 'reference'
  reference: Reference
  child: string
  parent: string
  joins: { child: string; parent: string }[]
  before?: { child: string; parent: string; joins: { child: string; parent: string }[]; cardinality?: string }
  change: Change
  match?: 'oid' | 'code'
}

export type Detail = TableDetail | ReferenceDetail

export type ViewSource = { model: string; infer?: boolean } | { baseline: string; target: string }

export interface Commands {
  snapshot: { input: { ids: string[] }; output: string[] }
  restore: { input: { chunks: string[]; ids: string[] }; output: Summary[] }
  database: { input: Model; output: Summary }
  import: { input: { file: File; id: string }; output: Summary }
  view: { input: { source: ViewSource; scope: Scope; query: string; listLimit: number; graphLimit: number }; output: View }
  detail: { input: { source: ViewSource; id: string; kind: Detail['kind'] }; output: Detail | null }
  diagnostics: { input: { source: ViewSource }; output: { filename: string; entries: Diagnostic[] }[] }
  drop: { input: { id: string }; output: null }
}

export interface WorkerRequest {
  id: number
  command: keyof Commands
  input: Commands[keyof Commands]['input']
}
