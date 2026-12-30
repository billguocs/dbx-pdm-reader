import type { Model } from './types.ts'

// Leave space for the workspace state and existing preferences in DBX's 1 MiB store.
const chunkSize = 240 * 1024
export const maxChunks = 4

export async function packModels(models: Model[]) {
  const data = models.map(model => ({
    ...model, tables: [...model.tables], references: [...model.references],
  }))
  const compressed = new Blob([JSON.stringify(data)]).stream().pipeThrough(new CompressionStream('gzip'))
  const bytes = new Uint8Array(await new Response(compressed).arrayBuffer())
  if (bytes.length > chunkSize * maxChunks * 3 / 4) throw new Error('Snapshot exceeds storage quota')
  let encoded = ''
  for (let i = 0; i < bytes.length; i += 24576) {
    encoded += btoa(String.fromCharCode(...bytes.subarray(i, i + 24576)))
  }
  const chunks: string[] = []
  for (let i = 0; i < encoded.length; i += chunkSize) chunks.push(encoded.slice(i, i + chunkSize))
  return chunks
}

export async function unpackModels(chunks: string[]): Promise<Model[]> {
  const bytes = Uint8Array.from(atob(chunks.join('')), c => c.charCodeAt(0))
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))
  const data = JSON.parse(await new Response(stream).text())
  return data.map((item: Model) => ({
    ...item, tables: new Map(item.tables), references: new Map(item.references),
  }))
}
