import { create } from 'zustand'

export type Theme = 'dark' | 'light' | 'warm'

interface AppState {
  token: string | null
  user: { id: string; username: string } | null
  setAuth: (token: string, user: { id: string; username: string }) => void
  logout: () => void

  currentProjectId: string | null
  currentProjectTitle: string | null
  setCurrentProject: (id: string | null, title?: string | null) => void

  mode: 'select' | 'pan'
  setMode: (m: 'select' | 'pan') => void

  theme: Theme
  setTheme: (t: Theme) => void

  sidePanel: { type: 'doc' | 'chat' | 'ai_image' | 'ai_video' | null; nodeId: string | null; title: string }
  openPanel: (type: 'doc' | 'chat' | 'ai_image' | 'ai_video', nodeId: string, title?: string) => void
  closePanel: () => void

  isWindowMode: boolean
  toggleWindowMode: () => void

  toolbarAutoHide: boolean
  toggleToolbarAutoHide: () => void
  setToolbarAutoHide: (v: boolean) => void

  modalNode: { type: 'doc' | 'chat' | 'ai_image' | 'ai_video' | null; nodeId: string | null; title: string }
  openModal: (type: 'doc' | 'chat' | 'ai_image' | 'ai_video', nodeId: string, title?: string) => void
  closeModal: () => void

  aiGenTasks: Record<string, { running: boolean; progress: string; error: string }>
  setAiGenTask: (nodeId: string, patch: { running: boolean; progress: string; error: string }) => void
  clearAiGenTask: (nodeId: string) => void

  settingsOpen: boolean
  toggleSettings: () => void

  searchOpen: boolean
  toggleSearch: () => void

  contextMenu: {
    x: number; y: number
    type: 'pane' | 'node' | 'boxSelect' | 'groupSelect'
    nodeId?: string; nodeType?: string
    boxNodeIds?: string[]; groupId?: string
  } | null
  setContextMenu: (m: AppState['contextMenu']) => void

  edgeMenu: { x: number; y: number; edgeId: string; edgeType: string; note?: string } | null
  openEdgeMenu: (menu: AppState['edgeMenu']) => void
  closeEdgeMenu: () => void

  refreshKey: number
  refresh: () => void

  highlightedNodeId: string | null
  setHighlighted: (id: string | null) => void

  panelWidth: number
  setPanelWidth: (w: number) => void

  maxUndoSteps: number
  setMaxUndoSteps: (n: number) => void

  fontSize: number
  setFontSize: (size: number) => void

  boxSelection: {
    rect: { x: number; y: number; w: number; h: number }
    nodeIds: string[]
  } | null
  setBoxSelection: (sel: AppState['boxSelection']) => void

  groupEditMode: string | null
  setGroupEditMode: (id: string | null) => void

  pendingSelectNodeIds: string[] | null
  setPendingSelectNodeIds: (ids: string[] | null) => void

  renamingNodeId: string | null
  setRenamingNodeId: (id: string | null) => void
}

export const useStore = create<AppState>((set) => ({
  // 每次刷新页面必须回到登录界面 —— token/user 仅在内存中，不持久化
  token: null,
  user: null,
  setAuth: (token, user) => {
    set({ token, user })
  },
  logout: () => {
    set({ token: null, user: null, currentProjectId: null, currentProjectTitle: null })
  },

  // 项目 ID 与标题仅在当前会话内存中
  currentProjectId: null,
  currentProjectTitle: null,
  setCurrentProject: (id, title = null) => {
    set({ currentProjectId: id, currentProjectTitle: title })
  },

  mode: 'pan',
  setMode: (mode) => set({ mode }),

  theme: (localStorage.getItem('sc-theme') as Theme) || 'dark',
  setTheme: (theme) => { localStorage.setItem('sc-theme', theme); set({ theme }) },

  sidePanel: { type: null, nodeId: null, title: '' },
  openPanel: (type, nodeId, title = '') => set((s) => {
    if (s.isWindowMode) {
      return { modalNode: { type, nodeId, title }, sidePanel: { type: null, nodeId: null, title: '' } }
    }
    return { sidePanel: { type, nodeId, title }, modalNode: { type: null, nodeId: null, title: '' } }
  }),
  
  closePanel: () => set({ 
    sidePanel: { type: null, nodeId: null, title: '' },
    modalNode: { type: null, nodeId: null, title: '' }
  }),

  isWindowMode: localStorage.getItem('sc-window-mode') === 'true',
  toggleWindowMode: () => set((s) => {
    const newVal = !s.isWindowMode;
    localStorage.setItem('sc-window-mode', String(newVal));
    if (newVal) {
      return { 
        isWindowMode: true, 
        modalNode: s.sidePanel.type ? s.sidePanel : s.modalNode,
        sidePanel: { type: null, nodeId: null, title: '' } 
      };
    } else {
      return { 
        isWindowMode: false, 
        sidePanel: s.modalNode.type ? s.modalNode : s.sidePanel,
        modalNode: { type: null, nodeId: null, title: '' } 
      };
    }
  }),

  toolbarAutoHide: localStorage.getItem('sc-toolbar-autohide') === 'true',
  toggleToolbarAutoHide: () => set((s) => {
    const newVal = !s.toolbarAutoHide;
    localStorage.setItem('sc-toolbar-autohide', String(newVal));
    return { toolbarAutoHide: newVal };
  }),
  setToolbarAutoHide: (v: boolean) => {
    localStorage.setItem('sc-toolbar-autohide', String(v));
    set({ toolbarAutoHide: v });
  },

  modalNode: { type: null, nodeId: null, title: '' },
  openModal: (type, nodeId, title = '') => set((s) => {
    if (!s.isWindowMode) {
      return { sidePanel: { type, nodeId, title }, modalNode: { type: null, nodeId: null, title: '' } }
    }
    return { modalNode: { type, nodeId, title }, sidePanel: { type: null, nodeId: null, title: '' } }
  }),
  closeModal: () => set({ 
    modalNode: { type: null, nodeId: null, title: '' },
    sidePanel: { type: null, nodeId: null, title: '' }
  }),

  aiGenTasks: {},
  setAiGenTask: (nodeId, patch) => set((s) => ({
    aiGenTasks: { ...s.aiGenTasks, [nodeId]: patch },
  })),
  clearAiGenTask: (nodeId) => set((s) => {
    const next = { ...s.aiGenTasks }
    delete next[nodeId]
    return { aiGenTasks: next }
  }),

  settingsOpen: false,
  toggleSettings: () => set((s) => ({ settingsOpen: !s.settingsOpen })),

  searchOpen: false,
  toggleSearch: () => set((s) => ({ searchOpen: !s.searchOpen })),

  contextMenu: null,
  setContextMenu: (menu) => set({ contextMenu: menu }),

  edgeMenu: null,
  openEdgeMenu: (menu) => set({ edgeMenu: menu }),
  closeEdgeMenu: () => set({ edgeMenu: null }),

  refreshKey: 0,
  refresh: () => set((s) => ({ refreshKey: s.refreshKey + 1 })),

  highlightedNodeId: null,
  setHighlighted: (id) => set({ highlightedNodeId: id }),

  panelWidth: parseInt(localStorage.getItem('sc-panel-width') || '420', 10),
  setPanelWidth: (w) => { localStorage.setItem('sc-panel-width', String(w)); set({ panelWidth: w }) },

  maxUndoSteps: parseInt(localStorage.getItem('sc-max-undo') || '5', 10),
  setMaxUndoSteps: (n) => { localStorage.setItem('sc-max-undo', String(n)); set({ maxUndoSteps: n }) },

  // 🛡️ 自动清洗雷达：防止缓存内旧档位的非数字字符串引爆 NaNpx 灾难
  fontSize: (() => {
    const saved = localStorage.getItem('sc-font-size');
    const parsed = parseInt(saved || '14', 10);
    return isNaN(parsed) ? 14 : parsed;
  })(),
  setFontSize: (size) => {
    localStorage.setItem('sc-font-size', String(size));
    document.documentElement.style.setProperty('--font-size-base', `${size}px`);
    set({ fontSize: size });
  },

  boxSelection: null,
  setBoxSelection: (sel) => set({ boxSelection: sel }),

  groupEditMode: null,
  setGroupEditMode: (id) => set({ groupEditMode: id }),

  pendingSelectNodeIds: null,
  setPendingSelectNodeIds: (ids) => set({ pendingSelectNodeIds: ids }),

  renamingNodeId: null,
  setRenamingNodeId: (id) => set({ renamingNodeId: id }),
}))

// ⚡ 独立脚本块：被安全平铺放置在 create 闭包的最外面，确保初始化完美响应
if (typeof document !== 'undefined') {
  const savedSize = localStorage.getItem('sc-font-size') || '14';
  const parsed = parseInt(savedSize, 10);
  const finalSize = isNaN(parsed) ? 14 : parsed;
  document.documentElement.style.setProperty('--font-size-base', `${finalSize}px`);
}