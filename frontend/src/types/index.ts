export type NodeType = 'document' | 'chat' | 'group' | 'action' | 'image'

export interface CanvasNodeData {
  id: string
  type: NodeType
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
  id?: number
  node_id: string
  title: string
  content: string
  html?: string
  created_at?: string
  updated_at?: string
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

export interface ConversationData {
  id?: string
  node_id: string
  title: string
  provider_id: string
  system_prompt: string
  messages: string // JSON encoded string of ChatMessage[]
  created_at?: string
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

export interface ProjectData {
  id: string
  name: string
  x: number
  y: number
  created_at: string
}

export interface SearchResultData {
  type: string
  node_id: string
  title: string
  preview: string
}

export interface EntityItemData {
  name: string
  status: '现场' | '对白' | '提及' | string
  bio: string
}

export interface EntityExtractionData {
  roles: EntityItemData[]
  scenes: EntityItemData[]
}

export interface UserData {
  id: string
  username: string
}
