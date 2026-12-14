import LayoutWorker from './layout.worker.ts?worker&inline'
import type { XYPosition } from '@xyflow/react'
import type { GraphReference, GraphTable } from '../model/types.ts'

let instance: Worker | undefined

export function warmLayout(): Worker {
  if (instance) return instance
  const worker = new LayoutWorker()
  instance = worker
  worker.addEventListener('error', () => {
    worker.terminate()
    if (instance === worker) instance = undefined
  }, { once: true })
  return worker
}

export async function layoutGraph(tables: GraphTable[], edges: GraphReference[], signal: AbortSignal) {
  signal.throwIfAborted()
  const worker = warmLayout()
  return new Promise<Record<string, XYPosition>>((resolve, reject) => {
    function cleanup() {
      signal.removeEventListener('abort', cancel)
      worker.removeEventListener('message', finish)
      worker.removeEventListener('error', fail)
    }
    function finish(event: MessageEvent<Record<string, XYPosition>>) {
      cleanup()
      resolve(event.data)
    }
    function fail() {
      cleanup()
      reject(new Error('无法运行自动布局。'))
    }
    function cancel() {
      cleanup()
      worker.terminate()
      if (instance === worker) instance = undefined
      reject(signal.reason)
    }
    signal.addEventListener('abort', cancel, { once: true })
    worker.addEventListener('message', finish, { once: true })
    worker.addEventListener('error', fail, { once: true })
    worker.postMessage({ tables, edges })
  })
}
