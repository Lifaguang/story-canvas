import { create } from 'zustand'
import type { UserData } from '../types'

export type CanvasMode = 'select' | 'pan'
export type PanelType = 'doc' | 'chat' | null

interface AppState {
  // 鉴权（内存态，重启重新登录）
  token: string | null
  user: UserData | null
  setAuth: (token: string, user: UserData) => void
  logout: () => void

  // 项目
  currentProjectId: string | null
  currentProjectName: string
  setCurrentProject: (id: string | null, name?: string) => void

  // 画布模式
  mode: CanvasMode
  setMode: (m: CanvasMode) => void

  // 侧边栏/浮窗
  sidePanel: {
    type: PanelType
    nodeId: string | null
    title: string
    isWindow: boolean
  }
  openPanel: (type: PanelType, nodeId: string, title?: string, isWindow?: boolean) => void
  closePanel: () => void
  toggleWindowMode: () => void

  // 快捷菜单
  contextMenu: {
    x: number
    y: number
    type: 'pane' | 'node' | 'group'
    nodeId?: string
    groupId?: string
  } | null
  setContextMenu: (menu: AppState['contextMenu']) => void

  edgeMenu: {
    x: number
    y: number
    edgeId: string
    edgeType: string
    note: string
  } | null
  setEdgeMenu: (menu: AppState['edgeMenu']) => void

  // 弹窗
  searchOpen: boolean
  setSearchOpen: (open: boolean) => void
  settingsOpen: boolean
  setSettingsOpen: (open: boolean) => void
  promptModalNodeId: string | null
  setPromptModalNodeId: (id: string | null) => void
  extractModalNodeId: string | null
  setExtractModalNodeId: (id: string | null) => void

  // 刷新与联动
  refreshKey: number
  triggerRefresh: () => void
  highlightedNodeId: string | null
  setHighlightedNodeId: (id: string | null) => void
}

export const useAppStore = create<AppState>((set) => ({
  token: null,
  user: null,
  setAuth: (token, user) => set({ token, user }),
  logout: () => set({ token: null, user: null, currentProjectId: null }),

  currentProjectId: null,
  currentProjectName: '',
  setCurrentProject: (id, name = '') => set({ currentProjectId: id, currentProjectName: name }),

  mode: 'pan',
  setMode: (mode) => set({ mode }),

  sidePanel: {
    type: null,
    nodeId: null,
    title: '',
    isWindow: false,
  },
  openPanel: (type, nodeId, title = '', isWindow = false) =>
    set({ sidePanel: { type, nodeId, title, isWindow } }),
  closePanel: () =>
    set((state) => ({ sidePanel: { ...state.sidePanel, type: null, nodeId: null } })),
  toggleWindowMode: () =>
    set((state) => ({
      sidePanel: { ...state.sidePanel, isWindow: !state.sidePanel.isWindow },
    })),

  contextMenu: null,
  setContextMenu: (contextMenu) => set({ contextMenu }),

  edgeMenu: null,
  setEdgeMenu: (edgeMenu) => set({ edgeMenu }),

  searchOpen: false,
  setSearchOpen: (searchOpen) => set({ searchOpen }),
  settingsOpen: false,
  setSettingsOpen: (settingsOpen) => set({ settingsOpen }),
  promptModalNodeId: null,
  setPromptModalNodeId: (promptModalNodeId) => set({ promptModalNodeId }),
  extractModalNodeId: null,
  setExtractModalNodeId: (extractModalNodeId) => set({ extractModalNodeId }),

  refreshKey: 0,
  triggerRefresh: () => set((state) => ({ refreshKey: state.refreshKey + 1 })),
  highlightedNodeId: null,
  setHighlightedNodeId: (id) => set({ highlightedNodeId: id }),
}))
