import { useAppStore } from '../stores/appStore'
import type {
  CanvasNodeData,
  CanvasEdgeData,
  DocData,
  ConversationData,
  ProviderData,
  ProjectData,
  SearchResultData,
  EntityExtractionData,
} from '../types'

// 在 Wails 桌面模式下，相对路径直接被 AssetServer 内存接管拦截，0ms 进程内直通；
// 在 Web 开发模式下，Vite proxy 将 /api 转发至 127.0.0.1:8088。
const API_BASE = '/api'

type RequestInitWithJSON = Omit<RequestInit, 'body'> & { body?: unknown }

async function req<T>(path: string, init: RequestInitWithJSON = {}): Promise<T> {
  const headers = new Headers(init.headers || {})
  const { token, currentProjectId, logout } = useAppStore.getState()

  if (token) {
    headers.set('Authorization', `Bearer ${token}`)
  }
  if (currentProjectId) {
    headers.set('X-Project-ID', currentProjectId)
  }
  if (init.body !== undefined && !(init.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json')
  }

  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers,
    body:
      init.body === undefined
        ? undefined
        : init.body instanceof FormData
        ? init.body
        : JSON.stringify(init.body),
  })

  if (!res.ok) {
    if (res.status === 401) {
      logout()
    }
    let msg = `${res.status} ${res.statusText}`
    try {
      const data = await res.json()
      msg = data?.error || msg
    } catch {
      try {
        msg = await res.text()
      } catch {}
    }
    throw new Error(msg)
  }

  if (res.status === 204) return undefined as T
  return res.json() as Promise<T>
}

export const api = {
  // 认证
  register: (data: { username: string; password: string }) =>
    req<{ token: string; user: { id: string; username: string } }>('/auth/register', {
      method: 'POST',
      body: data,
    }),
  login: (data: { username: string; password: string }) =>
    req<{ token: string; user: { id: string; username: string } }>('/auth/login', {
      method: 'POST',
      body: data,
    }),

  // 项目
  listProjects: () => req<ProjectData[]>('/projects'),
  createProject: (data: { name: string; x?: number; y?: number }) =>
    req<ProjectData>('/projects', { method: 'POST', body: data }),
  updateProject: (id: string, data: { name: string; x: number; y: number }) =>
    req<{ status: string }>(`/projects/${id}`, { method: 'PUT', body: data }),
  deleteProject: (id: string) =>
    req<{ status: string }>(`/projects/${id}`, { method: 'DELETE' }),

  // 画布与节点
  getCanvas: () => req<{ nodes: CanvasNodeData[]; edges: CanvasEdgeData[] }>('/canvas'),
  createNode: (node: Partial<CanvasNodeData>) =>
    req<CanvasNodeData>('/nodes', { method: 'POST', body: node }),
  batchUpdateNodes: (nodes: Array<{ id: string; x?: number; y?: number; width?: number; height?: number; group_id?: string; collapsed?: boolean }>) =>
    req<{ status: string }>('/nodes/batch-update', { method: 'POST', body: { nodes } }),
  updateNode: (id: string, data: Partial<CanvasNodeData>) =>
    req<{ status: string }>(`/nodes/${id}`, { method: 'PUT', body: data }),
  deleteNode: (id: string) =>
    req<{ status: string }>(`/nodes/${id}`, { method: 'DELETE' }),
  uploadNode: (formData: FormData) =>
    req<CanvasNodeData>('/nodes/upload', { method: 'POST', body: formData }),

  // 连线
  createEdge: (edge: Partial<CanvasEdgeData>) =>
    req<CanvasEdgeData>('/edges', { method: 'POST', body: edge }),
  updateEdge: (id: string, data: { type: string; note: string }) =>
    req<{ status: string }>(`/edges/${id}`, { method: 'PUT', body: data }),
  deleteEdge: (id: string) =>
    req<{ status: string }>(`/edges/${id}`, { method: 'DELETE' }),

  // 文档
  getDoc: (nodeId: string) => req<DocData>(`/docs?node_id=${nodeId}`),
  updateDoc: (nodeId: string, data: { title: string; content: string; html?: string }) =>
    req<{ status: string }>(`/docs/${nodeId}`, { method: 'PUT', body: data }),

  // 对话与 AI
  getConversation: (nodeId: string) => req<ConversationData>(`/chat/${nodeId}`),
  updateConversation: (nodeId: string, data: { title: string; provider_id: string; system_prompt: string; messages: string }) =>
    req<{ status: string }>(`/chat/${nodeId}`, { method: 'PUT', body: data }),
  previewContext: (nodeId: string, message: string, contextMode: 'static' | 'dynamic') =>
    req<{ xml: string; image_count: number }>('/chat/preview', {
      method: 'POST',
      body: { node_id: nodeId, message, context_mode: contextMode },
    }),
  aiSummary: (nodeId: string) =>
    req<{ summary: string }>(`/nodes/${nodeId}/ai-summary`, { method: 'POST' }),
  aiExtractRoles: (nodeId: string, customRule?: string) =>
    req<EntityExtractionData>(`/nodes/${nodeId}/ai-extract-roles`, {
      method: 'POST',
      body: { custom_rule: customRule || '' },
    }),

  // Provider
  getProviders: () => req<ProviderData[]>('/providers'),
  createProvider: (p: Partial<ProviderData>) =>
    req<ProviderData>('/providers', { method: 'POST', body: p }),
  updateProvider: (id: string, p: Partial<ProviderData>) =>
    req<{ status: string }>(`/providers/${id}`, { method: 'PUT', body: p }),
  deleteProvider: (id: string) =>
    req<{ status: string }>(`/providers/${id}`, { method: 'DELETE' }),
  testProvider: (id: string) =>
    req<{ status: string; message: string }>(`/providers/${id}/test`, { method: 'POST' }),
  getModels: (id: string) => req<string[]>(`/providers/${id}/models`),

  // 设置与搜索
  getMaxNodes: () => req<{ max_upstream_nodes: number }>('/settings/max-nodes'),
  updateMaxNodes: (maxNodes: number) =>
    req<{ max_upstream_nodes: number }>('/settings/max-nodes', {
      method: 'PUT',
      body: { max_upstream_nodes: maxNodes },
    }),
  search: (query: string) => req<SearchResultData[]>(`/search?q=${encodeURIComponent(query)}`),

  // 导入导出
  exportCanvas: () => req<any>('/canvas/export'),
  importCanvas: (data: any) => req<{ status: string }>('/canvas/import', { method: 'POST', body: data }),
}
