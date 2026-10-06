import { useState, useRef } from 'react'
import {
  Download,
  Upload,
  LogOut,
  ArrowLeft,
  FileText,
  MessageSquare,
  Layers,
  Image as ImageIcon,
  UploadCloud,
  Search,
  Settings,
  Hand,
  MousePointer,
  PanelRight,
  AppWindow,
  BookOpen,
  Sun,
  Moon,
  Coffee,
} from 'lucide-react'
import { useStore, Theme } from '../store'
import { useReactFlow } from 'reactflow'
import { api } from '../api'
import type { CanvasNodeData } from '../types'
import ImportDialog from './ImportDialog'
import WindowControls, { toggleMaximizeWindow } from './WindowControls'

export default function Toolbar() {
  const {
    toggleSettings,
    toggleSearch,
    refresh,
    theme,
    setTheme,
    mode,
    setMode,
    isWindowMode,
    toggleWindowMode,
    fontSize,
    setFontSize,
    user,
    logout,
    currentProjectTitle,
    setCurrentProject,
  } = useStore()

  const { screenToFlowPosition } = useReactFlow()
  const fileRef = useRef<HTMLInputElement>(null)
  const imageFileRef = useRef<HTMLInputElement>(null)
  const [importOpen, setImportOpen] = useState(false)

  // ── 创建节点 ──
  const createAtCenter = async (type: string) => {
    const pos = screenToFlowPosition({
      x: window.innerWidth / 2,
      y: window.innerHeight / 2,
    })
    const id = `${type}-${Date.now()}`
    const titles: Record<string, string> = {
      document: '新文档',
      chat: '新对话',
      group: '新分组',
    }
    const widths: Record<string, number> = { document: 250, chat: 250, group: 400 }
    const heights: Record<string, number> = { document: 100, chat: 100, group: 250 }
    const dataStr = type === 'group' ? JSON.stringify({ color: 'var(--group-default)', opacity: 0.12 }) : '{}'

    await api.createNode({
      id,
      type: type as CanvasNodeData['type'],
      x: pos.x,
      y: pos.y,
      width: widths[type],
      height: heights[type],
      title: titles[type],
      data: dataStr,
      collapsed: false,
      group_id: '',
    })
    refresh()
  }

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    const text = await file.text()
    const name = file.name.replace(/\.\w+$/, '')
    const pos = screenToFlowPosition({
      x: window.innerWidth / 2,
      y: window.innerHeight / 2,
    })
    const id = `document-${Date.now()}`
    await api.createNode({
      id,
      type: 'document',
      x: pos.x,
      y: pos.y,
      width: 250,
      height: 100,
      title: name,
      data: '{}',
      collapsed: false,
      group_id: '',
    })
    const doc = await api.getDoc(id)
    if (doc) {
      await api.updateDoc(doc.id, { title: name, content: text })
    } else {
      await api.createDoc({ node_id: id, title: name, content: text, html: '' })
    }
    refresh()
    e.target.value = ''
  }

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    const autoTitle = file.name.replace(/\.[^/.]+$/, '')
    const reader = new FileReader()
    reader.onload = async (ev) => {
      const b64 = ev.target?.result as string
      const pos = screenToFlowPosition({
        x: window.innerWidth / 2,
        y: window.innerHeight / 2,
      })
      const id = `image-${Date.now()}`
      await api.createNode({
        id,
        type: 'image',
        x: pos.x,
        y: pos.y,
        width: 320,
        height: 240,
        title: autoTitle,
        data: JSON.stringify({ base64: b64 }),
        collapsed: false,
        group_id: '',
      })
      refresh()
    }
    reader.readAsDataURL(file)
    e.target.value = ''
  }

  const handleExportCanvas = async () => {
    try {
      const data = await api.exportCanvas()
      const json = JSON.stringify(data, null, 2)
      const blob = new Blob([json], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      const dateStr = new Date().toISOString().slice(0, 10)
      a.download = `story-canvas-${dateStr}.json`
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      URL.revokeObjectURL(url)
    } catch (err) {
      console.error('导出失败:', err)
    }
  }

  return (
    <>
      <ImportDialog isOpen={importOpen} onClose={() => setImportOpen(false)} />
      <header
        className="toolbar-topbar"
        onDoubleClick={(e) => {
          if (e.target === e.currentTarget) toggleMaximizeWindow()
        }}
      >
        {/* ── 左侧：项目导航与模式切换 ── */}
        <div className="toolbar-left-group">
          <button
            className="tool-btn-pill secondary"
            onClick={() => setCurrentProject(null)}
            title="返回项目列表"
          >
            <ArrowLeft size={14} />
            <span>项目列表</span>
          </button>

          <div className="project-badge" title="当前创作项目">
            <BookOpen size={14} className="project-badge-icon" />
            <span className="project-badge-title">
              {currentProjectTitle || '创作白板'}
            </span>
          </div>

          <div className="segmented-control" title="画布交互模式">
            <button
              className={`segmented-item ${mode === 'pan' ? 'active' : ''}`}
              onClick={() => setMode('pan')}
              title="平移画布 (空格 / 拖拽)"
            >
              <Hand size={13} />
              <span>平移</span>
            </button>
            <button
              className={`segmented-item ${mode === 'select' ? 'active' : ''}`}
              onClick={() => setMode('select')}
              title="框选节点 (拖拽拉框)"
            >
              <MousePointer size={13} />
              <span>框选</span>
            </button>
          </div>

          <div className="segmented-control" title="编辑器展示形式">
            <button
              className={`segmented-item ${!isWindowMode ? 'active' : ''}`}
              onClick={() => isWindowMode && toggleWindowMode()}
              title="右侧侧栏编辑"
            >
              <PanelRight size={13} />
              <span>侧栏</span>
            </button>
            <button
              className={`segmented-item ${isWindowMode ? 'active' : ''}`}
              onClick={() => !isWindowMode && toggleWindowMode()}
              title="多窗口浮动编辑"
            >
              <AppWindow size={13} />
              <span>多窗口</span>
            </button>
          </div>
        </div>

        {/* ── 中间：核心创作停靠坞 (Dock) ── */}
        <div className="toolbar-center-dock">
          <button
            className="dock-item doc"
            onClick={() => createAtCenter('document')}
            title="新建故事章节 / 设定文档"
          >
            <FileText size={15} />
            <span>文档</span>
          </button>

          <button
            className="dock-item chat"
            onClick={() => createAtCenter('chat')}
            title="新建灵感对话 / 设定讨论"
          >
            <MessageSquare size={15} />
            <span>对话</span>
          </button>

          <button
            className="dock-item group"
            onClick={() => createAtCenter('group')}
            title="新建容器分组 (框选归纳节点)"
          >
            <Layers size={15} />
            <span>分组</span>
          </button>

          <button
            className="dock-item image"
            onClick={() => imageFileRef.current?.click()}
            title="上传并插入参考图 / 角色图"
          >
            <ImageIcon size={15} />
            <span>图片</span>
          </button>
          <input
            ref={imageFileRef}
            type="file"
            accept="image/*"
            style={{ display: 'none' }}
            onChange={handleImageUpload}
          />

          <button
            className="dock-item upload"
            onClick={() => fileRef.current?.click()}
            title="导入现本文档 (.txt / .md)"
          >
            <UploadCloud size={15} />
            <span>上传文本</span>
          </button>
          <input
            ref={fileRef}
            type="file"
            accept=".txt,.md,.text"
            style={{ display: 'none' }}
            onChange={handleFileUpload}
          />
        </div>

        {/* ── 右侧：全局工具与外观定制 ── */}
        <div className="toolbar-right-group">
          <button
            className="icon-tool-btn"
            onClick={toggleSearch}
            title="快速搜索节点与内容 (Ctrl+F)"
          >
            <Search size={15} />
          </button>

          <button
            className="icon-tool-btn"
            onClick={toggleSettings}
            title="项目与 AI 模型设置"
          >
            <Settings size={15} />
          </button>

          <button
            className="icon-tool-btn"
            onClick={handleExportCanvas}
            title="导出整板数据 (JSON)"
          >
            <Download size={15} />
          </button>

          <button
            className="icon-tool-btn"
            onClick={() => setImportOpen(true)}
            title="导入整板数据"
          >
            <Upload size={15} />
          </button>

          {/* 主题切换胶囊 */}
          <div className="segmented-control theme-switcher" title="切换视觉主题">
            <button
              className={`segmented-item ${theme === 'dark' ? 'active' : ''}`}
              onClick={() => setTheme('dark' as Theme)}
              title="暗黑模式"
            >
              <Moon size={13} />
            </button>
            <button
              className={`segmented-item ${theme === 'light' ? 'active' : ''}`}
              onClick={() => setTheme('light' as Theme)}
              title="纯白明亮模式"
            >
              <Sun size={13} />
            </button>
            <button
              className={`segmented-item ${theme === 'warm' ? 'active' : ''}`}
              onClick={() => setTheme('warm' as Theme)}
              title="羊皮纸暖色模式"
            >
              <Coffee size={13} />
            </button>
          </div>

          {/* 全局字号微调 */}
          <div className="font-size-stepper" title="调整编辑器全局字号">
            <button
              className="font-step-btn"
              onClick={() => setFontSize(Math.max(12, fontSize - 1))}
              title="减小字号"
            >
              -
            </button>
            <span className="font-step-val">{fontSize}px</span>
            <button
              className="font-step-btn"
              onClick={() => setFontSize(Math.min(24, fontSize + 1))}
              title="增大字号"
            >
              +
            </button>
          </div>

          {/* 用户与登出 */}
          {user && (
            <button
              className="user-pill-btn"
              onClick={logout}
              title={`已登录用户：${user.username}，点击退出登录`}
            >
              <span className="user-avatar">{user.username.slice(0, 1).toUpperCase()}</span>
              <span className="user-name">{user.username}</span>
              <LogOut size={13} className="logout-icon" />
            </button>
          )}

          {/* 桌面原生级窗口控制按钮 */}
          <WindowControls />
        </div>
      </header>
    </>
  )
}
