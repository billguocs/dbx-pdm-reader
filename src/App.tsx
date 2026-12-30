import { t, locale } from './i18n.ts'
import { useDeferredValue, useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from 'react'
import { ArrowDownUp, ArrowLeft, ArrowRight, ChevronDown, ChevronRight, CircleAlert, Database,
  FileText, FolderOpen, GitCompareArrows, GitFork, Layers3, Network, Search, ShieldCheck, Table2, Upload, Settings, X } from 'lucide-react'
import { saveSession, saveView, type Session, type ViewState } from './session.ts'
import { version } from '../manifest.json'
import { request } from './model/client.ts'
import { host, readHandle, type FileHandle } from './dbx.ts'
import { fileKind, maxFileSize } from './model/parse.ts'
import { exampleXml } from './model/example.ts'
import type { Commands, Detail, Scope, Summary, View, ViewSource } from './model/types.ts'
import { ChangeText, Details } from './ui/Details.tsx'
import { Graph } from './ui/Graph.tsx'
import { warmLayout } from './ui/layout-client.ts'
import { usePaneWidths } from './ui/usePaneWidths.ts'

import { oracle, clickhouse } from './model/catalogs.ts'
import { reader, catalog, type Connection } from './model/database.ts'

const initialScope: Scope = { packageId: '', focus: null, depth: 1, changedOnly: false }
const initialGraphLimit = 60
const listPage = 100
type Selection = { id: string; kind: Detail['kind'] }
type Comparison = { baseline: string; target: string }
type Notice = { name: string; message: string }
type ImportStatus = { name: string; index: number; count: number; fraction: number }

function message(error: unknown) {
  return error instanceof Error ? error.message : '操作失败。'
}

function DatabaseModal({ onClose, onOpen }: { onClose: () => void; onOpen: (model: Summary) => void }) {
  const [connections, setConnections] = useState<Connection[]>([])
  const [connection, setConnection] = useState<Connection>()
  const [names, setNames] = useState<string[]>([])
  const [database, setDatabase] = useState('')
  const [status, setStatus] = useState('正在读取连接…')
  const [busy, setBusy] = useState(false)
  const controller = useRef(new AbortController())
  useEffect(() => {
    const current = controller.current = new AbortController()
    async function list() {
      if (!host?.listConnections || !host.queryData || host.capabilities?.dataApi === false)
        throw new Error('请使用支持 queryData 的 DBX 桌面版，并启用连接和数据读取权限。')
      const available = (await host.listConnections()).filter(c => c.connected && catalog(c))
      if (current.signal.aborted) return
      setConnections(available)
      setStatus(available.length ? '选择连接后，DBX 可能会请求只读授权。' : '未找到支持的已连接数据库。请先在 DBX 中打开连接，再重新导入。')
    }
    void list().catch(e => setStatus(message(e)))
    return () => current.abort()
  }, [])

  async function choose(id: string) {
    controller.current.abort()
    const { signal } = controller.current = new AbortController()
    const next = connections.find(c => c.id === id)
    setConnection(next)
    setDatabase('')
    setNames([])
    if (!next) return
    setStatus('正在读取数据库列表…')
    try {
      const list = await reader(host!, next, signal).databases()
      if (signal.aborted) return
      setNames(list)
      setDatabase(next.schema && catalog(next) === oracle && list.includes(next.schema) ? next.schema : list[0] ?? '')
      setStatus(!list.length ? '没有可访问的数据库。' : catalog(next) === clickhouse
        ? '读取表结构和排序键，不推断外键关系。' : '仅读取系统目录。实线表示外键，虚线表示推断关系。')
    } catch (e) { if (!signal.aborted) setStatus(message(e)) }
  }

  async function generate() {
    if (!connection || !database) return
    const { signal } = controller.current
    setBusy(true)
    setStatus('正在读取字段和主外键…')
    try {
      const model = await reader(host!, connection, signal, setStatus).load(database, crypto.getRandomValues(new Uint32Array(4)).join('-'))
      signal.throwIfAborted()
      const summary = await request('database', model)
      if (signal.aborted) await request('drop', { id: summary.id })
      else onOpen(summary)
    } catch (e) {
      if (!signal.aborted) { setBusy(false); setStatus(message(e)) }
    }
  }

  return <Modal title={t('从数据库生成 ER 图')} onClose={onClose}>
    <label className="modal-field">{t('已连接的数据库连接')}
      <select disabled={busy} value={connection?.id ?? ''} onChange={e => void choose(e.target.value)}>
        <option disabled value="">{t('请选择连接')}</option>
        {connections.map(c => <option key={c.id} value={c.id}>{c.name} · {c.dbType}</option>)}
      </select>
    </label>
    <label className="modal-field">{connection && catalog(connection) === oracle ? t('模式（Schema）') : t('数据库')}
      <select disabled={busy || !names.length} value={database} onChange={e => setDatabase(e.target.value)}>
        {names.map(name => <option key={name}>{name}</option>)}
      </select>
    </label>
    <p role="status">{t(status)}</p>
    <div className="modal-footer">
      <button className="secondary" onClick={onClose}>{t('取消')}</button>
      <button className="primary" disabled={busy || !database} onClick={generate}>{t('生成 ER 图')}</button>
    </div>
  </Modal>
}

function comparisonDefault(models: Summary[], active: string): Comparison {
  const target = models.find((model) => model.id === active) ?? models.at(-1)!
  const others = models.filter((model) => model.id !== target.id).toReversed()
  const baseline = others.find((model) => model.guid && model.guid === target.guid && model.kind !== target.kind)
    ?? others.find((model) => model.guid && model.guid === target.guid) ?? others[0]
  return target.kind === 'PDB' && baseline.kind === 'PDM'
    ? { baseline: target.id, target: baseline.id } : { baseline: baseline.id, target: target.id }
}

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => { dialog.current?.showModal(); heading.current?.focus() }, [])
  return <dialog ref={dialog} className="modal" onCancel={onClose}
    onClick={(event) => { if (event.target === event.currentTarget) onClose() }} aria-label={title}>
    <div className="modal-inner">
      <div className="modal-header"><h2 ref={heading} tabIndex={-1}>{title}</h2>
        <button className="icon-button" aria-label={t('关闭对话框')} onClick={onClose}><X size={19} /></button>
      </div>
      {children}
    </div>
  </dialog>
}

function CompareModal({ models, initial, onClose, onSubmit }: {
  models: Summary[]; initial: Comparison; onClose: () => void; onSubmit: (value: Comparison) => void
}) {
  const [draft, setDraft] = useState(initial)
  const baseline = models.find((model) => model.id === draft.baseline)
  const target = models.find((model) => model.id === draft.target)
  const same = Boolean(baseline?.guid && baseline.guid === target?.guid)
  const identical = draft.baseline === draft.target
  return <Modal title={t('对比模型快照')} onClose={onClose}>
    <form onSubmit={(event) => { event.preventDefault(); if (!identical) onSubmit(draft) }}>
      <label className="modal-field">{t('基线')}<select value={draft.baseline} onChange={(event) => setDraft({ ...draft, baseline: event.target.value })}>
        {models.map((model) => <option key={model.id} value={model.id}>{model.filename}</option>)}
      </select></label>
      <label className="modal-field">{t('目标')}<select value={draft.target} onChange={(event) => setDraft({ ...draft, target: event.target.value })}>
        {models.map((model) => <option key={model.id} value={model.id}>{model.filename}</option>)}
      </select></label>
      <div className={same && !identical ? 'identity-note' : 'inline-warning'}>
        {same && !identical ? <ShieldCheck size={17} /> : <CircleAlert size={17} />}
        {identical ? t('请选择两份不同的文件。') : same ? t('模型 GUID 一致。') : t('模型 GUID 不同或缺失。继续将手动比较这两份快照。')}
      </div>
      <div className="modal-footer">
        <button className="secondary" type="button" onClick={() => setDraft({ baseline: draft.target, target: draft.baseline })}><ArrowDownUp size={15} />{t('交换')}</button>
        <button className="primary" type="submit" disabled={identical}><GitCompareArrows size={16} />{t('查看对比')}</button>
      </div>
    </form>
  </Modal>
}

function Workspace({ restored, source: originalSource, summary, baseline, onCompare, onBack, onSwap }: {
  restored?: ViewState; source: ViewSource; summary: Summary; baseline?: Summary; onCompare: () => void; onBack: () => void; onSwap: () => void
}) {
  const [infer, setInfer] = useState(restored?.infer ?? (summary.kind === 'DB'))
  const source = useMemo<ViewSource>(() => 'model' in originalSource
    ? { ...originalSource, infer } : originalSource, [originalSource, infer])
  const [scope, setScope] = useState(restored?.scope ?? initialScope)
  const [query, setQuery] = useState(restored?.query ?? '')
  const deferredQuery = useDeferredValue(query)
  const [listLimit, setListLimit] = useState(restored?.listLimit ?? listPage)
  const [graphLimit, setGraphLimit] = useState(restored?.graphLimit ?? initialGraphLimit)
  const [view, setView] = useState<View | null>(null)
  const [selected, setSelected] = useState<Selection | null>(restored?.selected ?? null)
  const [detail, setDetail] = useState<Detail | null>(null)
  const [detailsLoading, setDetailsLoading] = useState(false)
  const [notice, setNotice] = useState('')
  const [ready, setReady] = useState(false)
  const [diagnostics, setDiagnostics] = useState<Commands['diagnostics']['output'] | null>(null)
  const [isInspecting, setIsInspecting] = useState(false)
  const panes = usePaneWidths()
  useEffect(() => {
    saveView(originalSource, { scope, query, listLimit, graphLimit, selected, infer })
  }, [originalSource, scope, query, listLimit, graphLimit, selected, infer])

  const rootWarnings = summary.warnings + (baseline?.warnings ?? 0)

  useEffect(() => {
    let valid = true
    void request('view', { source, scope, query: deferredQuery, listLimit, graphLimit })
      .then((result) => { if (valid) setView(result) })
      .catch((error) => { if (valid) setNotice(message(error)) })
    return () => { valid = false }
  }, [source, scope, deferredQuery, listLimit, graphLimit])

  useEffect(() => {
    let valid = true
    if (!selected) return
    void request('detail', { source, ...selected }).then((result) => {
      if (valid) { setDetail(result); setDetailsLoading(false) }
    }).catch((error) => {
      if (valid) { setNotice(message(error)); setDetailsLoading(false) }
    })
    return () => { valid = false }
  }, [source, selected])

  function choose(selection: Selection | null) {
    if (selection && selection.id === selected?.id && selection.kind === selected.kind && (detail || detailsLoading)) return
    setSelected(selection)
    setDetail(null)
    setDetailsLoading(Boolean(selection))
  }

  function focus(id: string) {
    setScope((scope) => ({ ...scope, focus: id, depth: 1 }))
    setGraphLimit(initialGraphLimit)
    choose({ kind: 'table', id })
  }

  function setPackage(packageId: string) {
    setScope((scope) => ({ ...scope, packageId, focus: null, depth: 1 }))
    setListLimit(listPage)
    setGraphLimit(initialGraphLimit)
    choose(null)
  }

  function showDiagnostics() {
    setIsInspecting(true)
    void request('diagnostics', { source }).then(setDiagnostics).catch((error) => setNotice(message(error)))
      .finally(() => setIsInspecting(false))
  }

  const diff = view?.diff
  const same = Boolean(summary.guid && summary.guid === baseline?.guid)
  const scopeName = scope.focus
    ? view?.tables.find((table) => table.id === scope.focus)?.name ?? '上下游'
    : view?.packages.find((pkg) => pkg.id === scope.packageId)?.name ?? '全部数据表'
  const graphOverflow = view && view.tables.length < view.graphTotal

  return <>
    {baseline && <section className="compare-bar" aria-label={t('快照对比')}>
      <button className="icon-button" aria-label={t('返回模型')} title={t('返回模型')} onClick={onBack}><ArrowLeft size={17} /></button>
      <div className="compare-file"><small>{t('基线')}</small><strong title={baseline.filename}>{baseline.filename}</strong></div>
      <ArrowRight size={16} />
      <div className="compare-file"><small>{t('目标')}</small><strong title={summary.filename}>{summary.filename}</strong></div>
      <span className={`compare-identity ${same ? '' : 'different'}`}>{same ? t('同一模型 GUID') : t('模型身份未确认')}</span>
      <div className="compare-actions">
        <button className="secondary compact-button" onClick={onSwap}><ArrowDownUp size={14} />{t('交换')}</button>
        <button className="secondary compact-button" onClick={onCompare}>{t('选择快照')}</button>
      </div>
    </section>}
    <main ref={panes.workspace} style={panes.style} className={`workspace ${panes.dragging ? 'workspace-resizing' : ''}`}>
      <aside id="model-explorer" className="explorer" aria-label={t('模型浏览器')}>
        <div className="pane-title"><h2>{t('模型浏览器')}</h2><Layers3 size={16} aria-hidden /></div>
        <div className="model-summary">
          <span className={`file-badge ${summary.kind.toLowerCase()}`}>{summary.kind}</span>
          <div><strong title={summary.name}>{summary.name}</strong><small title={summary.target}>{summary.target ?? 'PowerDesigner'}</small></div>
        </div>
        <div className="explorer-filters">
          <label className="search-field"><Search size={16} /><input type="search" aria-label={t('搜索数据表')}
            placeholder={t('搜索表名或编码')} value={query} onChange={(event) => { setQuery(event.target.value); setListLimit(listPage) }} /></label>
          <label className="select-field"><FolderOpen size={15} /><select aria-label={t('按包筛选')} value={scope.packageId} onChange={(event) => setPackage(event.target.value)}>
            <option value="">{t('全部模型包')}</option>
            {view?.packages.map((pkg) => <option key={pkg.id} value={pkg.id}>{pkg.name} ({pkg.count})</option>)}
          </select><ChevronDown size={14} /></label>
          {baseline && <label className="check-field">
            <input type="checkbox" checked={scope.changedOnly} onChange={(event) => {
              setScope({ ...scope, focus: null, changedOnly: event.target.checked })
              setGraphLimit(initialGraphLimit)
              choose(null)
            }} />{t('只显示涉及变更的表')}
          </label>}
        </div>
        <div className="table-list-title">{t('数据表')} <span>{view?.totalItems ?? '…'}</span></div>
        <div className="table-list" aria-label={t('数据表列表')}>
          {view?.items.map((item) => <button key={item.id} title={`${item.name} · ${item.code}`}
            className={`table-row ${selected?.id === item.id ? 'active' : ''}`} onClick={() => focus(item.id)}>
            <Table2 size={15} /><span><strong>{item.name}</strong>{item.code !== item.name && <small>{item.code}</small>}</span>
            <ChangeText change={item.change} /><ChevronRight size={13} className="table-row-chevron" />
          </button>)}
          {view && !view.items.length && <p className="muted compact">{t('没有匹配的数据表。')}</p>}
          {view && view.totalItems > view.items.length && <button className="text-button list-more" onClick={() => setListLimit(listLimit + listPage)}>{t('显示更多表')}</button>}
        </div>
      </aside>
      <div {...panes.dividerProps('left')} />
      <section className="diagram-pane" aria-label={t('ER 图')}>
        <div className="diagram-header">
          <div className="diagram-title"><Network size={18} /><div><h1>{t('ER 图')}</h1><span title={scopeName}>{scopeName}</span></div></div>
          <div className="diagram-actions">
            {scope.focus && <>
              <label className="depth-field"><span>{t('邻域')}</span><select aria-label={t('邻域深度')} value={scope.depth}
                onChange={(event) => setScope({ ...scope, depth: Number(event.target.value) })}>
                <option value="1">{t('1 跳')}</option><option value="2">{t('2 跳')}</option><option value="3">{t('3 跳')}</option>
              </select></label>
              <button className="secondary compact-button" onClick={() => { setScope({ ...scope, focus: null }); choose(null) }}>
                <ArrowLeft size={14} />{t('返回概览')}
              </button>
            </>}
            {!baseline && <label className="depth-field" title={t('实线为已声明的外键，紫色虚线为按命名和主键类型推断的关系')}>
              <input type="checkbox" checked={infer} onChange={event => {
                choose(null)
                setInfer(event.target.checked)
              }} />
              <span className="inference-line" aria-hidden />{t('推断关系')}
            </label>}
            {graphOverflow && <>
              <button className="secondary compact-button" onClick={() => setGraphLimit(limit => limit + 40)}>{t('展开更多')}</button>
              <button className="secondary compact-button" title={`${t('显示当前范围内全部')} ${view.graphTotal} ${t('张表')}`}
                onClick={() => setGraphLimit(view.graphTotal)}>{t('全部展开')}</button>
            </>}
          </div>
        </div>
        {diff && <div className="diff-summary">
          <span className="diff-count added">{t('新增')} {diff.tables.added} {t('表 /')} {diff.references.added} {t('引用')}</span>
          <span className="diff-count removed">{t('删除')} {diff.tables.removed} {t('表 /')} {diff.references.removed} {t('引用')}</span>
          <span className="diff-count modified">{t('修改')} {diff.tables.modified} {t('表 /')} {diff.references.modified} {t('引用')}</span>
          {diff.assumedMatches > 0 && <small>{diff.assumedMatches} {t('项按编码匹配')}</small>}
        </div>}
        {notice && <div className="error-banner" role="alert"><CircleAlert size={17} />{t(notice)}</div>}
        <div className="canvas" data-layout-ready={ready}>
          {view ? <Graph tables={view.tables} edges={view.edges} selected={selected} resizing={panes.dragging}
            onSelect={choose} onFocus={focus} onReady={() => setReady(true)} />
            : <div className="graph-message" role="status">{t('正在准备模型…')}</div>}
          {view && view.tables.length > 0 && view.edges.length === 0 && <div className="canvas-note">
            <GitFork size={14} />{infer && !baseline ? t('当前范围没有可绘制的外键或推断关系') : t('当前范围没有可绘制的引用')}
          </div>}
        </div>
        <div className="diagram-footer">
          <span title={graphOverflow ? t('点击“展开更多”或“全部展开”可显示当前范围内的其余表。') : undefined}>
            <span className="status-dot" />{view ? `${view.tables.length}${view.graphTotal > view.tables.length ? ` / ${view.graphTotal}` : ''} ${t('张表 ·')} ${view.edges.length} ${t('条连线')}${infer && !baseline ? `${t('（推断')} ${view.edges.filter(edge => edge.inferred).length}）` : ''}` : t('准备模型中')}
          </span>
          <span className="canvas-hint">{t('滚动缩放 · 拖动画布 · 双击表探索上下游')}</span>
        </div>
      </section>
      <div {...panes.dividerProps('right')} />
      <Details detail={detail} loading={detailsLoading} compare={Boolean(baseline)} onClose={() => choose(null)}
        onFocus={focus} onReference={(id) => choose({ kind: 'reference', id })} />
    </main>
    <footer className="statusbar">
      <span><ShieldCheck size={14} />{t('本地处理')}</span>
      <span className="status-filename" title={summary.filename}>{summary.filename}</span>
      <div className="status-end">
        {rootWarnings > 0 && <button onClick={showDiagnostics} disabled={isInspecting} className="text-button warning"><CircleAlert size={14} />{rootWarnings} {t('条诊断')}</button>}
        <span>{t('解析')} {summary.importMs.toLocaleString(locale)} ms</span>
        <span>{summary.columns.toLocaleString(locale)} {t('字段')}</span>
        {summary.version && <span>PowerDesigner {summary.version}</span>}
      </div>
    </footer>
    {diagnostics && <Modal title={t('解析诊断')} onClose={() => setDiagnostics(null)}>
      {diagnostics.map(({ filename, entries }) => <section className="diagnostic-group" key={filename}>
        <h3>{filename}</h3>
        {entries.length ? <ul>{entries.map((entry, index) => <li key={index}><strong>{entry.object}</strong><p>{t(entry.message)}</p></li>)}</ul>
          : <p className="muted">{t('无诊断。')}</p>}
      </section>)}
      {rootWarnings > diagnostics.reduce((total, result) => total + result.entries.length, 0)
        && <p className="muted">{t('每个文件最多展示前 500 条诊断。')}</p>}
    </Modal>}
  </>
}

export default function App({ initial, restoreFailed }: { initial?: Session; restoreFailed: boolean }) {
  const input = useRef<HTMLInputElement>(null)
  const job = useRef<AbortController | null>(null)
  const dragDepth = useRef(0)
  const [models, setModels] = useState<Summary[]>(initial?.models ?? [])
  const [active, setActive] = useState(initial?.active ?? '')
  const [compare, setCompare] = useState<Comparison | null>(initial?.compare ?? null)
  const [compareDraft, setCompareDraft] = useState<Comparison | null>(null)
  const [importStatus, setImportStatus] = useState<ImportStatus | null>(null)
  const [errors, setErrors] = useState<Notice[]>(restoreFailed ? [{ name: 'DBX', message: '无法恢复上次打开的模型。' }] : [])
  const [settings, setSettings] = useState(false)
  const [showDatabase, setShowDatabase] = useState(false)
  const [dragging, setDragging] = useState(false)
  const summary = models.find((model) => model.id === (compare?.target ?? active))
  const baseline = compare && models.find((model) => model.id === compare.baseline)
  const source = useMemo<ViewSource>(() => compare ?? { model: active }, [active, compare])

  useEffect(() => {
    let current = true
    void saveSession({ models, active, compare }).catch(() => {
      if (current) setErrors([{ name: 'DBX', message: '无法缓存当前模型，重载插件后需重新打开。' }])
    })
    return () => { current = false }
  }, [models, active, compare])

  async function openFiles() {
    const transfer = host?.capabilities?.fileTransfer
    if (!host || !transfer?.pick || !transfer.read) return input.current?.click()
    try {
      const { files } = await host.fileTransfer.pick({ multiple: true })
      await importFiles(files)
    } catch (error) {
      setErrors([{ name: 'DBX', message: message(error) }])
    }
  }

  useEffect(() => host?.fileTransfer?.onDrop?.((files) => { void importFiles(files) }), [])

  async function importFiles(files: (File | FileHandle)[]) {
    const handles = files.filter((file): file is FileHandle => 'handleId' in file)
    async function releaseHandles() {
      await Promise.allSettled(handles.map((file) => host!.fileTransfer.cancel(file.handleId)))
    }
    if (!files.length || job.current) return releaseHandles()
    const controller = new AbortController()
    job.current = controller
    const completed: Summary[] = []
    const failed: Notice[] = []
    setErrors([])
    try {
      void Promise.resolve().then(warmLayout).catch(() => undefined)
      for (const [index, file] of files.entries()) {
        if (controller.signal.aborted) break
        const id = crypto.getRandomValues(new Uint32Array(4)).join('-')
        const status = { name: file.name, index: index + 1, count: files.length, fraction: 0 }
        setImportStatus(status)
        try {
          fileKind(file.name)
          if (file.size > maxFileSize) throw new Error(t('文件超过 256 MiB 的单文件读取限制。'))
          const native = 'handleId' in file
          const local = native ? await readHandle(file, controller.signal,
            (fraction) => setImportStatus({ ...status, fraction: fraction / 2 })) : file
          const model = await request('import', { file: local, id }, {
            signal: controller.signal, progress: (fraction) => setImportStatus({ ...status, fraction: native ? (1 + fraction) / 2 : fraction }),
          })
          completed.push(model)
        } catch (error) {
          if (controller.signal.aborted) {
            void request('drop', { id }).catch(() => undefined)
            break
          }
          failed.push({ name: file.name, message: message(error) })
        }
      }
    } finally {
      if (completed.length) {
        const latest = completed.findLast((model) => model.kind === 'PDM') ?? completed.at(-1)!
        setModels((previous) => [...previous, ...completed])
        setActive(latest.id)
        setCompare(null)
      }
      setErrors(failed)
      setImportStatus(null)
      job.current = null
      await releaseHandles()
    }
  }

  function openDemo() {
    return importFiles([
      new File([exampleXml(false)], t('订单管理示例.pdb'), { type: 'application/xml' }),
      new File([exampleXml(true)], t('订单管理示例.pdm'), { type: 'application/xml' }),
    ])
  }

  function dragEnter(event: DragEvent) {
    if (!event.dataTransfer.types.includes('Files')) return
    event.preventDefault()
    dragDepth.current += 1
    setDragging(true)
  }

  function dragLeave(event: DragEvent) {
    if (!event.dataTransfer.types.includes('Files')) return
    dragDepth.current = Math.max(0, dragDepth.current - 1)
    if (!dragDepth.current) setDragging(false)
  }

  function drop(event: DragEvent) {
    event.preventDefault()
    dragDepth.current = 0
    setDragging(false)
    void importFiles(Array.from(event.dataTransfer.files))
  }

  function closeActive() {
    if (compare || !active) return
    const remaining = models.filter((model) => model.id !== active)
    void request('drop', { id: active }).catch(() => undefined)
    setModels(remaining)
    setActive(remaining.at(-1)?.id ?? '')
  }

  function openCompare() {
    if (models.length > 1) setCompareDraft(compare ?? comparisonDefault(models, active))
  }

  return <div className="app" onDragEnter={dragEnter} onDragLeave={dragLeave} onDragOver={(event) => {
    if (event.dataTransfer.types.includes('Files')) { event.preventDefault(); event.dataTransfer.dropEffect = importStatus ? 'none' : 'copy' }
  }} onDrop={drop}>
    <input ref={input} className="file-input" type="file" accept=".pdm,.pdb" multiple onChange={(event) => {
      void importFiles(Array.from(event.currentTarget.files ?? []))
      event.currentTarget.value = ''
    }} />
    <header className="topbar">
      <div className="brand"><div className="brand-mark"><Network size={22} strokeWidth={1.8} /></div>
        <div><strong>PDM Reader</strong><span>{t('数据模型查看器')}</span></div>
      </div>
      {models.length > 0 && <div className="active-file">
        <FileText size={16} /><select aria-label={t('当前模型')} value={summary?.id ?? ''} onChange={(event) => {
          setActive(event.target.value); setCompare(null)
        }}>
          {models.map((model) => <option value={model.id} key={model.id}>{model.filename}</option>)}
        </select><ChevronDown size={14} />
        {!compare && <button className="icon-button" aria-label={t('关闭当前模型')} title={t('关闭当前模型')} onClick={closeActive}><X size={15} /></button>}
      </div>}
      <div className="top-actions">
        {host && <button className="secondary" disabled={Boolean(importStatus)} onClick={() => setShowDatabase(true)}><Database size={16} />{t('从数据库导入')}</button>}
        {models.length > 0 && <button className={`secondary ${compare ? 'pressed' : ''}`} onClick={openCompare}
          disabled={models.length < 2 || Boolean(importStatus)} title={models.length < 2 ? t('请先打开两份模型文件') : undefined}>
          <GitCompareArrows size={16} />{t('快照对比')}
        </button>}
        <button className="primary" disabled={Boolean(importStatus)} onClick={openFiles}><FolderOpen size={17} />{t('打开文件')}</button>
        <button className="icon-button" title={t('设置')} aria-label={t('设置')} onClick={() => setSettings(true)}><Settings size={18} /></button>
      </div>
    </header>
    {importStatus && <div className="import-progress" role="status">
      <div><Upload size={16} /><strong>{t('正在导入')} {importStatus.index} / {importStatus.count}</strong>
        <span title={importStatus.name}>{importStatus.name}</span>
        <progress max={1} value={importStatus.fraction} aria-label={t('导入进度')} />
        <button className="secondary compact-button" onClick={() => job.current?.abort()}>{t('取消')}</button>
      </div>
    </div>}
    {errors.length > 0 && <div className="error-banner" role="alert">
      <CircleAlert size={19} /><div>{errors.map((error, index) => <p key={index}><strong>{error.name}</strong> · {t(error.message)}</p>)}</div>
      <button className="icon-button" title={t('关闭错误提示')} aria-label={t('关闭错误提示')} onClick={() => setErrors([])}><X size={17} /></button>
    </div>}
    {summary ? <Workspace restored={initial?.view} key={JSON.stringify(source)} source={source} summary={summary} baseline={baseline || undefined}
      onCompare={openCompare} onBack={() => { setActive(summary.id); setCompare(null) }}
      onSwap={() => { if (compare) setCompare({ baseline: compare.target, target: compare.baseline }) }} />
      : <main className="welcome">
        <section className="upload-card">
          <div className="welcome-icon"><Database size={30} strokeWidth={1.65} /><span><GitFork size={14} /></span></div>
          <h1>{t('打开 PowerDesigner 模型')}</h1>
          <p>{t('查看数据表、字段与外键关系，也可以对比两份模型快照。')}</p>
          <button className="drop-target" onClick={openFiles} disabled={Boolean(importStatus)}>
            <Upload size={22} /><strong>{t('选择或拖入模型文件')}</strong><span>{t('.pdm 或 .pdb · PowerDesigner XML')}</span>
          </button>
          <div className="welcome-foot"><button className="text-button" onClick={() => { void openDemo() }}
            disabled={Boolean(importStatus)}>{t('打开示例模型')} <ArrowRight size={15} /></button>
            <span><ShieldCheck size={15} />{t('文件只在本机读取')}</span>
          </div>
        </section>
      </main>}
    {dragging && <div className="drag-overlay" aria-hidden><div><Upload size={36} /><strong>{importStatus ? t('正在导入文件') : t('松开以导入模型')}</strong></div></div>}
    {settings && <Modal title={t('设置')} onClose={() => setSettings(false)}>
      <p className="muted">{host ? t('主题和语言跟随 DBX，在宿主设置中修改后自动生效。') : t('独立模式使用浏览器的主题和语言。')}</p>
      <dl className="settings-list">
        <div><dt>{t('主题')}</dt><dd>{document.documentElement.dataset.dbxTheme === 'dark' ? t('深色') : t('浅色')}</dd></div>
        <div><dt>{t('语言')}</dt><dd>{new Intl.DisplayNames([locale], {type: 'language'}).of(locale)} · {locale}</dd></div>
        <div><dt>{t('版本')}</dt><dd>PDM Reader {version}</dd></div>
      </dl>
      <div className="modal-footer"><button className="primary" onClick={() => setSettings(false)}>{t('关闭')}</button></div>
    </Modal>}
    {showDatabase && <DatabaseModal onClose={() => setShowDatabase(false)} onOpen={model => {
      setModels(previous => [...previous, model])
      setActive(model.id)
      setCompare(null)
      setShowDatabase(false)
    }} />}
    {compareDraft && <CompareModal models={models} initial={compareDraft} onClose={() => setCompareDraft(null)}
      onSubmit={(pair) => { setCompare(pair); setCompareDraft(null) }} />}
  </div>
}
