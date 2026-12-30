import { createExplorer } from './explore.ts'
import { packModels, unpackModels } from './snapshot.ts'
import { parseFile } from './parse.ts'
import type { Commands, Model, ViewSource, WorkerRequest } from './types.ts'

const models = new Map<string, Model>()
const active = new Map<number, AbortController>()
let current: { key: string; explorer: ReturnType<typeof createExplorer> } | undefined

function requireModel(id: string) {
  const model = models.get(id)
  if (!model) throw new Error('该文件已关闭，请重新打开。')
  return model
}

function getExplorer(source: ViewSource) {
  const key = JSON.stringify(source)
  if (current?.key === key) return current.explorer
  const explorer = 'model' in source ? createExplorer(requireModel(source.model), undefined, source.infer)
    : createExplorer(requireModel(source.target), requireModel(source.baseline))
  current = { key, explorer }
  return explorer
}

const commands: { [K in keyof Commands]: (input: Commands[K]['input'], id: number) => Commands[K]['output'] | Promise<Commands[K]['output']> } = {
  snapshot({ ids }) { return packModels(ids.map(requireModel)) },
  async restore({ chunks, ids }) {
    const restored = await unpackModels(chunks)
    if (restored.length !== ids.length || restored.some((model, i) => model.summary.id !== ids[i])) {
      throw new Error('Session model mismatch')
    }
    for (const model of restored) models.set(model.summary.id, model)
    return restored.map(model => model.summary)
  },
  database(model) {
    models.set(model.summary.id, model)
    return model.summary
  },
  async import({ file, id }, job) {
    const cancel = new AbortController()
    active.set(job, cancel)
    try {
      const model = await parseFile(file, id,
        (progress) => self.postMessage({ id: job, progress }), cancel.signal)
      if (cancel.signal.aborted) throw cancel.signal.reason
      models.set(id, model)
      return model.summary
    } finally {
      active.delete(job)
    }
  },
  view(input) { return getExplorer(input.source).view(input) },
  detail({ source, id, kind }) { return getExplorer(source).detail(id, kind) },
  diagnostics({ source }) {
    const ids = 'model' in source ? [source.model] : [source.baseline, source.target]
    return ids.map((id) => {
      const model = requireModel(id)
      return { filename: model.summary.filename, entries: model.diagnostics }
    })
  },
  drop({ id }) {
    models.delete(id)
    current = undefined
    return null
  },
}

self.onmessage = async ({ data }: MessageEvent<WorkerRequest | { cancel: number }>) => {
  if ('cancel' in data) {
    active.get(data.cancel)?.abort()
    return
  }
  const { id, command, input } = data
  try {
    const run = commands[command] as (value: typeof input, job: number) => unknown
    const value = await run(input, id)
    self.postMessage({ id, value })
  } catch (error) {
    self.postMessage({ id, error: error instanceof Error ? error.message : '读取模型失败。' })
  }
}
