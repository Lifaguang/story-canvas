import { api } from '../api'

export interface ExportNodeData {
  id: string
  type: string
  title: string
  position: { x: number; y: number }
  content?: string
  messages?: string
  base64?: string
  edges: { source: string; target: string; type: string; note: string }[]
}

export interface ExportPayload {
  version: number
  exportedAt: string
  nodeCount: number
  nodes: ExportNodeData[]
}

export async function collectExportData(
  nodeIds: string[],
  nodes: any[],
  edges: any[],
): Promise<ExportNodeData[]> {
  const nodeIdSet = new Set(nodeIds)

  const sourceEdges = edges.filter(
    (e) => nodeIdSet.has(e.source) && nodeIdSet.has(e.target),
  )

  const result: ExportNodeData[] = []

  for (const nodeId of nodeIds) {
    const node = nodes.find((n) => n.id === nodeId)
    if (!node) continue

    const parsedData =
      typeof node.data === 'string'
        ? (() => { try { return JSON.parse(node.data || '{}') } catch { return {} } })()
        : (node.data || {})

    const item: ExportNodeData = {
      id: node.id,
      type: node.type || 'document',
      title: parsedData.title || node.id,
      position: {
        x: node.position?.x ?? 0,
        y: node.position?.y ?? 0,
      },
      edges: sourceEdges
        .filter((e) => e.source === nodeId)
        .map((e) => ({
          source: e.source,
          target: e.target,
          type: e.type || 'inherit',
          note: e.note || '',
        })),
    }

    if (node.type === 'document') {
      try {
        const doc = await api.getDoc(nodeId)
        if (doc) item.content = doc.content || ''
      } catch {}
    } else if (node.type === 'chat') {
      try {
        const conv = await api.getConversation(nodeId)
        if (conv) item.messages = conv.messages || '[]'
      } catch {}
    } else if (node.type === 'image' || node.type === 'ai_image') {
      item.base64 = parsedData.base64 || ''
      if (parsedData.url) {
        ;(item as any).url = parsedData.url
      }
      if (parsedData.prompt) {
        ;(item as any).prompt = parsedData.prompt
      }
    }

    result.push(item)
  }

  return result
}

export async function saveJSONFile(json: string, filename: string): Promise<void> {
  const appBridge = (window as any)?.go?.main?.App
  if (appBridge?.SaveTextFile) {
    await appBridge.SaveTextFile(json, filename)
    return
  }

  const blob = new Blob([json], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  URL.revokeObjectURL(url)
}

export async function downloadExportJSON(data: ExportNodeData[], projectName?: string) {
  const payload: ExportPayload = {
    version: 1,
    exportedAt: new Date().toISOString(),
    nodeCount: data.length,
    nodes: data,
  }

  const json = JSON.stringify(payload, null, 2)
  const cleanName = (projectName || '').trim().replace(/[\\/:*?"<>|]/g, '_') || 'smart-alliance'
  await saveJSONFile(json, `${cleanName}-选中.json`)
}
