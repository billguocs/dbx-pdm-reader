import assert from 'node:assert/strict'
import { test } from 'node:test'
import { exampleXml } from '../src/model/example.ts'
import { createExplorer } from '../src/model/explore.ts'
import { parseFile } from '../src/model/parse.ts'
import { tableDDL, tableMarkdown } from '../src/model/formatTable.ts'

test('table exports preserve descriptions, defaults and composite key order', () => {
  const table = {
    id: 't', packageId: '', packagePath: '', qualifiedCode: '', owner: 'app', code: 'order_items', name: '订单项',
    columns: [
      { id: 'a', code: 'item"id', name: '商品', type: 'INT', mandatory: true, comment: 'A|B\nC' },
      { id: 'b', code: 'qty', name: '数量', type: 'INT', mandatory: false, defaultValue: '0' },
    ],
    keys: [{ code: 'pk', primary: true, columns: ['b', 'a'] }],
  }
  assert.equal(tableDDL(table), `CREATE TABLE "app"."order_items" ( -- 订单项
  "item""id" INT NOT NULL, -- 商品 — A|B C
  "qty" INT DEFAULT 0, -- 数量
  CONSTRAINT "pk" PRIMARY KEY ("qty", "item""id")
);`)
  const markdown = tableMarkdown(table)
  assert.ok(markdown.includes('| item"id | 商品 | INT | ✓ |  | A\\|B<br>C |'))
  assert.ok(markdown.includes('pk (qty, item"id)'))
})

const scope = { packageId: '', focus: null, depth: 1, changedOnly: false }
const viewOptions = { scope, query: '', listLimit: 100, graphLimit: 60 }

function parse(xml: string | Uint8Array, name = 'example.pdm', signal?: AbortSignal) {
  return parseFile(new File([xml], name), name, () => undefined, signal)
}

test('PDM and PDB use the same model reader, including UTF-16 and renamed XML prefixes', async () => {
  const xml = exampleXml(true).replaceAll('UTF-8', 'UTF-16').replaceAll('xmlns:o=', 'xmlns:obj=').replaceAll('o:', 'obj:')
  const current = await parse(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(xml, 'utf16le')]))
  const backup = await parse(exampleXml(false), 'example.PDB')
  assert.equal(current.summary.guid, backup.summary.guid)
  assert.equal(current.summary.tables, 4)
  assert.equal(current.summary.columns, 16)
  assert.equal(backup.summary.kind, 'PDB')
  assert.equal(backup.summary.tables, 3)
  assert.equal(current.summary.warnings, 0)
})

test('references preserve child-to-parent direction, composite field order and self-reference', async () => {
  const explorer = createExplorer(await parse(exampleXml(true)))
  const graph = explorer.view(viewOptions)
  const reference = explorer.detail('t:FK_ORDERS_CUSTOMER', 'reference')
  assert.equal(graph.edges.length, 4)
  assert.equal(graph.edges.find((edge) => edge.id === 't:FK_ORDERS_CUSTOMER')?.source, 't:orders')
  assert.equal(graph.edges.find((edge) => edge.id === 't:FK_ORDERS_CUSTOMER')?.target, 't:customer')
  assert.deepEqual(reference?.kind === 'reference' && reference.joins, [
    { child: 'org_id', parent: 'org_id' }, { child: 'customer_id', parent: 'id' },
  ])
  const reflexive = explorer.detail('t:FK_CUSTOMER_PARENT', 'reference')
  assert.deepEqual(reflexive?.kind === 'reference' && reflexive.joins[1], { child: 'parent_id', parent: 'id' })
  const focused = explorer.view({ ...viewOptions, scope: { ...scope, focus: 't:orders' } })
  assert.equal(focused.tables.length, 4)
  assert.equal(explorer.view({ ...viewOptions, graphLimit: 2 }).edges.length >= 1, true)
})

test('compares snapshots with stable identity across renames, and reverses adds and removals', async () => {
  const before = await parse(exampleXml(false), 'backup.pdb')
  const after = await parse(exampleXml(true).replace('<a:Name>订单</a:Name><a:Code>orders</a:Code>', '<a:Name>交易订单</a:Name><a:Code>sales_order</a:Code>'))
  const explorer = createExplorer(after, before)
  const result = explorer.view(viewOptions)
  assert.deepEqual(result.diff?.tables, { added: 1, removed: 0, modified: 1, unchanged: 2 })
  assert.deepEqual(result.diff?.references, { added: 1, removed: 0, modified: 0, unchanged: 3 })
  const detail = explorer.detail('t:orders', 'table')
  assert.equal(detail?.kind === 'table' && detail.match, 'oid')
  assert.equal(detail?.kind === 'table' && detail.before?.code, 'orders')
  assert.equal(detail?.kind === 'table' && detail.columns.find(({ column }) => column.code === 'status')?.change, 'modified')
  const reversed = createExplorer(before, after).view(viewOptions)
  assert.equal(reversed.diff?.tables.removed, 1)
  assert.equal(reversed.diff?.references.removed, 1)
})

test('removed columns keep their baseline foreign-key status in table details', async () => {
  const baseline = await parse(exampleXml(true), 'baseline.pdb')
  const current = await parse(exampleXml(false))
  const detail = createExplorer(current, baseline).detail('t:orders', 'table')
  assert.equal(detail?.kind === 'table', true)
  if (detail?.kind !== 'table') return
  const removed = detail.columns.find(({ column }) => column.code === 'shipment_id')
  assert.equal(removed?.change, 'removed')
  assert.equal(removed?.foreign, true)
})

test('dangling endpoints are diagnosed and incomplete joins are retained without inventing mappings', async () => {
  const xml = exampleXml(true)
    .replace('<o:Table Ref="shipment"/>', '<o:Table Ref="missing_table"/>')
    .replace('<o:Column Ref="orders_customer_id"/>', '<o:Column Ref="missing_column"/>')
  const model = await parse(xml)
  assert.equal(model.summary.warnings, 2)
  const explorer = createExplorer(model)
  assert.equal(explorer.view(viewOptions).edges.length, 3)
  const relation = explorer.detail('t:FK_ORDERS_CUSTOMER', 'reference')
  assert.equal(relation?.kind === 'reference' && relation.reference.incomplete, true)
  assert.deepEqual(relation?.kind === 'reference' && relation.joins[1], { child: '未解析', parent: 'id' })
})

test('preserves objects with duplicate file IDs and refuses to bind ambiguous endpoints', async () => {
  const model = await parse(exampleXml(true).replace('Id="shipment"', 'Id="orders"'))
  assert.equal(model.summary.tables, 4)
  assert.ok(model.diagnostics.some(({ message }) => message.includes('共用 XML ID')))
  const explorer = createExplorer(model)
  assert.deepEqual(explorer.view(viewOptions).edges.map((edge) => edge.code), ['FK_CUSTOMER_PARENT'])
})

test('identical snapshots with duplicated ObjectIDs are compared by unique qualified codes', async () => {
  const xml = exampleXml(true).replace('<a:ObjectID>customer_parent_id</a:ObjectID>', '<a:ObjectID>customer_id</a:ObjectID>')
  const before = await parse(xml, 'backup.pdb')
  const after = await parse(xml)
  assert.deepEqual(createExplorer(after, before).view(viewOptions).diff, {
    tables: { added: 0, removed: 0, modified: 0, unchanged: 4 },
    references: { added: 0, removed: 0, modified: 0, unchanged: 4 },
    assumedMatches: 2,
  })
})

test('rejects corrupt XML, DTDs and binary data, and supports cancellation', async () => {
  await assert.rejects(parse(exampleXml(true).slice(0, -5)), /XML 无法解析/)
  await assert.rejects(parse(exampleXml(true).replace('<Model ', '<!DOCTYPE Model><Model ')), /文档类型/)
  await assert.rejects(parse(new Uint8Array([0x50, 0x44, 0x4d, 0x00])), /二进制/)
  await assert.rejects(parse(exampleXml(true), 'example.cdm'), /扩展名/)
  const abort = new AbortController()
  abort.abort()
  await assert.rejects(parse(exampleXml(true), 'sample.pdb', abort.signal), { name: 'AbortError' })
})

import { DatabaseSync } from 'node:sqlite'
import { reader } from '../src/model/database.ts'

const connection = { id: '1', name: 'local', dbType: 'sqlite', dialect: 'sqlite', connected: true }

test('SQLite catalog renders composite, implicit and recursive foreign keys', async () => {
  const db = new DatabaseSync(':memory:')
  try {
    db.exec(`CREATE TABLE parent(a INT, b INT, PRIMARY KEY(b,a));
      CREATE TABLE child(x INT NOT NULL, y INT DEFAULT 42, id INTEGER PRIMARY KEY,
        parent_id INTEGER REFERENCES child(id), FOREIGN KEY(x,y) REFERENCES Parent);
      CREATE VIEW ignored AS SELECT * FROM child;`)
    const source = reader({
      async listConnections() { return [connection] },
      async queryData({ sql }) {
        const stmt = db.prepare(sql)
        stmt.setReturnArrays(true)
        return { rows: stmt.all(), truncated: false }
      },
    }, connection, new AbortController().signal)
    assert.deepEqual(await source.databases(), ['main'])
    const model = await source.load('main', 'test')
    const graph = createExplorer(model).view(viewOptions)
    assert.equal(graph.tables.length, 2)
    assert.equal(graph.edges.length, 2)
    assert.equal(model.diagnostics.length, 0)
    const [parent, child] = [...model.tables.values()].sort((a,b) => b.code.localeCompare(a.code))
    assert.equal(child.columns[0].mandatory, true)
    assert.equal(child.columns[1].defaultValue, '42')
    const composite = [...model.references.values()].find(r => r.joins.length === 2)!
    assert.deepEqual(composite.joins.map(j => j.parent), [parent.columns[1].id, parent.columns[0].id])
  } finally { db.close() }
})

test('database import rejects wrong scopes and truncated metadata', async () => {
  const host = {
    async listConnections() { return [] },
    async queryData() { return { rows: [['other']], truncated: false } },
  }
  const signal = new AbortController().signal
  await assert.rejects(reader(host, { ...connection, dbType: 'mysql' }, signal).load('db', '1'), /未切换/)
  host.queryData = async () => ({ rows: [], truncated: true })
  await assert.rejects(reader(host, connection, signal).load('main', '1'), /截断/)
})

test('MySQL reads bounded batches without catalog joins and resolves cross-batch keys', async () => {
  const names = ['parent', ...Array.from({ length: 63 }, (_, i) => 't' + i), "z'child"]
  const mysql = { ...connection, dbType: 'mysql' }
  let batches = 0
  const host = {
    async listConnections() { return [mysql] },
    async queryData({ sql, timeoutMs }: {sql: string; timeoutMs: number}) {
      assert.equal(timeoutMs, 60000)
      assert.doesNotMatch(sql, /\bJOIN\b|z'child/i)
      if (sql === 'SELECT DATABASE()') return { rows: [['test']], truncated: false }
      if (sql.includes('information_schema.tables')) return { rows: names.map(n => [n]), truncated: false }
      const batch = Array.from(sql.matchAll(/X'([a-f0-9]+)'/g), m => Buffer.from(m[1], 'hex').toString())
      assert.ok(batch.length > 0 && batch.length <= 64)
      if (sql.includes('information_schema.columns')) {
        batches++
        return { rows: batch.map(name => ['', name, 'id', 'int', 1, null]), truncated: false }
      }
      const rows = batch.includes('parent') ? [['', 'parent', 'PRIMARY', 'id', '', null, null, 1]]
        : [['', names.at(-1), 'fk', 'id', '', 'parent', 'id', 1]]
      return { rows, truncated: false }
    },
  }
  const model = await reader(host, mysql, new AbortController().signal).load('test', '1')
  assert.equal(batches, 2)
  assert.equal(model.tables.size, 65)
  const parent = [...model.tables.values()][0]
  assert.equal(parent.keys[0].columns[0], parent.columns[0].id)
  assert.equal([...model.references.values()][0].parent, parent.id)
  assert.equal(model.diagnostics.length, 0)
})

test('MySQL timeout reports stage and table range', async () => {
  const mysql = { ...connection, dbType: 'mysql' }
  const source = reader({
    async listConnections() { return [mysql] },
    async queryData({sql}) {
      if (sql.includes('information_schema.columns')) throw new Error('Query timed out after 30 seconds')
      return { rows: [['test']], truncated: false }
    },
  }, mysql, new AbortController().signal)
  await assert.rejects(source.load('test', '1'), /读取字段.*第 1–1 张.*timed out/)
})

test('ER graph expands beyond 200 tables and keeps all links beyond 600', async () => {
  const names = Array.from({ length: 245 }, (_, i) => 'table_' + i)
  const model = await reader({
    async listConnections() { return [connection] },
    async queryData({ sql }) {
      const rows = sql.includes('pragma_table_xinfo')
        ? names.map(name => ['', name, 'id', 'INT', 1, null, 1])
        : names.flatMap((name, i) => [1, 2, 3].map(offset =>
          ['', name, 'fk_' + offset, 'id', '', names[(i + offset) % names.length], 'id']))
      return { rows, truncated: false }
    },
  }, connection, new AbortController().signal).load('main', 'large')
  const explorer = createExplorer(model)
  for (const graphLimit of [60, 100, 140, 180, 200, 220, 260]) {
    const view = explorer.view({ ...viewOptions, graphLimit })
    assert.equal(view.graphTotal, 245)
    assert.equal(view.tables.length, Math.min(graphLimit, 245))
    if (graphLimit >= 245) {
      assert.equal(view.edges.length, 735)
      assert.deepEqual(new Set(view.tables.map(t => t.code)), new Set(names))
    }
  }
})

test('schema catalogs preserve names, composite keys and pagination syntax', async () => {
  for (const dbType of ['oracle', 'sqlserver', 'db2', 'h2', 'duckdb', 'postgres']) {
    const db = { ...connection, dbType, dialect: dbType }
    const name = dbType === 'oracle' ? "O'NEIL" : 'demo'
    const first = dbType === 'oracle' ? name : 'one'
    const other = dbType === 'oracle' ? first : 'two'
    const child = dbType === 'oracle' ? 'child' : 'item'
    const sqls: string[] = []
    const source = reader({
      async listConnections() { return [db] },
      async queryData({sql, database}) {
        sqls.push(sql)
        if (sqls.length === 1 || sql.startsWith('SELECT DB_NAME()') || sql.startsWith('SELECT current_database()'))
          return {rows: [[name]], truncated: false}
        if (['oracle', 'sqlserver', 'db2'].includes(dbType)) assert.match(sql, /OFFSET 0 ROWS FETCH NEXT 2000 ROWS ONLY$/)
        else assert.match(sql, /LIMIT 2000 OFFSET 0$/)
        if (dbType === 'oracle') {
          assert.equal(database, undefined)
          assert.match(sql, /owner='O''NEIL'/)
        }
        const columns = [[first,'item','a','int',1,null,2],[first,'item','b','int',1,null,1],
          [other,child,'x','int',0,null,null],[other,child,'y','int',0,null,null]]
        const keys = [[other,child,'fk','x',first,'item','b'],[other,child,'fk','y',first,'item','a']]
        return {rows: sqls.length === (database ? 3 : 2) ? columns : keys, truncated: false}
      },
    }, db, new AbortController().signal)
    const model = await source.load((await source.databases())[0], '1')
    assert.equal(model.tables.size, 2, dbType)
    assert.equal(model.diagnostics.length, 0, dbType)
    const fk = [...model.references.values()][0]
    assert.notEqual(fk.child, fk.parent)
    assert.deepEqual(fk.joins.map(j => j.parent), model.tables.get(fk.parent!)!.keys[0].columns)
  }
})

test('ClickHouse sorting keys are displayed without inventing constraints', async () => {
  const source = reader({
    async listConnections() { return [] },
    async queryData({sql}) {
      if (sql === 'SELECT currentDatabase()') return { rows: [['demo']], truncated: false }
      assert.match(sql, /system.columns/)
      return { rows: [['','events','ts','DateTime',1,'',0,1,1]], truncated: false }
    },
  }, { ...connection, dbType: 'clickhouse' }, new AbortController().signal)
  const model = await source.load('demo', '1')
  const table = [...model.tables.values()][0]
  assert.match(table.columns[0].comment!, /排序键/)
  assert.equal(table.keys.length, 0)
  assert.equal(model.references.size, 0)
})

test('inferred links are optional, explainable and distinct from declared constraints', async () => {
  const db = new DatabaseSync(':memory:')
  try {
    db.exec(`
      CREATE TABLE sys_users(id INTEGER PRIMARY KEY);
      CREATE TABLE orders(id INTEGER PRIMARY KEY, userId INT, sys_user_id INT REFERENCES sys_users(id));
      CREATE TABLE messages(id INTEGER PRIMARY KEY, user_id TEXT);
      CREATE TABLE items(tenant_id INT, id INT, PRIMARY KEY(tenant_id,id));
      CREATE TABLE lines(tenant_id INT, item_id INTEGER);
      CREATE TABLE partial(item_id INT);
      CREATE TABLE tb_customers(id INT PRIMARY KEY);
      CREATE TABLE customers(id INT PRIMARY KEY);
      CREATE TABLE ambiguous(customer_id INT);
    `)
    const model = await reader({
      async listConnections() { return [connection] },
      async queryData({sql}) {
        const stmt = db.prepare(sql)
        stmt.setReturnArrays(true)
        return {rows: stmt.all(), truncated: false}
      },
    }, connection, new AbortController().signal).load('main', 'inference')
    const explorer = createExplorer(model, undefined, true)
    const view = explorer.view(viewOptions)
    const inferred = view.edges.filter(edge => edge.inferred)
    assert.equal(view.edges.length, 3)
    assert.equal(inferred.length, 2)
    const orders = view.tables.find(t => t.code === 'orders')!
    assert.equal(orders.foreign.length, 1)
    const link = inferred.find(e => e.source === orders.id)!
    const detail = explorer.detail(link.id, 'reference')
    assert.ok(detail?.kind === 'reference')
    assert.match(detail.reference.inference!, /userId.*sys_users/)
    assert.deepEqual(detail.joins, [{child:'userId',parent:'id'}])
    const composite = explorer.detail(inferred.find(e => e !== link)!.id, 'reference')
    assert.ok(composite?.kind === 'reference')
    assert.deepEqual(composite.joins, [{child:'tenant_id',parent:'tenant_id'}, {child:'item_id',parent:'id'}])
    assert.equal(model.references.size, 1)
    assert.equal(createExplorer(model).view(viewOptions).edges.length, 1)
    assert.equal(createExplorer(model, model, true).view(viewOptions).edges.length, 1)
  } finally { db.close() }
})

import { useLocale, t, linkLabel } from '../src/i18n.ts'

test('DBX language changes apply live and preserve model identifiers', () => {
  try {
    useLocale('en_US')
    assert.equal(t('设置'), 'Settings')
    assert.equal(t('读取字段（第 1–64 张，共 245 张表）'), 'Reading columns (1–64 / 245)')
    assert.equal(linkLabel('推断 · 订单号 → 订单', true), 'Inferred · 订单号 → 订单')
    assert.equal(linkLabel('推断 · 订单号 → 订单', false), '推断 · 订单号 → 订单')
    useLocale('zh-TW')
    assert.equal(t('设置'), '設定')
    useLocale('pt-BR')
    assert.equal(t('设置'), 'Configurações')
    useLocale('ja')
    assert.equal(t('全部展开'), 'すべて展開')
    useLocale('zh-CN')
    assert.equal(t('设置'), '设置')
  } finally { useLocale('zh-CN') }
})

import { packModels, unpackModels } from '../src/model/snapshot.ts'

test('reload restores open models, searchable schema and snapshot comparison without reimport', async () => {
  const models = await Promise.all([parse(exampleXml(false), 'baseline.pdb'), parse(exampleXml(true), 'latest.pdm')])
  const chunks = await packModels(models)
  assert.ok(chunks.every(c => JSON.stringify(c).length <= 256 * 1024))
  const [before, after] = await unpackModels(chunks)
  assert.deepEqual(after.summary, models[1].summary)
  assert.deepEqual([...after.tables.keys()], [...models[1].tables.keys()])
  assert.deepEqual([...after.references.keys()], [...models[1].references.keys()])
  const explorer = createExplorer(after, before)
  const view = explorer.view(viewOptions)
  assert.deepEqual(view.diff, createExplorer(models[1], models[0]).view(viewOptions).diff)
  assert.ok(explorer.detail(view.tables[0].id, 'table'))
  assert.ok(explorer.detail(view.edges[0].id, 'reference'))
  await assert.rejects(unpackModels([chunks[0].slice(0, -16)]))
})
