export interface CanvasNodeData {
  id: string
  type: 'document' | 'chat' | 'group' | 'image' | 'ai_image' | 'video' | 'audio' | 'ai_video'
  x: number
  y: number
  width: number
  height: number
  title: string
  data: string
  collapsed: boolean
  group_id: string
}

export interface CanvasEdgeData {
  id: string
  source: string
  target: string
  type: 'inherit' | 'reference' | 'conflict' | 'weak'
  note: string
}

export interface DocData {
  id: number
  node_id: string
  title: string
  content: string
  html: string
  created_at: string
}

export interface ConversationData {
  id: string
  node_id: string
  title: string
  provider_id: string
  system_prompt: string
  messages: string
  context_mode?: string
  created_at: string
}

export interface ProviderData {
  id: string
  name: string
  type: 'local' | 'cloud'
  base_url: string
  api_key: string
  model: string
  is_default: boolean
}

export interface ChatMessage {
  role: 'user' | 'assistant' | 'system'
  content: string
}

export interface SearchResultData {
  type: string
  node_id: string
  title: string
  preview: string
}

export interface ProjectData {
  id: string
  name: string
  x: number
  y: number
  created_at: string
  node_count?: number
  doc_count?: number
  image_count?: number
  chat_count?: number
}
