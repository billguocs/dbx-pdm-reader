export interface FileHandle {
  handleId: string
  name: string
  size: number
}

interface FileTransfer {
  pick(options: { multiple: boolean }): Promise<{ files: FileHandle[] }>
  read(id: string, offset: number, length: number): Promise<{ dataBase64: string; eof: boolean }>
  cancel(id: string): Promise<void>
  onDrop?(listener: (files: FileHandle[]) => void): () => void
}

declare global {
  interface Window {
    dbxPlugin?: import('./model/database.ts').DatabaseHost & {
      ready: Promise<unknown>
      context?: { workbenchId?: string }
      workbench?: { onClose?(listener: () => Promise<void>): () => void }
      locale?: string
      theme?: { appearance?: 'light' | 'dark' }
      capabilities?: { dataApi?: boolean; storage?: boolean; fileTransfer?: { pick: boolean; read: boolean } }
      fileTransfer: FileTransfer
      storage: {
        delete(key: string): Promise<void>
        get(key: string): Promise<unknown>
        set(key: string, value: unknown): Promise<void>
      }
    }
  }
}

export const host = window.dbxPlugin
export const layoutKey = 'pdm-reader.sidebar-widths'
export let savedLayout: unknown

export async function initialize() {
  if (!host) return
  await host.ready
  if (host.storage && host.capabilities?.storage !== false) {
    savedLayout = await host.storage.get(layoutKey).catch(() => null)
  }
}

export function storeLayout(value: unknown) {
  savedLayout = value
  if (host?.storage && host.capabilities?.storage !== false) {
    void host.storage.set(layoutKey, value).catch(() => undefined)
  }
}

export async function readHandle(file: FileHandle, signal: AbortSignal, progress: (fraction: number) => void) {
  const parts: BlobPart[] = []
  let offset = 0
  while (offset < file.size) {
    signal.throwIfAborted()
    const chunk = await host!.fileTransfer.read(file.handleId, offset, Math.min(1024 * 1024, file.size - offset))
    signal.throwIfAborted()
    const bytes = Uint8Array.from(atob(chunk.dataBase64), (char) => char.charCodeAt(0))
    offset += bytes.length
    if (!bytes.length || offset > file.size || (chunk.eof && offset !== file.size)) throw new Error('文件读取不完整。')
    parts.push(bytes)
    progress(offset / file.size)
  }
  return new File(parts, file.name)
}
