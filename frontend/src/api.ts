import type {
  CanvasNodeData,
  CanvasEdgeData,
  DocData,
  ConversationData,
  ProviderData,
  SearchResultData,
  ProjectData,
} from './types'
import { useStore } from './store'

const API_BASE = 'http://127.0.0.1:8088/api'

type RequestInitWithJSON = Omit<RequestInit, 'body'> & { body?: unknown }

async function req<T>(path: string, init: RequestInitWithJSON = {}): Promise<T> {
  const headers = new Headers(init.headers || {})
  // 自动附加 JWT token（从内存 store 读取，刷新即失效）
  const state = useStore.getState()
  if (state.token) {
    headers.set('Authorization', `Bearer ${state.token}`)
  }
  // 自动附加当前项目 ID
  if (state.currentProjectId) {
    headers.set('X-Project-ID', state.currentProjectId)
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
    // 401/403 → token 失效，清除登录态并更新 React 状态
    if (res.status === 401 || res.status === 403) {
      useStore.getState().logout()
    }
    let msg = `${res.status} ${res.statusText}`
    try {
      const data = await res.json()
      msg = data?.error || msg
    } catch {
      try {
        msg = await res.text()
      } catch {
        // ignore
      }
    }
    throw new Error(msg)
  }

  if (res.status === 204) return undefined as T
  return res.json() as Promise<T>
}

export interface CanvasPayload {
  nodes: CanvasNodeData[]
  edges: CanvasEdgeData[]
}

export type NodeUpdatePayload = Partial<Omit<CanvasNodeData, 'id' | 'type'>> & {
  id?: string
  type?: CanvasNodeData['type']
}

export type EdgeUpdatePayload = Partial<Pick<CanvasEdgeData, 'type' | 'note'>>

export interface EntityItemData {
  name: string
  status: string
  bio: string
}

export interface EntityExtractionData {
  roles: EntityItemData[]
  scenes: EntityItemData[]
}

export const api = {
  getCanvas: () => req<CanvasPayload>('/canvas'),

  createNode: (node: CanvasNodeData) =>
    req<CanvasNodeData>('/nodes', { method: 'POST', body: node }),

// 🚀 接收拖拽文件流并建点（自动分发图片或文档）
  uploadAndCreateNode: (formData: FormData) =>
    req<CanvasNodeData>('/nodes/upload', {
      method: 'POST',
      body: formData,
    }),

  updateNode: (id: string, update: NodeUpdatePayload) =>
    req<{ ok: true }>(`/nodes/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: update,
    }),

  batchUpdateNodes: (nodes: Array<NodeUpdatePayload & { id: string }>) =>
    req<{ ok: true; count: number }>('/nodes/batch-update', {
      method: 'POST',
      body: { nodes },
    }),

  deleteNode: (id: string) =>
    req<{ ok: true }>(`/nodes/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  createEdge: (edge: CanvasEdgeData) =>
    req<CanvasEdgeData>('/edges', { method: 'POST', body: edge }),

  updateEdge: (id: string, update: EdgeUpdatePayload) =>
    req<{ ok: true }>(`/edges/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: update,
    }),

  deleteEdge: (id: string) =>
    req<{ ok: true }>(`/edges/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  getDoc: (nodeId: string) =>
    req<DocData | null>(`/docs?nodeId=${encodeURIComponent(nodeId)}`),

  createDoc: (doc: Partial<DocData>) =>
    req<DocData>('/docs', { method: 'POST', body: doc }),

  updateDoc: (id: number | string, update: Partial<Pick<DocData, 'title' | 'content' | 'html'>>) =>
    req<{ ok: true }>(`/docs/${encodeURIComponent(String(id))}`, { method: 'PUT', body: update }),

  deleteDoc: (id: number) =>
    req<{ ok: true }>(`/docs/${id}`, { method: 'DELETE' }),

  getConversation: (nodeId: string) =>
    req<ConversationData>(`/chat/${encodeURIComponent(nodeId)}`),

  updateConversation: (nodeId: string, update: Partial<ConversationData>) =>
    req<{ ok: true }>(`/chat/${encodeURIComponent(nodeId)}`, {
      method: 'PUT',
      body: update,
    }),

  // 流式聊天保留原始 Response，SidePanel 继续从 response.body 里读 SSE。
 chat: (nodeId: string, message: string, contextMode: 'static' | 'dynamic', signal?: AbortSignal) => {
   const headers: Record<string, string> = { 'Content-Type': 'application/json' }
   const state = useStore.getState()
   if (state.token) headers['Authorization'] = `Bearer ${state.token}`
   if (state.currentProjectId) headers['X-Project-ID'] = state.currentProjectId
   return fetch(`${API_BASE}/chat`, {
     method: 'POST',
     headers,
     body: JSON.stringify({ node_id: nodeId, message, context_mode: contextMode }),
     signal,
   })
 },

  getProviders: () => req<ProviderData[]>('/providers'),

  createProvider: (provider: ProviderData) =>
    req<ProviderData>('/providers', { method: 'POST', body: provider }),

  updateProvider: (id: string, update: Partial<ProviderData>) =>
    req<{ ok: true }>(`/providers/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: update,
    }),

  deleteProvider: (id: string) =>
    req<{ ok: true }>(`/providers/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  testProvider: (
    data:
      | string
      | {
          id?: string
          name?: string
          type?: string
          base_url?: string
          api_key?: string
          model?: string
        }
  ) => {
    if (typeof data === 'string') {
      return req<{ ok: boolean; status?: string; message?: string; error?: string }>(
        `/providers/${encodeURIComponent(data)}/test`,
        { method: 'POST' }
      )
    }
    const path = data.id ? `/providers/${encodeURIComponent(data.id)}/test` : '/providers/test'
    return req<{ ok: boolean; status?: string; message?: string; error?: string }>(path, {
      method: 'POST',
      body: data,
    })
  },

  getModels: (
    params:
      | string
      | {
          id?: string
          base_url?: string
          api_key?: string
        }
  ) => {
    if (typeof params === 'string') {
      return req<string[]>(`/providers/${encodeURIComponent(params)}/models`)
    }
    if (params.base_url) {
      return req<string[]>('/providers/models', {
        method: 'POST',
        body: { base_url: params.base_url, api_key: params.api_key || '' },
      })
    }
    if (params.id) {
      return req<string[]>(`/providers/${encodeURIComponent(params.id)}/models`)
    }
    return Promise.resolve([] as string[])
  },

  search: (q: string) =>
    req<SearchResultData[]>(`/search?q=${encodeURIComponent(q)}`),

  aiSummary: (nodeId: string, payload?: { content?: string; title?: string }) =>
    req<{ summary: string; title?: string }>(`/nodes/${encodeURIComponent(nodeId)}/ai-summary`, {
      method: 'POST',
      body: payload || {},
    }),

  aiExtractRoles: (nodeId: string, customRule = '') =>
    req<EntityExtractionData>(`/nodes/${encodeURIComponent(nodeId)}/ai-extract-roles`, {
      method: 'POST',
      body: { custom_rule: customRule },
    }),

  getMaxNodes: async () => {
    const res = await req<{ max_upstream_nodes?: number; max_nodes?: number }>('/settings/max-nodes')
    return {
      max_upstream_nodes: res.max_upstream_nodes ?? res.max_nodes ?? 30,
      max_nodes: res.max_nodes ?? res.max_upstream_nodes ?? 30,
    }
  },

  updateMaxNodes: (maxNodes: number) =>
    req<{ ok: boolean; max_upstream_nodes: number; max_nodes: number }>('/settings/max-nodes', {
      method: 'PUT',
      body: { max_upstream_nodes: maxNodes, max_nodes: maxNodes },
    }),

  uploadBase64Asset: (base64: string, filename = '') =>
    req<{ id: string; url: string; width?: number; height?: number; size: number }>('/assets/from-base64', {
      method: 'POST',
      body: { base64, filename },
    }),

  rewriteImagePrompt: (prompt: string, mode: 't2i' | 'edit' = 't2i', refCount = 0) =>
    req<{ prompt: string }>('/ai/rewrite-image-prompt', {
      method: 'POST',
      body: { prompt, mode, ref_count: refCount },
    }),

  // 画布导入导出
  exportCanvas: () => req<any>('/canvas/export'),

  importCanvas: (payload: any, mode: string) =>
    req<any>(`/canvas/import?mode=${encodeURIComponent(mode)}`, {
      method: 'POST',
      body: payload,
    }),

  // 项目管理
  getProjects: () => req<ProjectData[]>('/projects'),

  createProject: (name: string) =>
    req<ProjectData>('/projects', { method: 'POST', body: { name } }),

  updateProject: (id: string, update: Partial<Pick<ProjectData, 'name' | 'x' | 'y'>>) =>
    req<{ ok: true }>(`/projects/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: update,
    }),

  deleteProject: (id: string) =>
    req<{ ok: true }>(`/projects/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  // 👁️ 透视眼：预览上下文
  previewContext: (nodeId: string, message: string, contextMode: 'static' | 'dynamic') =>
    req<{ xml: string }>('/chat/preview', {
      method: 'POST',
      body: { node_id: nodeId, message, context_mode: contextMode },
    }),
}

export interface ComfyFieldRef {
  node_id: string
  field: string
}

export interface ComfyWorkflowMapping {
  prompt?: ComfyFieldRef
  negative_prompt?: ComfyFieldRef
  width?: ComfyFieldRef
  height?: ComfyFieldRef
  aspect_ratio?: ComfyFieldRef
  megapixels?: ComfyFieldRef
  seed?: ComfyFieldRef
  steps?: ComfyFieldRef
  cfg?: ComfyFieldRef
  images?: ComfyFieldRef[]
  detach_unused_images?: boolean
  exposed_params?: ComfyFieldRef[]
  ignored_nodes?: string[]
  output_node_id?: string
}

export interface ComfyWorkflowData {
  id: string
  name: string
  category: 'universal' | 't2i' | 'edit' | 'multi' | 'video' | string
  description?: string
  workflow_json: string
  mapping: ComfyWorkflowMapping
  is_default: boolean
  created_at?: string
  updated_at?: string
}

export interface ComfyNodeFieldInfo {
  name: string
  type: 'string' | 'number' | 'boolean' | 'combo' | 'link' | 'other' | string
  value?: any
  preview: string
  link_target?: string
  options?: string[]
  branch_options?: Record<string, string[]>
  min?: number
  max?: number
  step?: number
  optional?: boolean
}

export interface ComfyNodeInfo {
  id: string
  class_type: string
  title: string
  display_name?: string
  category?: string
  fields: ComfyNodeFieldInfo[]
}

export interface ComfyConfigResponse {
  base_url: string
  status: 'ready' | 'offline' | string
  online: boolean
  gpu?: string
  gpu_name?: string
  vram_total_gb?: number
  vram_free_gb?: number
  comfy_version?: string
  workflows: ComfyWorkflowData[]
}

export interface ComfyGenerateResult {
  success?: boolean
  accepted?: boolean
  async?: boolean
  task_id?: string
  status?: string
  url?: string
  media_type?: 'image' | 'video'
  asset_id?: string
  width?: number
  height?: number
  seed_used?: number
  workflow_id?: string
  workflow_name?: string
}

export interface ComfyTaskProgress {
  task_id: string
  project_id?: string
  canvas_node_id?: string
  status: 'idle' | 'queued' | 'running' | 'completed' | 'error' | string
  step: number
  max_steps: number
  node_id?: string
  message?: string
  error?: string
  result?: ComfyGenerateResult
}

// 🎨 ComfyUI 工作流与生图引擎客户端
export const comfyApi = {
  getConfig: () => req<ComfyConfigResponse>('/comfy/config'),

  updateConfig: (baseUrl: string) =>
    req<Omit<ComfyConfigResponse, 'workflows'> & { ok: boolean }>('/comfy/config', {
      method: 'PUT',
      body: { base_url: baseUrl },
    }),

  parseWorkflow: (workflowJson: string) =>
    req<{
      ok: boolean
      nodes: ComfyNodeInfo[]
      suggested_mapping: ComfyWorkflowMapping
      suggested_category: 'universal' | 't2i' | 'edit' | 'multi' | 'video'
    }>('/comfy/parse-workflow', {
      method: 'POST',
      body: { workflow_json: workflowJson },
    }),

  inspectWorkflow: (id: string) =>
    req<{ ok: boolean; workflow: ComfyWorkflowData; nodes: ComfyNodeInfo[] }>(
      `/comfy/workflows/${encodeURIComponent(id)}/inspect`,
    ),

  previewNodes: (params: {
    workflow_id: string
    image_count: number
    video_specs?: Array<{ include_video: boolean; include_audio: boolean }>
    audio_count?: number
    guide_frame_seconds?: number[]
  }) =>
    req<{ ok: boolean; nodes: ComfyNodeInfo[] }>('/comfy/preview-nodes', {
      method: 'POST',
      body: params,
    }),

  getWorkflows: () => req<ComfyWorkflowData[]>('/comfy/workflows'),

  createWorkflow: (wf: Partial<ComfyWorkflowData>) =>
    req<{ workflow: ComfyWorkflowData; nodes: ComfyNodeInfo[] }>('/comfy/workflows', {
      method: 'POST',
      body: wf,
    }),

  updateWorkflow: (id: string, patch: Partial<ComfyWorkflowData>) =>
    req<ComfyWorkflowData>(`/comfy/workflows/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: patch,
    }),

  deleteWorkflow: (id: string) =>
    req<{ status: string }>(`/comfy/workflows/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  getProgress: (taskId: string) =>
    req<ComfyTaskProgress>(`/comfy/progress/${encodeURIComponent(taskId)}`),

  getActiveTasks: (projectId?: string) =>
    req<ComfyTaskProgress[]>(
      projectId ? `/comfy/tasks?project_id=${encodeURIComponent(projectId)}` : '/comfy/tasks',
    ),

  generate: (params: {
    task_id?: string
    async?: boolean
    node_id?: string
    title?: string
    node_width?: number
    workflow_id?: string
    prompt: string
    negative_prompt?: string
    aspect_ratio?: string
    size?: '1k' | '2k' | 'original' | string
    width?: number
    height?: number
    steps?: number
    cfg?: number
    seed?: number
    image_urls?: string[]
    image_base64?: string
    video_urls?: string[]
    video_specs?: Array<{ url: string; include_video?: boolean; include_audio?: boolean }>
    audio_urls?: string[]
    guide_frame_seconds?: number[]
    media_mode?: 'image' | 'video'
    param_overrides?: Record<string, Record<string, any>>
    ignored_nodes?: string[]
  }) =>
    req<ComfyGenerateResult>('/comfy/generate', {
      method: 'POST',
      body: params,
    }),
}

export const imageGenApi = comfyApi

export default api



