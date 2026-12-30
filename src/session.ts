import { host } from './dbx.ts'
import { request } from './model/client.ts'
import { maxChunks } from './model/snapshot.ts'
import type { Detail, Scope, Summary, ViewSource } from './model/types.ts'

export interface ViewState {
  scope: Scope
  selected: { id: string; kind: Detail['kind'] } | null
  query: string
  listLimit: number
  graphLimit: number
  infer: boolean
}

export interface Session {
  models: Summary[]
  active: string
  compare: { baseline: string; target: string } | null
  view?: ViewState
}

type Header = Omit<Session, 'models' | 'view'> & { chunks: number; ids: string[] }
let storage: NonNullable<typeof host>['storage'] | undefined
let prefix = ''
let saved: Header | undefined
let pending = Promise.resolve()
let closing = false

function enqueue(action: () => Promise<void>) {
  const next = pending.then(action)
  pending = next.catch(() => undefined)
  return next
}

async function clear() {
  saved = undefined
  const keys = ['state', 'view', ...Array.from({ length: maxChunks }, (_, i) => String(i))]
  for (const key of keys) await storage!.delete(prefix + key)
}

export async function restoreSession(): Promise<Session | undefined> {
  if (!host?.storage || host.capabilities?.storage === false) return
  storage = host.storage
  prefix = 'pdm.session.v1.' + encodeURIComponent(host.context?.workbenchId || 'main') + '.'
  host.workbench?.onClose?.(async () => {
    closing = true
    await enqueue(clear)
  })
  const header = await storage.get(prefix + 'state') as Header | null
  if (!header) return
  try {
    if (!Number.isInteger(header.chunks) || header.chunks < 1 || header.chunks > maxChunks) throw new Error()
    const chunks: string[] = []
    for (let i = 0; i < header.chunks; i++) {
      const value = await storage.get(prefix + i)
      if (typeof value !== 'string') throw new Error()
      chunks.push(value)
    }
    const models = await request('restore', { chunks, ids: header.ids })
    saved = header
    const view = await storage.get(prefix + 'view') as { key: string; state: ViewState } | null
    const source = header.compare ?? { model: header.active }
    const restoringView = view?.key === JSON.stringify(source) ? view.state : undefined
    return { models, active: header.active, compare: header.compare, view: restoringView }
  } catch {
    await clear()
    throw new Error('Session restore failed')
  }
}

export function saveSession({models, active, compare}: Session) {
  if (!storage || closing) return Promise.resolve()
  const ids = models.map(m => m.id)
  return enqueue(async () => {
    if (!ids.length) {
      if (saved) await clear()
      return
    }
    try {
      let chunks = saved?.chunks ?? 0
      if (JSON.stringify(ids) !== JSON.stringify(saved?.ids)) {
        const values = await request('snapshot', {ids})
        // Publish the header last so an interrupted save cannot mix two model sets.
        await storage!.delete(prefix + 'state')
        for (let i = 0; i < values.length; i++) await storage!.set(prefix + i, values[i])
        for (let i = values.length; i < chunks; i++) await storage!.delete(prefix + i)
        chunks = values.length
      }
      const header = { ids, chunks, active, compare }
      await storage!.set(prefix + 'state', header)
      saved = header
    } catch (error) {
      await clear()
      throw error
    }
  })
}

export function saveView(source: ViewSource, state: ViewState) {
  if (!storage || closing) return
  const key = JSON.stringify(source)
  void enqueue(() => storage!.set(prefix + 'view', {key, state})).catch(() => undefined)
}
