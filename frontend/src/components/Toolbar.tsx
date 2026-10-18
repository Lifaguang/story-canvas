import { useState, useRef, useEffect } from 'react'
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
  Pin,
  PinOff,
  ChevronDown,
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
    settingsOpen,
    searchOpen,
    refresh,
    theme,
    setTheme,
    mode,
    setMode,
    isWindowMode,
    toggleWindowMode,
    toolbarAutoHide,
    toggleToolbarAutoHide,
    fontSize,
    setFontSize,
    user,
    logout,
    currentProjectTitle,
    setCurrentProject,
  } = useStore()

  const { screenToFlowPosition, setNodes } = useReactFlow()
  const fileRef = useRef<HTMLInputElement>(null)
  const imageFileRef = useRef<HTMLInputElement>(null)
  const [importOpen, setImportOpen] = useState(false)

  // ── 菜单栏自动隐藏与展开控制 ──
  const [isRevealed, setIsRevealed] = useState(!toolbarAutoHide)
  const hideTimerRef = useRef<any>(null)
  const isHoveredRef = useRef(false)

  // 当外部弹窗打开（设置/搜索/导入）或非自动隐藏模式时，锁定保持展开
  const isLockedOpen = !toolbarAutoHide || settingsOpen || searchOpen || importOpen

  const showToolbar = () => {
    isHoveredRef.current = true
    if (hideTimerRef.current) clearTimeout(hideTimerRef.current)
    setIsRevealed(true)
  }

  const hideToolbar = (delay = 280) => {
    isHoveredRef.current = false
    if (isLockedOpen) return
    if (hideTimerRef.current) clearTimeout(hideTimerRef.current)
    hideTimerRef.current = setTimeout(() => {
      if (!isHoveredRef.current && !settingsOpen && !searchOpen && !importOpen) {
        setIsRevealed(false)
      }
    }, delay)
  }

  useEffect(() => {
    if (!toolbarAutoHide) {
      setIsRevealed(true)
      return
    }

    // 开启自动隐藏时，初始给用户短暂展示 1.2 秒后平滑收起
    const initTimer = setTimeout(() => {
      if (!isHoveredRef.current && !settingsOpen && !searchOpen && !importOpen) {
        setIsRevealed(false)
      }
    }, 1200)

    const handleGlobalMouseMove = (e: MouseEvent) => {
      // 鼠标光标触碰屏幕最顶端（<= 16px）立即唤出菜单栏
      if (e.clientY <= 16) {
        if (hideTimerRef.current) clearTimeout(hideTimerRef.current)
        setIsRevealed(true)
      } else if (e.clientY > 64 && !isHoveredRef.current && !settingsOpen && !searchOpen && !importOpen) {
        if (!hideTimerRef.current) {
          hideTimerRef.current = setTimeout(() => {
            if (!isHoveredRef.current && !settingsOpen && !searchOpen && !importOpen) {
              setIsRevealed(false)
            }
          }, 280)
        }
      }
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable || target.closest('input, textarea, [contenteditable="true"]'))) {
        return
      }
      // 快捷键 Ctrl+H 快速切换菜单栏自动隐藏/固定锁定
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'h' && !e.shiftKey) {
        e.preventDefault()
        toggleToolbarAutoHide()
      }
    }

    window.addEventListener('mousemove', handleGlobalMouseMove)
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      clearTimeout(initTimer)
      if (hideTimerRef.current) clearTimeout(hideTimerRef.current)
      window.removeEventListener('mousemove', handleGlobalMouseMove)
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [toolbarAutoHide, settingsOpen, searchOpen, importOpen, toggleToolbarAutoHide])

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

    // 1. 获取图片真实自然尺寸
    let naturalWidth = 320
    let naturalHeight = 240
    try {
      const img = new Image()
      const objUrl = URL.createObjectURL(file)
      await new Promise((resolve) => {
        img.onload = resolve
        img.onerror = resolve
        img.src = objUrl
      })
      URL.revokeObjectURL(objUrl)
      if (img.naturalWidth && img.naturalHeight) {
        naturalWidth = img.naturalWidth
        naturalHeight = img.naturalHeight
      }
    } catch {}

    const ratio = naturalWidth / naturalHeight
    const targetWidth = 320
    const targetHeight = Math.round(targetWidth / ratio)

    const pos = screenToFlowPosition({
      x: window.innerWidth / 2,
      y: window.innerHeight / 2,
    })

    // 2. 优先通过后端文件流上传（资产落地存盘 + 512px 缩略图同步落盘）
    try {
      const formData = new FormData()
      formData.append('file', file)
      formData.append('x', pos.x.toString())
      formData.append('y', pos.y.toString())
      formData.append('width', targetWidth.toString())
      formData.append('height', targetHeight.toString())
      formData.append('type', 'image')
      formData.append('title', autoTitle)

      const newNode = await api.uploadAndCreateNode(formData)
      if (newNode) {
        const parsedData = typeof newNode.data === 'string' ? JSON.parse(newNode.data || '{}') : (newNode.data || {})
        setNodes((nds) => nds.concat({
          id: newNode.id,
          type: newNode.type,
          position: { x: newNode.x, y: newNode.y },
          data: {
            ...parsedData,
            title: newNode.title,
            collapsed: false,
            group_id: '',
          },
          style: {
            width: targetWidth,
            height: targetHeight,
          },
        }))
        e.target.value = ''
        return
      }
    } catch (err) {
      console.warn('[Toolbar] 后端上传失败，回退到 Base64 创建:', err)
    }

    // 3. Fallback: Base64 存储
    const reader = new FileReader()
    reader.onload = async (ev) => {
      const b64 = ev.target?.result as string
      const id = `image-${Date.now()}`
      setNodes((nds) => nds.concat({
        id,
        type: 'image',
        position: { x: pos.x, y: pos.y },
        data: {
          base64: b64,
          title: autoTitle,
          collapsed: false,
          group_id: '',
        },
        style: {
          width: targetWidth,
          height: targetHeight,
        },
      }))
      await api.createNode({
        id,
        type: 'image',
        x: pos.x,
        y: pos.y,
        width: targetWidth,
        height: targetHeight,
        title: autoTitle,
        data: JSON.stringify({ base64: b64 }),
        collapsed: false,
        group_id: '',
      }).catch((err) => console.error('[Toolbar] 创建图片节点失败:', err))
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

      {/* 顶部感应触发区（当自动隐藏生效且已收起时） */}
      {toolbarAutoHide && (
        <div
          className="toolbar-hover-sensor"
          onMouseEnter={showToolbar}
        />
      )}

      {/* 极简折叠微型指示器（悬停或点击即刻唤出） */}
      {toolbarAutoHide && !isRevealed && !isLockedOpen && (
        <div
          className="toolbar-peek-pill"
          onMouseEnter={showToolbar}
          onClick={showToolbar}
          title="菜单栏已自动折叠，悬停或点击展开 (快捷键 Ctrl+H)"
        >
          <ChevronDown size={13} strokeWidth={2.4} />
        </div>
      )}

      <header
        className={`toolbar-topbar ${toolbarAutoHide ? 'auto-hide-mode' : ''} ${
          isRevealed || isLockedOpen ? 'revealed' : 'collapsed'
        }`}
        onMouseEnter={showToolbar}
        onMouseLeave={() => hideToolbar(280)}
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

          {/* 菜单栏自动隐藏 / 锁定固定切换 */}
          <button
            className={`icon-tool-btn ${toolbarAutoHide ? 'active' : ''}`}
            onClick={() => {
              toggleToolbarAutoHide()
              showToolbar()
            }}
            title={
              toolbarAutoHide
                ? '菜单栏当前为【自动隐藏】模式，点击锁定固定 (快捷键 Ctrl+H)'
                : '菜单栏当前为【固定】模式，点击开启自动隐藏 (快捷键 Ctrl+H)'
            }
            style={
              toolbarAutoHide
                ? {
                    color: 'var(--accent)',
                    backgroundColor: 'rgba(200, 155, 94, 0.16)',
                    borderColor: 'var(--accent)',
                  }
                : undefined
            }
          >
            {toolbarAutoHide ? <PinOff size={15} /> : <Pin size={15} />}
          </button>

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
