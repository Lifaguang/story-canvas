import { useState, useRef, useCallback, useEffect } from 'react'
import { Download, Upload, LogOut, ArrowLeft } from 'lucide-react'
import { useStore, Theme } from '../store'
import { useReactFlow } from 'reactflow'
import { api } from '../api'
import type { CanvasNodeData } from '../types'
import ImportDialog from './ImportDialog'

export default function Toolbar() {
  const { toggleSettings, toggleSearch, refresh, theme, setTheme, isWindowMode, toggleWindowMode, fontSize, setFontSize, user, logout, setCurrentProject } = useStore()
  const { screenToFlowPosition } = useReactFlow()
  const fileRef = useRef<HTMLInputElement>(null)
  const importFileRef = useRef<HTMLInputElement>(null)
  const [importOpen, setImportOpen] = useState(false)

  // ── 自动收起 ──
  const [open, setOpen] = useState(false)
  const leaveTimer = useRef<ReturnType<typeof setTimeout>>()

  useEffect(() => () => clearTimeout(leaveTimer.current), [])

  const onEnter = useCallback(() => {
    clearTimeout(leaveTimer.current)
    setOpen(true)
  }, [])

  const onLeave = useCallback(() => {
    clearTimeout(leaveTimer.current)
    leaveTimer.current = setTimeout(() => setOpen(false), 500)
  }, [])

  // ── 创建节点 ──
  const createAtCenter = async (type: string) => {
    const pos = screenToFlowPosition({
      x: window.innerWidth / 2,
      y: window.innerHeight / 2,
    })
    const id = `${type}-${Date.now()}`
    const titles: Record<string, string> = {
      document: '新文档', chat: '新对话', group: '新分组',
    }
    const widths: Record<string, number> = { document: 250, chat: 250, group: 400 }
    const heights: Record<string, number> = { document: 100, chat: 100, group: 250 }
    const dataStr = type === 'group' ? JSON.stringify({ color: 'var(--group-default)', opacity: 0.12 }) : '{}'

    await api.createNode({
      id, type: type as CanvasNodeData['type'], x: pos.x, y: pos.y,
      width: widths[type], height: heights[type],
      title: titles[type], data: dataStr,
      collapsed: false, group_id: '',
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
      id, type: 'document', x: pos.x, y: pos.y,
      width: 250, height: 100, title: name, data: '{}',
      collapsed: false, group_id: '',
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

  const imageFileRef = useRef<HTMLInputElement>(null)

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
      <div
        className={`toolbar-wrap ${open ? 'open' : ''}`}
        onMouseEnter={onEnter}
        onMouseLeave={onLeave}
      >
        <div className="toolbar-trigger">
          <div className="toolbar-trigger-pip" />
        </div>
        <div className="toolbar">
          <div className="toolbar-left">
            <span className="toolbar-logo">Story Canvas</span>
          </div>
          <div className="toolbar-right">
            <button
              className="tool-btn"
              onClick={() => setCurrentProject(null)}
              title="返回项目列表"
            >
              <ArrowLeft size={14} style={{ marginRight: '4px', verticalAlign: 'middle' }} />
              项目列表
            </button>
            <button
              className={`tool-btn ${isWindowMode ? 'active' : ''}`}
              onClick={toggleWindowMode}
              title="切换节点打开方式"
            >
              {isWindowMode ? '窗口模式' : ' 侧栏模式'}
            </button>
            <button className="tool-btn" onClick={() => createAtCenter('document')}>新建文档</button>
            <button className="tool-btn" onClick={() => fileRef.current?.click()}>上传文档</button>
            <input ref={fileRef} type="file" accept=".txt,.md,.text" style={{ display: 'none' }} onChange={handleFileUpload} />
            <button className="tool-btn" onClick={() => createAtCenter('chat')}>新建对话</button>
            <button className="tool-btn" onClick={() => createAtCenter('group')}>新建分组</button>
            <button className="tool-btn" onClick={() => imageFileRef.current?.click()}>上传图片</button>
            <input ref={imageFileRef} type="file" accept="image/*" style={{ display: 'none' }} onChange={handleImageUpload} />
            <button className="tool-btn" onClick={toggleSearch}>搜索</button>
            <button className="tool-btn" onClick={toggleSettings}>设置</button>
            <button className="tool-btn" onClick={handleExportCanvas} title="导出画布">
              <Download size={14} style={{ marginRight: '4px', verticalAlign: 'middle' }} />
              导出
            </button>
            <button className="tool-btn" onClick={() => setImportOpen(true)} title="导入画布">
              <Upload size={14} style={{ marginRight: '4px', verticalAlign: 'middle' }} />
              导入
            </button>
            <select className="theme-select" value={theme} onChange={(e) => setTheme(e.target.value as Theme)}>
              <option value="dark">暗黑</option>
              <option value="light">纯白</option>
              <option value="warm">暖色</option>
            </select>

            <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', background: 'var(--surface-2)', border: '1px solid var(--border)', padding: '2px 6px', borderRadius: '4px', marginLeft: '8px' }}>
              <button className="tool-btn" style={{ padding: '2px 6px', background: 'transparent', color: 'var(--text)', border: 'none', minWidth: '20px', fontWeight: 'bold' }} onClick={() => setFontSize(Math.max(12, fontSize - 1))}>-</button>
              <span style={{ fontSize: '11px', fontFamily: 'var(--font-mono)', minWidth: '34px', textAlign: 'center', color: 'var(--accent)' }}>{fontSize}px</span>
              <button className="tool-btn" style={{ padding: '2px 6px', background: 'transparent', color: 'var(--text)', border: 'none', minWidth: '20px', fontWeight: 'bold' }} onClick={() => setFontSize(Math.min(24, fontSize + 1))}>+</button>
            </div>

            {user && (
              <button
                className="tool-btn"
                onClick={logout}
                title="退出登录"
                style={{ marginLeft: '8px', color: 'var(--text-muted)' }}
              >
                <LogOut size={14} style={{ marginRight: '4px', verticalAlign: 'middle' }} />
                {user.username}
              </button>
            )}
          </div>
        </div>
      </div>
    </>
  )
}
