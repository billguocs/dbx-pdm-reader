import { t } from '../i18n.ts'
import type { Table, Column } from './types.ts'

function description(item: Table | Column) {
  return [item.name !== item.code && item.name, item.comment].filter(Boolean).join(' — ')
}

function quote(code: string) {
  return '"' + code.replaceAll('"', '""') + '"'
}

function comment(value: string) {
  return value ? ' -- ' + value.replace(/[\r\n]+/g, ' ') : ''
}

export function tableDDL(table: Table) {
  const name = (table.owner ? quote(table.owner) + '.' : '') + quote(table.code)
  const codes = new Map(table.columns.map(col => [col.id, quote(col.code)]))
  const rows = table.columns.map(col => ({
    sql: [quote(col.code), col.type, col.defaultValue && 'DEFAULT ' + col.defaultValue,
      col.mandatory && 'NOT NULL'].filter(Boolean).join(' '),
    note: description(col),
  }))
  for (const key of table.keys) {
    const fields = key.columns.map(id => codes.get(id))
    if (!fields.length || fields.some(field => !field)) continue
    const constraint = key.code ? 'CONSTRAINT ' + quote(key.code) + ' ' : ''
    rows.push({ sql: constraint + (key.primary ? 'PRIMARY KEY' : 'UNIQUE') + ' (' + fields.join(', ') + ')', note: '' })
  }
  return ['CREATE TABLE ' + name + ' (' + comment(description(table)),
    ...rows.map(({ sql, note }, i) => '  ' + sql + (i < rows.length - 1 ? ',' : '') + comment(note)),
    ');'].join('\n')
}

function escapeMarkdown(value: string) {
  return value.replace(/[\\|`*<>\[\]]/g, '\\$&').replace(/\r\n?|\n/g, '<br>')
}

export function tableMarkdown(table: Table) {
  const name = [table.owner, table.code].filter(Boolean).join('.')
  const header = ['编码', '字段名', '数据类型', '必填', '默认值', '备注'].map(t)
  const row = (values: string[]) => '| ' + values.map(escapeMarkdown).join(' | ') + ' |'
  const codes = new Map(table.columns.map(col => [col.id, col.code]))
  return [
    '## ' + escapeMarkdown(name + (table.name !== table.code ? ' — ' + table.name : '')),
    ...(table.comment ? ['', escapeMarkdown(table.comment)] : []),
    '', row(header), row(header.map(() => '---')),
    ...table.columns.map(col => row([col.code, col.name, col.type, col.mandatory ? '✓' : '',
      col.defaultValue ?? '', col.comment ?? ''])),
    ...(table.keys.length ? [''] : []),
    ...table.keys.map(key => '- ' + t(key.primary ? '主键' : '候选键') + ' ' +
      escapeMarkdown(key.code + ' (' + key.columns.map(id => codes.get(id) ?? id).join(', ') + ')')),
  ].join('\n')
}
