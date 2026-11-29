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
  const result: ExportNodeData[] = []
  const nodeIdSet = new Set(nodeIds)

  const sourceEdges = edges.filter(
    (e) => nodeIdSet.has(e.source) && nodeIdSet.has(e.target),
  )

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

    // 根据节点类型收集内容
    if (node.type === 'document') {
      try {
        const doc = await api.getDoc(nodeId)
        if (doc) {
          item.content = doc.content || ''
        }
      } catch {
        // 获取失败时跳过内容
      }
    } else if (node.type === 'chat') {
      try {
        const conv = await api.getConversation(nodeId)
        if (conv) {
          item.messages = conv.messages || '[]'
        }
      } catch {
        // 获取失败时跳过
      }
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

export function downloadExportJSON(data: ExportNodeData[]) {
  const payload: ExportPayload = {
    version: 1,
    exportedAt: new Date().toISOString(),
    nodeCount: data.length,
    nodes: data,
  }

  const json = JSON.stringify(payload, null, 2)
  const blob = new Blob([json], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  const dateStr = new Date().toISOString().slice(0, 10)
  a.download = `smart-alliance-selection-${dateStr}.json`
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  URL.revokeObjectURL(url)
}
