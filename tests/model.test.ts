import assert from 'node:assert/strict'
import { test } from 'node:test'
import { exampleXml } from '../src/model/example.ts'
import { createExplorer } from '../src/model/explore.ts'
import { parseFile } from '../src/model/parse.ts'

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
