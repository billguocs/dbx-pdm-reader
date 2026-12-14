import ModelWorker from './model.worker.ts?worker&inline'
import type { Commands } from './types.ts'

interface Job {
  resolve: (value: unknown) => void
  reject: (error: Error) => void
  progress?: (fraction: number) => void
}

let worker: Worker | undefined
let jobId = 0
const jobs = new Map<number, Job>()

function getWorker() {
  if (worker) return worker
  worker = new ModelWorker()
  worker.onmessage = ({ data }: MessageEvent<{ id: number; progress?: number; error?: string; value?: unknown }>) => {
    const job = jobs.get(data.id)
    if (!job) return
    if (data.progress !== undefined) {
      job.progress?.(data.progress)
      return
    }
    jobs.delete(data.id)
    if (data.error) job.reject(new Error(data.error))
    else job.resolve(data.value)
  }
  worker.onerror = () => {
    for (const job of jobs.values()) job.reject(new Error('模型后台线程出现错误，请刷新后重试。'))
    jobs.clear()
    worker?.terminate()
    worker = undefined
  }
  return worker
}

export function request<K extends keyof Commands>(command: K, input: Commands[K]['input'],
  options?: { signal?: AbortSignal; progress?: (fraction: number) => void }): Promise<Commands[K]['output']> {
  const id = ++jobId
  const activeWorker = getWorker()
  const signal = options?.signal
  function cancel() {
    activeWorker.postMessage({ cancel: id })
    const job = jobs.get(id)
    jobs.delete(id)
    job?.reject(new DOMException('操作已取消。', 'AbortError'))
  }
  const promise = new Promise<unknown>((resolve, reject) => {
    jobs.set(id, { resolve, reject, progress: options?.progress })
    if (signal?.aborted) return cancel()
    signal?.addEventListener('abort', cancel, { once: true })
    activeWorker.postMessage({ id, command, input })
  })
  return promise.finally(() => signal?.removeEventListener('abort', cancel)) as Promise<Commands[K]['output']>
}
