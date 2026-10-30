import { useCallback, useEffect, useMemo, useState, useRef } from 'react'
import ReactFlow, {
  Node,
  Background,
  useNodesState,
  useReactFlow,
  NodeProps,
} from 'reactflow'
import 'reactflow/dist/style.css'
import {
  Plus,
  Search,
  X,
  Pencil,
  Trash2,
  AlertTriangle,
  BookOpen,
  LayoutGrid,
  Network,
  ArrowRight,
  Clock,
  Database,
  Moon,
  Sun,
  Coffee,
  LogOut,
} from 'lucide-react'
import { api } from '../api'
import { useStore, Theme } from '../store'
import type { ProjectData } from '../types'
import WindowControls, { toggleMaximizeWindow } from './WindowControls'

// ── 极简项目标识色板（Figma / Miro 风格微型点缀色） ──
const PROJECT_ACCENT_COLORS = [
  '#3b82f6',
  '#8b5cf6',
  '#10b981',
  '#d97706',
  '#ec4899',
  '#06b6d4',
]

function getProjectAccent(id: string, index: number) {
  let hash = 0
  for (let i = 0; i < id.length; i++) {
    hash = (hash << 5) - hash + id.charCodeAt(i)
  }
  const idx = Math.abs(hash + index) % PROJECT_ACCENT_COLORS.length
  return PROJECT_ACCENT_COLORS[idx]
}

// ── 空间画布节点组件（Figma / Miro 极简画布卡片） ──
function ProjectNodeComponent({ id, data }: NodeProps) {
  const accentColor = getProjectAccent(id, 0)
  const totalNodes = data?.node_count ?? 0
  const docCount = data?.doc_count ?? 0
  const imageCount = data?.image_count ?? 0
  const chatCount = data?.chat_count ?? 0
  return (
    <div className="project-canvas-node">
      <div className="project-canvas-node-top">
        <span className="project-accent-dot" style={{ backgroundColor: accentColor }} />
        <span className="project-canvas-node-badge">WORKSPACE</span>
        <ArrowRight size={13} className="project-canvas-node-arrow" />
      </div>
      <div className="project-canvas-node-title">
        {data?.title || '未命名项目'}
      </div>
      <div className="project-canvas-node-meta">
        {data?.created_at && (
          <>
            <span>{new Date(data.created_at).toLocaleDateString('zh-CN')}</span>
            <span className="meta-dot">·</span>
          </>
        )}
        <div className="project-dot-stats">
          <span className="project-stat-chip" title={`总节点: ${totalNodes}`}>
            <span className="stat-dot total" />
            {totalNodes}
          </span>
          <span className="project-stat-chip" title={`文档节点: ${docCount}`}>
            <span className="stat-dot doc" />
            {docCount}
          </span>
          <span className="project-stat-chip" title={`图片节点: ${imageCount}`}>
            <span className="stat-dot image" />
            {imageCount}
          </span>
          <span className="project-stat-chip" title={`对话节点: ${chatCount}`}>
            <span className="stat-dot chat" />
            {chatCount}
          </span>
        </div>
      </div>
    </div>
  )
}

const projectListNodeTypes = {
  project: ProjectNodeComponent,
}

// 网格布局参数
const GRID_COLS = 4
const CELL_W = 260
const CELL_H = 180
const PAD_X = 60
const PAD_Y = 60

// ── 模态遮罩 ──
function ModalOverlay({ onClose, children }: { onClose: () => void; children: React.ReactNode }) {
  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 9999,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: 'rgba(0,0,0,0.6)',
        backdropFilter: 'blur(8px)',
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      {children}
    </div>
  )
}

// ── 新建项目弹窗 ──
function CreateDialog({
  open,
  onClose,
  onCreated,
}: {
  open: boolean
  onClose: () => void
  onCreated: (id: string, name: string) => void
}) {
  const [name, setName] = useState('新故事创作项目')
  const [creating, setCreating] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (open) {
      setName('新故事创作项目')
      setCreating(false)
      setTimeout(() => {
        inputRef.current?.focus()
        inputRef.current?.select()
      }, 50)
    }
  }, [open])

  if (!open) return null

  const handleCreate = async () => {
    const trimmed = name.trim()
    if (!trimmed) return
    setCreating(true)
    try {
      const project = await api.createProject(trimmed)
      onCreated(project.id, trimmed)
    } catch (err: any) {
      alert('创建项目失败: ' + (err?.message || '未知错误'))
    } finally {
      setCreating(false)
    }
  }

  return (
    <ModalOverlay onClose={onClose}>
      <div
        style={{
          width: '380px',
          backgroundColor: 'var(--surface-2)',
          border: '1px solid var(--border)',
          borderRadius: '14px',
          padding: '24px',
          boxShadow: '0 12px 40px var(--shadow)',
          color: 'var(--text)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '16px' }}>
          <div
            style={{
              width: '34px',
              height: '34px',
              borderRadius: '8px',
              background: 'linear-gradient(135deg, var(--accent), var(--accent-dim))',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: '#fff',
            }}
          >
            <BookOpen size={18} />
          </div>
          <div>
            <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 600 }}>新建故事创作项目</h3>
            <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
              支持章节写作、灵感讨论、人物设定网络
            </span>
          </div>
        </div>

        <input
          ref={inputRef}
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') handleCreate()
          }}
          style={{
            width: '100%',
            padding: '10px 14px',
            borderRadius: '8px',
            border: '1px solid var(--accent)',
            backgroundColor: 'var(--surface-3)',
            color: 'var(--text)',
            fontSize: '14px',
            outline: 'none',
            boxSizing: 'border-box',
            marginBottom: '20px',
          }}
          placeholder="例如：银河纪元录、悬疑短篇辑、世界观设定集"
        />

        <div style={{ display: 'flex', gap: '10px', justifyContent: 'flex-end' }}>
          <button
            onClick={onClose}
            disabled={creating}
            style={{
              padding: '8px 18px',
              backgroundColor: 'var(--surface-3)',
              border: '1px solid var(--border)',
              borderRadius: '7px',
              color: 'var(--text)',
              cursor: creating ? 'not-allowed' : 'pointer',
              fontSize: '13px',
            }}
          >
            取消
          </button>
          <button
            onClick={handleCreate}
            disabled={creating}
            style={{
              padding: '8px 20px',
              backgroundColor: 'var(--accent)',
              border: 'none',
              borderRadius: '7px',
              color: 'var(--text-on-accent)',
              cursor: creating ? 'not-allowed' : 'pointer',
              fontSize: '13px',
              fontWeight: 600,
            }}
          >
            {creating ? '创建中...' : '确认创建'}
          </button>
        </div>
      </div>
    </ModalOverlay>
  )
}

// ── 重命名弹窗 ──
function RenameDialog({
  open,
  projectId,
  currentName,
  onClose,
  onRenamed,
}: {
  open: boolean
  projectId: string
  currentName: string
  onClose: () => void
  onRenamed: () => void
}) {
  const [name, setName] = useState(currentName)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (open) {
      setName(currentName)
      setSaving(false)
      setError('')
      setTimeout(() => {
        inputRef.current?.focus()
        inputRef.current?.select()
      }, 50)
    }
  }, [open, currentName])

  if (!open) return null

  const handleSave = async () => {
    const trimmed = name.trim()
    if (!trimmed) {
      setError('项目名称不能为空')
      return
    }
    setSaving(true)
    setError('')
    try {
      await api.updateProject(projectId, { name: trimmed })
      onRenamed()
      onClose()
    } catch (err: any) {
      setError(err?.message || '重命名失败')
    } finally {
      setSaving(false)
    }
  }

  return (
    <ModalOverlay onClose={onClose}>
      <div
        style={{
          width: '360px',
          backgroundColor: 'var(--surface-2)',
          border: '1px solid var(--border)',
          borderRadius: '14px',
          padding: '24px',
          boxShadow: '0 12px 40px var(--shadow)',
          color: 'var(--text)',
        }}
      >
        <h3 style={{ margin: '0 0 16px 0', fontSize: '16px', fontWeight: 600 }}>重命名项目</h3>
        <input
          ref={inputRef}
          type="text"
          value={name}
          onChange={(e) => {
            setName(e.target.value)
            setError('')
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') handleSave()
          }}
          style={{
            width: '100%',
            padding: '10px 14px',
            borderRadius: '8px',
            border: `1px solid ${error ? 'var(--danger-light)' : 'var(--accent)'}`,
            backgroundColor: 'var(--surface-3)',
            color: 'var(--text)',
            fontSize: '14px',
            outline: 'none',
            boxSizing: 'border-box',
            marginBottom: error ? '6px' : '18px',
          }}
          placeholder="输入新项目名称"
        />
        {error && (
          <div
            style={{
              color: 'var(--danger-light)',
              fontSize: '12px',
              marginBottom: '12px',
              display: 'flex',
              alignItems: 'center',
              gap: '4px',
            }}
          >
            <AlertTriangle size={12} />
            {error}
          </div>
        )}
        <div style={{ display: 'flex', gap: '10px', justifyContent: 'flex-end' }}>
          <button
            onClick={onClose}
            disabled={saving}
            style={{
              padding: '8px 18px',
              backgroundColor: 'var(--surface-3)',
              border: '1px solid var(--border)',
              borderRadius: '7px',
              color: 'var(--text)',
              cursor: saving ? 'not-allowed' : 'pointer',
              fontSize: '13px',
            }}
          >
            取消
          </button>
          <button
            onClick={handleSave}
            disabled={saving}
            style={{
              padding: '8px 18px',
              backgroundColor: 'var(--accent)',
              border: 'none',
              borderRadius: '7px',
              color: 'var(--text-on-accent)',
              cursor: saving ? 'not-allowed' : 'pointer',
              fontSize: '13px',
              fontWeight: 600,
            }}
          >
            {saving ? '保存中...' : '确认'}
          </button>
        </div>
      </div>
    </ModalOverlay>
  )
}

// ── 确认删除弹窗 ──
function ConfirmDialog({
  open,
  projectName,
  onClose,
  onConfirm,
}: {
  open: boolean
  projectName: string
  onClose: () => void
  onConfirm: () => void
}) {
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (open) {
      setDeleting(false)
      setError('')
    }
  }, [open])

  if (!open) return null

  const handleConfirm = async () => {
    setDeleting(true)
    setError('')
    try {
      await onConfirm()
      onClose()
    } catch (err: any) {
      setError(err?.message || '删除失败')
    } finally {
      setDeleting(false)
    }
  }

  return (
    <ModalOverlay onClose={onClose}>
      <div
        style={{
          width: '380px',
          backgroundColor: 'var(--surface-2)',
          border: '1px solid var(--border)',
          borderRadius: '14px',
          padding: '24px',
          boxShadow: '0 12px 40px var(--shadow)',
          color: 'var(--text)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: '12px', marginBottom: '20px' }}>
          <div
            style={{
              width: '38px',
              height: '38px',
              borderRadius: '50%',
              backgroundColor: 'rgba(248,113,113,0.15)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}
          >
            <AlertTriangle size={20} color="var(--danger-light)" />
          </div>
          <div>
            <h3 style={{ margin: '0 0 6px 0', fontSize: '16px', fontWeight: 600 }}>删除创作项目</h3>
            <p style={{ margin: 0, fontSize: '13px', color: 'var(--text-muted)', lineHeight: 1.5 }}>
              确定要删除「<strong style={{ color: 'var(--text)' }}>{projectName}</strong>」吗？项目内所有节点、文档和对话都将被清除，此操作不可恢复。
            </p>
          </div>
        </div>
        {error && (
          <div
            style={{
              color: 'var(--danger-light)',
              fontSize: '12px',
              marginBottom: '12px',
              display: 'flex',
              alignItems: 'center',
              gap: '4px',
            }}
          >
            <AlertTriangle size={12} />
            {error}
          </div>
        )}
        <div style={{ display: 'flex', gap: '10px', justifyContent: 'flex-end' }}>
          <button
            onClick={onClose}
            disabled={deleting}
            style={{
              padding: '8px 18px',
              backgroundColor: 'var(--surface-3)',
              border: '1px solid var(--border)',
              borderRadius: '7px',
              color: 'var(--text)',
              cursor: deleting ? 'not-allowed' : 'pointer',
              fontSize: '13px',
            }}
          >
            取消
          </button>
          <button
            onClick={handleConfirm}
            disabled={deleting}
            style={{
              padding: '8px 18px',
              backgroundColor: 'var(--danger)',
              border: 'none',
              borderRadius: '7px',
              color: 'var(--text-on-accent)',
              cursor: deleting ? 'not-allowed' : 'pointer',
              fontSize: '13px',
              fontWeight: 600,
            }}
          >
            {deleting ? '删除中...' : '确认删除'}
          </button>
        </div>
      </div>
    </ModalOverlay>
  )
}

// ── 主组件 ──
export default function ProjectList() {
  const { setCurrentProject, logout, theme, setTheme } = useStore()
  const [nodes, setNodes, onNodesChange] = useNodesState([])
  const [loading, setLoading] = useState(true)
  const [searchText, setSearchText] = useState('')
  const [allProjects, setAllProjects] = useState<ProjectData[]>([])
  const [createOpen, setCreateOpen] = useState(false)
  const [viewMode, setViewMode] = useState<'grid' | 'canvas'>('grid')

  const searchInputRef = useRef<HTMLInputElement>(null)

  // 快捷键 Ctrl+K 或 / 快速聚焦搜索
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        searchInputRef.current?.focus()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [])

  // 右键菜单状态
  const [contextMenu, setContextMenu] = useState<{
    x: number
    y: number
    projectId: string
    projectName: string
  } | null>(null)

  // 重命名弹窗状态
  const [renameDialog, setRenameDialog] = useState<{
    open: boolean
    projectId: string
    currentName: string
  }>({ open: false, projectId: '', currentName: '' })

  // 确认删除弹窗状态
  const [confirmDialog, setConfirmDialog] = useState<{
    open: boolean
    projectId: string
    projectName: string
  }>({ open: false, projectId: '', projectName: '' })

  // 搜索过滤
  const filteredProjects = useMemo(() => {
    const list = Array.isArray(allProjects) ? allProjects : []
    if (!searchText.trim()) return list
    const q = searchText.trim().toLowerCase()
    return list.filter((p) => (p.name || '').toLowerCase().includes(q))
  }, [allProjects, searchText])

  const loadProjects = useCallback(async () => {
    try {
      setLoading(true)
      const projects = await api.getProjects()
      setAllProjects(Array.isArray(projects) ? projects : [])
    } catch (err) {
      console.error('[ProjectList] load error:', err)
      setAllProjects([])
    } finally {
      setLoading(false)
    }
  }, [])

  // 网格布局：按创建时间排列
  const computeGridPosition = useCallback((index: number) => {
    const col = index % GRID_COLS
    const row = Math.floor(index / GRID_COLS)
    return {
      x: PAD_X + col * CELL_W,
      y: PAD_Y + row * CELL_H,
    }
  }, [])

  // 生成 ReactFlow 节点
  useEffect(() => {
    const displayProjects = filteredProjects || []
    const rfNodes: Node[] = displayProjects.map((p: ProjectData, i: number) => ({
      id: p.id,
      type: 'project',
      position: computeGridPosition(i),
      data: {
        title: p.name || '未命名项目',
        created_at: p.created_at,
        node_count: p.node_count ?? 0,
        doc_count: p.doc_count ?? 0,
        image_count: p.image_count ?? 0,
        chat_count: p.chat_count ?? 0,
      },
      style: { width: 240, height: 116 },
    }))
    setNodes(rfNodes)
  }, [filteredProjects, computeGridPosition, setNodes])

  useEffect(() => {
    loadProjects()
  }, [loadProjects])

  // 进入项目
  const handleOpenProject = useCallback(
    (projectId: string, projectName: string) => {
      setCurrentProject(projectId, projectName)
    },
    [setCurrentProject]
  )

  const handleNodeClick = useCallback(
    (_: any, node: Node) => {
      if (node.type === 'project') {
        handleOpenProject(node.id, node.data?.title || '未命名项目')
      }
    },
    [handleOpenProject]
  )

  // 右键菜单
  const handleNodeContextMenu = useCallback((event: React.MouseEvent, node: Node) => {
    event.preventDefault()
    if (node.type !== 'project') return
    setContextMenu({
      x: event.clientX,
      y: event.clientY,
      projectId: node.id,
      projectName: node.data?.title || '未命名项目',
    })
  }, [])

  const handlePaneContextMenu = useCallback((event: React.MouseEvent) => {
    event.preventDefault()
    setContextMenu(null)
  }, [])

  const closeContextMenu = useCallback(() => {
    setContextMenu(null)
  }, [])

  useEffect(() => {
    if (!contextMenu) return
    const handler = () => setContextMenu(null)
    window.addEventListener('click', handler)
    return () => window.removeEventListener('click', handler)
  }, [contextMenu])

  const handleRename = useCallback(() => {
    if (!contextMenu) return
    setRenameDialog({
      open: true,
      projectId: contextMenu.projectId,
      currentName: contextMenu.projectName,
    })
    setContextMenu(null)
  }, [contextMenu])

  const handleDelete = useCallback(() => {
    if (!contextMenu) return
    setConfirmDialog({
      open: true,
      projectId: contextMenu.projectId,
      projectName: contextMenu.projectName,
    })
    setContextMenu(null)
  }, [contextMenu])

  const handleConfirmDelete = useCallback(async () => {
    await api.deleteProject(confirmDialog.projectId)
    loadProjects()
  }, [confirmDialog.projectId, loadProjects])

  const handleCreateProject = useCallback(() => {
    setCreateOpen(true)
  }, [])

  const handleCreated = useCallback(
    (id: string, name: string) => {
      setCreateOpen(false)
      setCurrentProject(id, name)
    },
    [setCurrentProject]
  )

  return (
    <div className="project-dashboard-wrap">
      {/* 弹窗 */}
      <CreateDialog open={createOpen} onClose={() => setCreateOpen(false)} onCreated={handleCreated} />
      <RenameDialog
        open={renameDialog.open}
        projectId={renameDialog.projectId}
        currentName={renameDialog.currentName}
        onClose={() => setRenameDialog({ open: false, projectId: '', currentName: '' })}
        onRenamed={loadProjects}
      />
      <ConfirmDialog
        open={confirmDialog.open}
        projectName={confirmDialog.projectName}
        onClose={() => setConfirmDialog({ open: false, projectId: '', projectName: '' })}
        onConfirm={handleConfirmDelete}
      />

      {/* 右键菜单 */}
      {contextMenu && (() => {
        const h = 90
        const w = 160
        const pad = 12
        let top = contextMenu.y + 4
        let left = contextMenu.x + 4
        if (top + h > window.innerHeight - pad) top = contextMenu.y - h - 4
        if (left + w > window.innerWidth - pad) left = contextMenu.x - w - 4
        top = Math.max(pad, Math.min(top, window.innerHeight - h - pad))
        left = Math.max(pad, Math.min(left, window.innerWidth - w - pad))

        return (
          <div
            style={{
              position: 'fixed',
              zIndex: 10000,
              left,
              top,
              backgroundColor: 'var(--surface-2)',
              border: '1px solid var(--border)',
              borderRadius: '10px',
              boxShadow: 'var(--shadow-lg)',
              minWidth: '160px',
              padding: '6px',
            }}
            onClick={(e) => e.stopPropagation()}
          >
          <button
            onClick={handleRename}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              width: '100%',
              padding: '8px 12px',
              border: 'none',
              borderRadius: '6px',
              background: 'none',
              color: 'var(--text)',
              cursor: 'pointer',
              fontSize: '13px',
              textAlign: 'left',
            }}
            onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = 'var(--surface-3)')}
            onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = 'transparent')}
          >
            <Pencil size={14} color="var(--text-muted)" />
            重命名
          </button>
          <button
            onClick={handleDelete}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              width: '100%',
              padding: '8px 12px',
              border: 'none',
              borderRadius: '6px',
              background: 'none',
              color: 'var(--danger-light)',
              cursor: 'pointer',
              fontSize: '13px',
              textAlign: 'left',
            }}
            onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = 'var(--surface-3)')}
            onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = 'transparent')}
          >
            <Trash2 size={14} color="var(--danger-light)" />
            删除项目
          </button>
        </div>
      ) })()}

      {/* ── 顶部导航栏 ── */}
      <header
        className="project-dashboard-header"
        onDoubleClick={(e) => {
          if (e.target === e.currentTarget) toggleMaximizeWindow()
        }}
      >
        <div className="dashboard-brand">
          <div className="brand-icon-box">
            <BookOpen size={18} />
          </div>
          <div className="brand-title-area">
            <span className="brand-text">Story Canvas</span>
            <span className="brand-subtext">故事与文字创作空间</span>
          </div>
        </div>

        {/* ── 中间：专属无遮挡窗口拖拽留白区（双击最大化/还原） ── */}
        <div
          className="toolbar-drag-spacer"
          onDoubleClick={toggleMaximizeWindow}
          title="按住此处拖动窗口 · 双击最大化或还原"
        >
          <div className="toolbar-drag-grip" />
        </div>

        {/* 右侧控制组 */}
        <div className="dashboard-header-right">
          {/* 视图切换 */}
          <div className="segmented-control" title="切换视图展示模式">
            <button
              className={`segmented-item ${viewMode === 'grid' ? 'active' : ''}`}
              onClick={() => setViewMode('grid')}
              title="网格视图"
            >
              <LayoutGrid size={13} />
              <span className="seg-label">网格</span>
            </button>
            <button
              className={`segmented-item ${viewMode === 'canvas' ? 'active' : ''}`}
              onClick={() => setViewMode('canvas')}
              title="画布视图"
            >
              <Network size={13} />
              <span className="seg-label">画布</span>
            </button>
          </div>

          {/* 主题切换 */}
          <div className="segmented-control theme-switcher">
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
              title="纯白模式"
            >
              <Sun size={13} />
            </button>
            <button
              className={`segmented-item ${theme === 'warm' ? 'active' : ''}`}
              onClick={() => setTheme('warm' as Theme)}
              title="暖色模式"
            >
              <Coffee size={13} />
            </button>
          </div>

          <button onClick={handleCreateProject} className="btn-primary-gradient" title="新建故事项目">
            <Plus size={15} />
            <span className="btn-label">新建项目</span>
          </button>

          <button
            onClick={logout}
            className="tool-btn-pill"
            style={{ padding: '6px 10px', color: 'var(--text-muted)' }}
            title="退出登录"
          >
            <LogOut size={14} />
            <span className="btn-label">退出登录</span>
          </button>

          {/* 桌面原生级窗口控制按钮（永久锁死最右端） */}
          <WindowControls />
        </div>
      </header>

      {/* ── 主体内容区域 ── */}
      {viewMode === 'grid' ? (
        <div className="dashboard-content-scroll">
          <div className="dashboard-subbar">
            <div className="dashboard-subbar-left">
              <div className="dashboard-subbar-title">
                <span>所有创作项目</span>
                <span className="dashboard-count-badge">
                  {filteredProjects.length}
                </span>
              </div>
              <div className="dashboard-tips">
                💡 提示：适用于小说、章节大纲、世界观与人物关系网等各类文字创作
              </div>
            </div>

            {/* 快速检索框（下移至副栏右侧，不再侵占顶部窗口拖拽区） */}
            <div className="dashboard-search-box">
              <Search
                size={14}
                color="var(--text-muted)"
                style={{
                  position: 'absolute',
                  left: '10px',
                  top: '50%',
                  transform: 'translateY(-50%)',
                  pointerEvents: 'none',
                }}
              />
              <input
                ref={searchInputRef}
                type="text"
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                placeholder="搜索故事项目… (Ctrl+K)"
                className="dashboard-search-input"
              />
              {searchText && (
                <button
                  onClick={() => setSearchText('')}
                  style={{
                    position: 'absolute',
                    right: '8px',
                    top: '50%',
                    transform: 'translateY(-50%)',
                    background: 'none',
                    border: 'none',
                    cursor: 'pointer',
                    padding: '2px',
                    display: 'flex',
                    alignItems: 'center',
                  }}
                >
                  <X size={13} color="var(--text-muted)" />
                </button>
              )}
            </div>
          </div>

          {loading ? (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                height: '300px',
                color: 'var(--text-muted)',
                fontSize: '14px',
              }}
            >
              正在读取项目数据...
            </div>
          ) : (
            <div className="project-grid">
              {/* 快速新建卡片 */}
              <div
                className="project-card-create"
                onClick={handleCreateProject}
                title="点击快速新建故事项目"
              >
                <div className="create-icon-ring">
                  <Plus size={18} />
                </div>
                <div className="project-create-title">新建创作画布</div>
                <div className="project-create-sub">空白故事空间 · 无限节点推演</div>
              </div>

              {/* 项目列表卡片（Figma / Miro 极简画布预览风） */}
              {filteredProjects.map((p, idx) => {
                const accentColor = getProjectAccent(p.id, idx)
                return (
                  <div
                    key={p.id}
                    className="project-card"
                    onClick={() => handleOpenProject(p.id, p.name || '未命名项目')}
                  >
                    {/* 顶部：微型无限画布缩略预览区 */}
                    <div className="project-card-canvas-thumb">
                      {/* 微缩节点示意（突出画布视觉） */}
                      <div className="mini-canvas-topology">
                        <div className="mini-node mini-node-a">
                          <span className="mini-node-dot" style={{ background: accentColor }} />
                          <span className="mini-node-line w-70" />
                          <span className="mini-node-line w-45" />
                        </div>
                        <svg className="mini-edge-svg" viewBox="0 0 48 28" fill="none">
                          <path
                            d="M 2 14 C 20 14, 28 6, 46 6"
                            stroke={accentColor}
                            strokeWidth="1.2"
                            strokeDasharray="2.5 2.5"
                            strokeOpacity="0.55"
                          />
                          <path
                            d="M 2 14 C 20 14, 28 22, 46 22"
                            stroke="currentColor"
                            strokeWidth="1.2"
                            strokeOpacity="0.22"
                          />
                        </svg>
                        <div className="mini-node-col">
                          <div className="mini-node mini-node-b">
                            <span className="mini-node-line w-80" />
                          </div>
                          <div className="mini-node mini-node-c">
                            <span className="mini-node-line w-60" />
                          </div>
                        </div>
                      </div>

                      {/* 右上角悬停快捷操作栏 */}
                      <div
                        className="project-card-hover-actions"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          className="card-hover-btn"
                          title="重命名项目"
                          onClick={() =>
                            setRenameDialog({
                              open: true,
                              projectId: p.id,
                              currentName: p.name || '',
                            })
                          }
                        >
                          <Pencil size={12} />
                        </button>
                        <button
                          className="card-hover-btn danger"
                          title="删除项目"
                          onClick={() =>
                            setConfirmDialog({
                              open: true,
                              projectId: p.id,
                              projectName: p.name || '',
                            })
                          }
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </div>

                    {/* 底部：高信息密度标题与元信息 */}
                    <div className="project-card-body">
                      <div className="project-card-title-row">
                        <span className="project-accent-dot" style={{ backgroundColor: accentColor }} />
                        <span className="project-card-title">{p.name || '未命名项目'}</span>
                        <ArrowRight size={14} className="project-card-enter-arrow" />
                      </div>
                      <div className="project-card-meta">
                        <span>
                          {p.created_at
                            ? new Date(p.created_at).toLocaleDateString('zh-CN', {
                                year: 'numeric',
                                month: '2-digit',
                                day: '2-digit',
                              })
                            : '刚刚创建'}
                        </span>
                        <span className="meta-dot">·</span>
                        <div className="project-dot-stats">
                          <span className="project-stat-chip" title={`总节点: ${p.node_count ?? 0}`}>
                            <span className="stat-dot total" />
                            {p.node_count ?? 0}
                          </span>
                          <span className="project-stat-chip" title={`文档节点: ${p.doc_count ?? 0}`}>
                            <span className="stat-dot doc" />
                            {p.doc_count ?? 0}
                          </span>
                          <span className="project-stat-chip" title={`图片节点: ${p.image_count ?? 0}`}>
                            <span className="stat-dot image" />
                            {p.image_count ?? 0}
                          </span>
                          <span className="project-stat-chip" title={`对话节点: ${p.chat_count ?? 0}`}>
                            <span className="stat-dot chat" />
                            {p.chat_count ?? 0}
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      ) : (
        <div style={{ flex: 1, position: 'relative' }}>
          {/* 画布模式下左上角悬浮快速检索框（不占用顶部窗口拖拽区） */}
          <div
            className="dashboard-search-box no-drag"
            style={{
              position: 'absolute',
              top: '16px',
              left: '20px',
              zIndex: 20,
              width: '280px',
              boxShadow: 'var(--shadow-md)',
              borderRadius: 'var(--radius)',
            }}
          >
            <Search
              size={14}
              color="var(--text-muted)"
              style={{
                position: 'absolute',
                left: '10px',
                top: '50%',
                transform: 'translateY(-50%)',
                pointerEvents: 'none',
              }}
            />
            <input
              ref={searchInputRef}
              type="text"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder="搜索故事项目… (Ctrl+K)"
              className="dashboard-search-input"
            />
            {searchText && (
              <button
                onClick={() => setSearchText('')}
                style={{
                  position: 'absolute',
                  right: '8px',
                  top: '50%',
                  transform: 'translateY(-50%)',
                  background: 'none',
                  border: 'none',
                  cursor: 'pointer',
                  padding: '2px',
                  display: 'flex',
                  alignItems: 'center',
                }}
              >
                <X size={13} color="var(--text-muted)" />
              </button>
            )}
          </div>

          <ReactFlow
            nodes={nodes}
            onNodesChange={onNodesChange}
            nodeTypes={projectListNodeTypes}
            onNodeClick={handleNodeClick}
            onNodeContextMenu={handleNodeContextMenu}
            onPaneContextMenu={handlePaneContextMenu}
            onPaneClick={closeContextMenu}
            panOnDrag={[1, 2]}
            selectionOnDrag={false}
            deleteKeyCode={null}
            zoomOnDoubleClick={false}
            minZoom={0.2}
            maxZoom={2.5}
            proOptions={{ hideAttribution: true }}
            fitView
            fitViewOptions={{ padding: 0.3, duration: 300 }}
            style={{ position: 'absolute', inset: 0 }}
          >
            <Background gap={24} size={1} color="var(--bg-pattern)" />
          </ReactFlow>
        </div>
      )}
    </div>
  )
}