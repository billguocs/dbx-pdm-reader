function attribute(name: string, value: string) {
  return `<a:${name}>${value}</a:${name}>`
}

function item(kind: string, id: string, name: string, code: string, body = '') {
  return `<o:${kind} Id="${id}">${attribute('Name', name)}${attribute('Code', code)}${attribute('ObjectID', id)}${body}</o:${kind}>`
}

function link(kind: string, id: string) {
  return `<o:${kind} Ref="${id}"/>`
}

interface Field { code: string; type: string; name: string; required?: boolean }

function table(code: string, name: string, fields: Field[], key: string[]) {
  const column = (field: Field) => item('Column', `${code}_${field.code}`, field.name, field.code,
    attribute('DataType', field.type) + (field.required || key.includes(field.code) ? attribute('Column.Mandatory', '1') : ''))
  const keys = item('Key', `pk_${code}`, '主键', `PK_${code}`,
    `<c:Key.Columns>${key.map((part) => link('Column', `${code}_${part}`)).join('')}</c:Key.Columns>`)
  return item('Table', code, name, code, `<c:Columns>${fields.map(column).join('')}</c:Columns>
    <c:Keys>${keys}</c:Keys><c:PrimaryKey>${link('Key', `pk_${code}`)}</c:PrimaryKey>`)
}

function relation(code: string, child: string, parent: string, columns: [child: string, parent: string][], cardinality: string) {
  const joins = columns.map(([from, to], index) => `<o:ReferenceJoin Id="${code}_${index}">
      <c:Object1>${link('Column', `${parent}_${to}`)}</c:Object1><c:Object2>${link('Column', `${child}_${from}`)}</c:Object2>
    </o:ReferenceJoin>`).join('')
  return item('Reference', code, code, code, `${attribute('Cardinality', cardinality)}
    <c:ParentTable>${link('Table', parent)}</c:ParentTable><c:ChildTable>${link('Table', child)}</c:ChildTable>
    <c:Joins>${joins}</c:Joins>`)
}

export function exampleXml(current: boolean) {
  const guid = '3E9F05EC-E88F-4EE4-9C12-D070C7790F9F'
  const id = (name: string, code = 'id'): Field => ({ code, name, type: 'BIGINT' })
  const text = (name: string, code: string, type = 'VARCHAR(80)'): Field => ({ code, name, type })
  const customer = table('customer', '客户', [id('组织编号', 'org_id'), id('客户编号'), text('客户名称', 'name'), id('上级客户', 'parent_id')], ['org_id', 'id'])
  const order = table('orders', '订单', [
    id('订单编号'), id('组织编号', 'org_id'), id('客户编号', 'customer_id'), text('订单状态', 'status', current ? 'VARCHAR(24)' : 'VARCHAR(12)'),
    text('下单时间', 'created_at', 'TIMESTAMP'), ...(current ? [id('配送单号', 'shipment_id')] : []),
  ], ['id'])
  const payment = table('payment', '付款', [id('付款编号'), id('订单编号', 'order_id'), text('付款金额', 'amount', 'DECIMAL(12,2)')], ['id'])
  const shipment = table('shipment', '配送', [id('配送编号'), text('运单号', 'tracking_no'), text('承运商', 'carrier')], ['id'])
  const relations = relation('FK_ORDERS_CUSTOMER', 'orders', 'customer', [['org_id', 'org_id'], ['customer_id', 'id']], '0..n')
    + relation('FK_CUSTOMER_PARENT', 'customer', 'customer', [['org_id', 'org_id'], ['parent_id', 'id']], '0..n')
    + relation('FK_PAYMENT_ORDERS', 'payment', 'orders', [['order_id', 'id']], '0..n')
    + (current ? relation('FK_ORDERS_SHIPMENT', 'orders', 'shipment', [['shipment_id', 'id']], '0..n') : '')
  return `<?xml version="1.0" encoding="UTF-8"?>
<?PowerDesigner ID="{${guid}}" signature="PDM_DATA_MODEL_XML" version="16.7" Target="PostgreSQL"?>
<Model xmlns:a="attribute" xmlns:c="collection" xmlns:o="object"><o:RootObject Id="root"><c:Children>
<o:Model Id="model">${attribute('ObjectID', guid)}${attribute('Name', '订单管理示例')}
<c:Packages>${item('Package', 'sales', '订单业务', 'SALES', `<c:Tables>${customer}${order}${payment}</c:Tables><c:References>${relations}</c:References>`)}
${current ? item('Package', 'logistics', '物流', 'LOGISTICS', `<c:Tables>${shipment}</c:Tables>`) : ''}</c:Packages>
</o:Model></c:Children></o:RootObject></Model>`
}
