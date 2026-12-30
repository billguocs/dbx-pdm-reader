import type { Model, Table, Reference } from './types.ts'
import { clickhouse, db2, duckdb, h2, oracle, sqlServer } from './catalogs.ts'

export interface Connection {
  id: string
  name: string
  dbType: string
  dialect: string
  databaseType?: string
  schema?: string
  connected: boolean
}

export interface DatabaseHost {
  listConnections(): Promise<Connection[]>
  queryData(request: { connectionId: string; database?: string; sql: string; maxRows: number; timeoutMs: number }):
    Promise<{ rows: unknown[][]; truncated: boolean }>
}

// Column rows: namespace, table, field, type, mandatory, default, PK position.
// Foreign key rows: namespace, table, constraint, field, parent namespace/table/field.
const mysql = {
  databases: 'SELECT schema_name FROM information_schema.schemata ORDER BY schema_name',
  tables: `SELECT table_name FROM information_schema.tables
    WHERE table_schema=DATABASE() AND table_type='BASE TABLE' ORDER BY table_name`,
  columns: `SELECT '', table_name, column_name, column_type, is_nullable='NO', column_default
    FROM information_schema.columns WHERE table_schema=DATABASE()`,
  keys: `SELECT '', table_name, constraint_name, column_name,
      CASE WHEN referenced_table_schema=table_schema THEN '' ELSE referenced_table_schema END,
      referenced_table_name, referenced_column_name, ordinal_position FROM information_schema.key_column_usage
    WHERE table_schema=DATABASE() AND (constraint_name='PRIMARY' OR referenced_table_name IS NOT NULL)`,
  current: 'SELECT DATABASE()',
}

const postgres = {
  databases: `SELECT datname FROM pg_database WHERE datallowconn AND NOT datistemplate
    AND has_database_privilege(datname,'CONNECT') ORDER BY datname`,
  current: 'SELECT current_database()',
  columns: `SELECT n.nspname,t.relname,a.attname,format_type(a.atttypid,a.atttypmod),
      a.attnotnull,pg_get_expr(d.adbin,d.adrelid),array_position(k.conkey,a.attnum)
    FROM pg_class t JOIN pg_namespace n ON n.oid=t.relnamespace
    JOIN pg_attribute a ON a.attrelid=t.oid
    LEFT JOIN pg_attrdef d ON d.adrelid=t.oid AND d.adnum=a.attnum
    LEFT JOIN pg_constraint k ON k.conrelid=t.oid AND k.contype='p'
    WHERE t.relkind IN ('r','p') AND a.attnum>0 AND NOT a.attisdropped
      AND n.nspname !~ '^pg_' AND n.nspname<>'information_schema'
    ORDER BY n.nspname,t.relname,a.attnum`,
  keys: `SELECT n.nspname,t.relname,k.conname,a.attname,m.nspname,p.relname,b.attname
    FROM pg_constraint k JOIN pg_class t ON t.oid=k.conrelid JOIN pg_namespace n ON n.oid=t.relnamespace
    JOIN pg_class p ON p.oid=k.confrelid JOIN pg_namespace m ON m.oid=p.relnamespace
    CROSS JOIN LATERAL generate_subscripts(k.conkey,1) s(i)
    JOIN pg_attribute a ON a.attrelid=t.oid AND a.attnum=k.conkey[s.i]
    JOIN pg_attribute b ON b.attrelid=p.oid AND b.attnum=k.confkey[s.i]
    WHERE k.contype='f' AND n.nspname !~ '^pg_' AND n.nspname<>'information_schema'
    ORDER BY n.nspname,t.relname,k.conname,s.i`,
}

const sqlite = {
  databases: "SELECT 'main'",
  current: '',
  columns: `SELECT '',t.name,c.name,c.type,c."notnull",c.dflt_value,c.pk
    FROM main.sqlite_master t JOIN pragma_table_xinfo(t.name,'main') c
    WHERE t.type='table' AND t.name NOT GLOB 'sqlite_*' AND c.hidden<>1 ORDER BY t.name,c.cid`,
  keys: `SELECT '',t.name,'FK_'||f.id,f."from",'',f."table",f."to"
    FROM main.sqlite_master t JOIN pragma_foreign_key_list(t.name,'main') f
    WHERE t.type='table' AND t.name NOT GLOB 'sqlite_*' ORDER BY t.name,f.id,f.seq`,
}

export function catalog(connection: Connection) {
  for (const key of [connection.dbType, connection.databaseType, connection.dialect]) {
    switch (key?.toLowerCase()) {
      case 'mysql': case 'mariadb': case 'tidb': case 'oceanbase-mysql': return mysql
      case 'postgres': case 'postgresql': case 'kingbase': case 'highgo': case 'uxdb': return postgres
      case 'sqlite': return sqlite
      case 'sqlserver': case 'mssql': return sqlServer
      case 'oracle': case 'oceanbase-oracle': case 'dameng': return oracle
      case 'db2': return db2
      case 'duckdb': return duckdb
      case 'h2': return h2
      case 'clickhouse': return clickhouse
    }
  }
}

// Hex literals keep catalog names independent of MySQL's string escape mode.
function mysqlName(name: string) {
  const bytes = new TextEncoder().encode(name)
  return "_utf8mb4 X'" + Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('') + "'"
}

export function reader(host: DatabaseHost, connection: Connection, signal: AbortSignal,
  progress?: (stage: string) => void) {
  const queries = catalog(connection)
  if (!queries) throw new Error('不支持此数据库类型。')
  async function query(stage: string, sql: string, database?: string) {
    signal.throwIfAborted()
    progress?.(stage)
    try {
      const result = await host.queryData({ connectionId: connection.id, sql, database, maxRows: 5000, timeoutMs: 60000 })
      signal.throwIfAborted()
      if (result.truncated) throw new Error('宿主截断了结构查询结果，已停止导入。')
      return result.rows
    } catch (error) {
      signal.throwIfAborted()
      throw new Error(stage + '失败：' + (error instanceof Error ? error.message : String(error)))
    }
  }
  async function pages(stage: string, sql: string, database?: string) {
    const rows: unknown[][] = []
    while (true) {
      const suffix = queries === sqlServer || queries === oracle || queries === db2
        ? ` OFFSET ${rows.length} ROWS FETCH NEXT 2000 ROWS ONLY`
        : ` LIMIT 2000 OFFSET ${rows.length}`
      const page = await query(stage, sql + suffix, database)
      rows.push(...page)
      if (page.length < 2000) return rows
    }
  }
  async function mysqlMetadata(database: string) {
    const names = (await pages('读取表列表', mysql.tables, database)).map(([name]) => mysqlName(String(name)))
    const columns: unknown[][] = []
    const keys: unknown[][] = []
    const batchSize = 64
    for (let i = 0; i < names.length; i += batchSize) {
      const batch = names.slice(i, i + batchSize)
      const label = `（第 ${i + 1}–${i + batch.length} 张，共 ${names.length} 张表）`
      const filter = ' AND table_name IN (' + batch.join(',') + ') ORDER BY table_name,'
      const fields = await pages('读取字段' + label, mysql.columns + filter + 'ordinal_position', database)
      const constraints = await pages('读取主外键' + label, mysql.keys + filter + 'constraint_name,ordinal_position', database)
      const primary = new Map<string, unknown>()
      for (const row of constraints) {
        if (row[2] === 'PRIMARY' && row[5] == null) primary.set(JSON.stringify([row[1], row[3]]), row[7])
        else keys.push(row)
      }
      for (const field of fields) {
        columns.push([...field, primary.get(JSON.stringify([field[1], field[2]]))])
      }
    }
    return { columns, keys }
  }
  return {
    async databases() {
      const list = (queries.current || queries === oracle) ? pages : query
      return (await list('读取数据库列表', queries.databases)).map(([name]) => String(name))
    },
    async load(database: string, id: string): Promise<Model> {
      const start = performance.now()
      const scope = queries.current ? database : undefined
      const scopedSql = (sql: string) => queries === oracle
        ? sql.replace(':owner', () => "'" + database.replaceAll("'", "''") + "'") : sql
      if (queries.current && (await query('核对当前库', queries.current, scope))[0]?.[0] !== database)
        throw new Error('当前连接未切换到所选库，请在 DBX 中打开目标库后重试。')
      const tables = new Map<string, Table>()
      const references = new Map<string, Reference>()
      const diagnostics: Model['diagnostics'] = []
      const normalize = (name: string) => queries === sqlite ? name.replace(/[A-Z]/g, c => c.toLowerCase()) : name
      const tableId = (schema: string, name: string) => JSON.stringify([schema, normalize(name)])
      const { columns, keys } = queries === mysql ? await mysqlMetadata(database) : {
        columns: await pages('读取字段', scopedSql(queries.columns), scope),
        keys: queries.keys ? await pages('读取外键', scopedSql(queries.keys), scope) : [],
      }
      if (!columns.length) throw new Error('未找到可见的表结构，请检查所选库和读取权限。')
      for (const row of columns) {
        const [schema, name, field, type, required, value, pk] = row.map(v => String(v ?? ''))
        const tid = tableId(schema, name)
        let table = tables.get(tid)
        if (!table) {
          table = { id: tid, name, code: name, owner: schema || undefined, packageId: schema || 'root',
            packagePath: schema || database, qualifiedCode: JSON.stringify([[],schema,name]), columns: [], keys: [] }
          tables.set(tid, table)
        }
        const cid = JSON.stringify([tid,field])
        const comment = queries === clickhouse ? [
          Number(row[7]) ? '排序键' : '', Number(row[8]) ? '主索引字段' : '',
        ].filter(Boolean).join('、') : undefined
        table.columns.push({ id: cid, name: field, code: field, type, comment, mandatory: ['1','true','t'].includes(required),
          defaultValue: row[5] == null ? undefined : value })
        if (+pk > 0) {
          table.keys[0] ??= { code: 'PRIMARY', primary: true, columns: [] }
          table.keys[0].columns[+pk - 1] = cid
        }
      }
      for (const row of keys) {
        const [schema, name, code, field, parentSchema, parentName, target] = row.map(v => String(v ?? ''))
        const child = tables.get(tableId(schema,name))
        const parent = tables.get(tableId(parentSchema,parentName))
        const rid = JSON.stringify([schema,name,code])
        const ref: Reference = references.get(rid) ?? { id: rid, name: code, code, child: child?.id,
          parent: parent?.id, joins: [], incomplete: false }
        const from = child?.columns.find(c => normalize(c.code) === normalize(field))?.id
        const to = target ? parent?.columns.find(c => normalize(c.code) === normalize(target))?.id
          : parent?.keys[0]?.columns[ref.joins.length]
        if ((!from || !to) && !ref.incomplete) {
          ref.incomplete = true
          diagnostics.push({ object: name + '.' + code, message: `无法解析外键至 ${parentSchema || database}.${parentName}。` })
        }
        ref.joins.push({ child: from, parent: to })
        references.set(rid, ref)
      }
      return { tables, references, diagnostics, summary: { id, name: database, filename: connection.name + ' / ' + database,
        kind: 'DB', target: connection.dbType, bytes: 0, tables: tables.size, columns: columns.length,
        references: references.size, warnings: diagnostics.length, importMs: Math.round(performance.now() - start) } }
    },
  }
}
