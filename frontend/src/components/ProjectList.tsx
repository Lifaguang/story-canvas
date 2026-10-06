import { useCallback, useEffect, useMemo, useState, useRef } from 'react'
import ReactFlow, {
  Node,
  Background,
  useNodesState,
  useReactFlow,
  NodeProps,
} from 'reactflow'
import 'reactflow/dist/style.css'
import { Plus, Search, X, Pencil, Trash2, AlertTriangle } from 'lucide-react'
import { api } from '../api'
import { useStore } from '../store'
import type { ProjectData } from '../types'

// ── 项目节点（纯文字，无图标） ──

function ProjectNodeComponent({ id, data }: NodeProps) {
  return (
    <div
      style={{
        backgroundColor: 'var(--surface-2)',
        border: '2px solid var(--border)',
        borderRadius: '12px',
        padding: '20px 28px',
        cursor: 'pointer',
        textAlign: 'center',
        minWidth: '140px',
        transition: 'border-color 0.2s, box-shadow 0.2s',
        boxShadow: '0 4px 16px var(--shadow)',
      }}
      onMouseEnter={(e) => {
        e.currentTarget.style.borderColor = 'var(--accent)'
        e.currentTarget.style.boxShadow = '0 6px 24px var(--shadow)'
      }}
      onMouseLeave={(e) => {
        e.currentTarget.style.borderColor = 'var(--border)'
        e.currentTarget.style.boxShadow = '0 4px 16px var(--shadow)'
      }}
    >
      <div style={{
        fontSize: '15px',
        fontWeight: 600,
        color: 'var(--text)',
        wordBreak: 'break-word',
        maxWidth: '160px',
      }}>
        {data?.title || '未命名项目'}
      </div>
      {data?.created_at && (
        <div style={{
          fontSize: '11px',
          color: 'var(--text-muted)',
          marginTop: '6px',
        }}>
          {new Date(data.created_at).toLocaleDateString('zh-CN')}
        </div>
      )}
    </div>
  )
}

// ── ReactFlow 自定义节点类型 ──

const projectListNodeTypes = {
  project: ProjectNodeComponent,
}

// 网格布局参数
const GRID_COLS = 4
const CELL_W = 220
const CELL_H = 160
const PAD_X = 40
const PAD_Y = 40

// ── 模态弹窗遮罩通用组件 ──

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
        backgroundColor: 'rgba(0,0,0,0.5)',
        backdropFilter: 'blur(4px)',
      }}
      onClick={(e) => { if (e.target === e.currentTarget) onClose() }}
    >
      {children}
    </div>
  )
}

// ── 自定义新建项目弹窗 ──

function CreateDialog({ open, onClose, onCreated }: {
  open: boolean
  onClose: () => void
  onCreated: (id: string) => void
}) {
  const [name, setName] = useState('新项目')
  const [creating, setCreating] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (open) {
      setName('新项目')
      setCreating(false)
      setTimeout(() => inputRef.current?.focus(), 50)
    }
  }, [open])

  if (!open) return null

  const handleCreate = async () => {
    const trimmed = name.trim()
    if (!trimmed) return
    setCreating(true)
    try {
      const project = await api.createProject(trimmed)
      onCreated(project.id)
    } catch (err: any) {
      alert('创建项目失败: ' + (err?.message || '未知错误'))
    } finally {
      setCreating(false)
    }
  }

  return (
    <ModalOverlay onClose={onClose}>
      <div style={{
        width: '360px',
        backgroundColor: 'var(--surface-2)',
        border: '1px solid var(--border)',
        borderRadius: '12px',
        padding: '24px',
        boxShadow: '0 8px 32px var(--shadow)',
        color: 'var(--text)',
      }}>
        <h3 style={{ margin: '0 0 16px 0', fontSize: '16px', fontWeight: 600 }}>
          新建项目
        </h3>
        <input
          ref={inputRef}
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') handleCreate() }}
          style={{
            width: '100%',
            padding: '8px 12px',
            borderRadius: '6px',
            border: '1px solid var(--accent)',
            backgroundColor: 'var(--surface-3)',
            color: 'var(--text)',
            fontSize: '14px',
            outline: 'none',
            boxSizing: 'border-box',
            marginBottom: '16px',
          }}
          placeholder="输入项目名称"
        />
        <div style={{ display: 'flex', gap: '10px', justifyContent: 'flex-end' }}>
          <button
            onClick={onClose}
            disabled={creating}
            style={{
              padding: '8px 18px',
              backgroundColor: 'var(--surface-3)',
              border: '1px solid var(--border)',
              borderRadius: '6px',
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
              padding: '8px 18px',
              backgroundColor: creating ? 'var(--surface-3)' : 'var(--accent)',
              border: 'none',
              borderRadius: '6px',
              color: creating ? 'var(--text-muted)' : 'var(--text-on-accent)',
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

function RenameDialog({ open, projectId, currentName, onClose, onRenamed }: {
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
      <div style={{
        width: '360px',
        backgroundColor: 'var(--surface-2)',
        border: '1px solid var(--border)',
        borderRadius: '12px',
        padding: '24px',
        boxShadow: '0 8px 32px var(--shadow)',
        color: 'var(--text)',
      }}>
        <h3 style={{ margin: '0 0 16px 0', fontSize: '16px', fontWeight: 600 }}>
          重命名项目
        </h3>
        <input
          ref={inputRef}
          type="text"
          value={name}
          onChange={(e) => { setName(e.target.value); setError('') }}
          onKeyDown={(e) => { if (e.key === 'Enter') handleSave() }}
          style={{
            width: '100%',
            padding: '8px 12px',
            borderRadius: '6px',
            border: `1px solid ${error ? 'var(--danger-light)' : 'var(--accent)'}`,
            backgroundColor: 'var(--surface-3)',
            color: 'var(--text)',
            fontSize: '14px',
            outline: 'none',
            boxSizing: 'border-box',
            marginBottom: error ? '6px' : '16px',
          }}
          placeholder="输入新名称"
        />
        {error && (
          <div style={{
            color: 'var(--danger-light)',
            fontSize: '12px',
            marginBottom: '12px',
            display: 'flex',
            alignItems: 'center',
            gap: '4px',
          }}>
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
              borderRadius: '6px',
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
              backgroundColor: saving ? 'var(--surface-3)' : 'var(--accent)',
              border: 'none',
              borderRadius: '6px',
              color: saving ? 'var(--text-muted)' : 'var(--text-on-accent)',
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

function ConfirmDialog({ open, projectName, onClose, onConfirm }: {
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
      <div style={{
        width: '380px',
        backgroundColor: 'var(--surface-2)',
        border: '1px solid var(--border)',
        borderRadius: '12px',
        padding: '24px',
        boxShadow: '0 8px 32px var(--shadow)',
        color: 'var(--text)',
      }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: '12px', marginBottom: '20px' }}>
          <div style={{
            width: '36px',
            height: '36px',
            borderRadius: '50%',
            backgroundColor: 'rgba(248,113,113,0.15)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0,
          }}>
            <AlertTriangle size={18} color="var(--danger-light)" />
          </div>
          <div>
            <h3 style={{ margin: '0 0 6px 0', fontSize: '16px', fontWeight: 600 }}>
              删除项目
            </h3>
            <p style={{ margin: 0, fontSize: '13px', color: 'var(--text-muted)', lineHeight: 1.5 }}>
              确定要删除项目「<strong style={{ color: 'var(--text)' }}>{projectName}</strong>」吗？此操作不可恢复。
            </p>
          </div>
        </div>
        {error && (
          <div style={{
            color: 'var(--danger-light)',
            fontSize: '12px',
            marginBottom: '12px',
            display: 'flex',
            alignItems: 'center',
            gap: '4px',
          }}>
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
              borderRadius: '6px',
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
              backgroundColor: deleting ? 'var(--danger)' : 'var(--danger)',
              border: 'none',
              borderRadius: '6px',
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
  const { setCurrentProject, logout } = useStore()
  const [nodes, setNodes, onNodesChange] = useNodesState([])
  const { fitView } = useReactFlow()
  const [loading, setLoading] = useState(true)
  const [searchText, setSearchText] = useState('')
  const [allProjects, setAllProjects] = useState<ProjectData[]>([])
  const [createOpen, setCreateOpen] = useState(false)
  const [contextMenu, setContextMenu] = useState<{
    x: number; y: number; projectId: string; projectName: string
  } | null>(null)

  // 重命名弹窗状态
  const [renameDialog, setRenameDialog] = useState<{
    open: boolean; projectId: string; currentName: string
  }>({ open: false, projectId: '', currentName: '' })

  // 确认删除弹窗状态
  const [confirmDialog, setConfirmDialog] = useState<{
    open: boolean; projectId: string; projectName: string
  }>({ open: false, projectId: '', projectName: '' })

  // 搜索过滤
  const filteredProjects = useMemo(() => {
    const list = Array.isArray(allProjects) ? allProjects : []
    if (!searchText.trim()) return list
    const q = searchText.trim().toLowerCase()
    return list.filter((p) =>
      (p.name || '').toLowerCase().includes(q)
    )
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

  // 从 allProjects + searchText 生成 ReactFlow nodes（网格布局）
  useEffect(() => {
    const validAll = Array.isArray(allProjects) ? allProjects : []
    const displayProjects = searchText.trim()
      ? filteredProjects
      : validAll

    const rfNodes: Node[] = (displayProjects || []).map((p: ProjectData, i: number) => ({
      id: p.id,
      type: 'project',
      position: computeGridPosition(i),
      data: { title: p.name || '未命名项目', created_at: p.created_at },
      style: { width: 180, height: 100 },
    }))

    setNodes(rfNodes)
  }, [allProjects, filteredProjects, searchText, computeGridPosition, setNodes])

  useEffect(() => {
    loadProjects()
  }, [loadProjects])

  // 双击项目节点 → 进入画布
  const handleNodeDoubleClick = useCallback((_: any, node: Node) => {
    if (node.type === 'project') {
      setCurrentProject(node.id)
    }
  }, [setCurrentProject])

  // 单击项目节点也可进入
  const handleProjectClick = useCallback((_: any, node: Node) => {
    if (node.type === 'project') {
      setCurrentProject(node.id)
    }
  }, [setCurrentProject])

  // 右键菜单：禁用浏览器默认菜单，弹出自定义菜单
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

  // 画布空白区域也禁用浏览器右键
  const handlePaneContextMenu = useCallback((event: React.MouseEvent) => {
    event.preventDefault()
    setContextMenu(null)
  }, [])

  // 关闭右键菜单
  const closeContextMenu = useCallback(() => {
    setContextMenu(null)
  }, [])

  // 点击画布其他地方关闭菜单
  useEffect(() => {
    if (!contextMenu) return
    const handler = () => setContextMenu(null)
    window.addEventListener('click', handler)
    return () => window.removeEventListener('click', handler)
  }, [contextMenu])

  // 重命名 → 打开自定义弹窗
  const handleRename = useCallback(() => {
    if (!contextMenu) return
    setRenameDialog({
      open: true,
      projectId: contextMenu.projectId,
      currentName: contextMenu.projectName,
    })
    setContextMenu(null)
  }, [contextMenu])

  // 重命名成功后的回调
  const handleRenamed = useCallback(() => {
    loadProjects()
  }, [loadProjects])

  // 删除 → 打开自定义确认弹窗
  const handleDelete = useCallback(() => {
    if (!contextMenu) return
    setConfirmDialog({
      open: true,
      projectId: contextMenu.projectId,
      projectName: contextMenu.projectName,
    })
    setContextMenu(null)
  }, [contextMenu])

  // 确认删除
  const handleConfirmDelete = useCallback(async () => {
    await api.deleteProject(confirmDialog.projectId)
    loadProjects()
  }, [confirmDialog.projectId, loadProjects])

  // 新建项目
  const handleCreateProject = useCallback(() => {
    setCreateOpen(true)
  }, [])

  const handleCreated = useCallback((id: string) => {
    setCreateOpen(false)
    setCurrentProject(id)
  }, [setCurrentProject])

  return (
    <div style={{ width: '100vw', height: '100vh', display: 'flex', flexDirection: 'column', backgroundColor: 'var(--bg)', overflow: 'hidden' }}>
      
      {/* 自定义新建项目弹窗 */}
      <CreateDialog open={createOpen} onClose={() => setCreateOpen(false)} onCreated={handleCreated} />

      {/* 重命名弹窗 */}
      <RenameDialog
        open={renameDialog.open}
        projectId={renameDialog.projectId}
        currentName={renameDialog.currentName}
        onClose={() => setRenameDialog({ open: false, projectId: '', currentName: '' })}
        onRenamed={handleRenamed}
      />

      {/* 确认删除弹窗 */}
      <ConfirmDialog
        open={confirmDialog.open}
        projectName={confirmDialog.projectName}
        onClose={() => setConfirmDialog({ open: false, projectId: '', projectName: '' })}
        onConfirm={handleConfirmDelete}
      />

      {/* 右键菜单 */}
      {contextMenu && (
        <div
          style={{
            position: 'fixed',
            zIndex: 10000,
            left: contextMenu.x,
            top: contextMenu.y,
            backgroundColor: 'var(--surface-2)',
            border: '1px solid var(--border)',
            borderRadius: '8px',
            boxShadow: '0 4px 20px var(--shadow)',
            minWidth: '160px',
            padding: '6px 0',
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
              padding: '8px 16px',
              border: 'none',
              background: 'none',
              color: 'var(--text)',
              cursor: 'pointer',
              fontSize: '13px',
              textAlign: 'left',
            }}
            onMouseEnter={(e) => e.currentTarget.style.backgroundColor = 'var(--surface-3)'}
            onMouseLeave={(e) => e.currentTarget.style.backgroundColor = 'transparent'}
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
              padding: '8px 16px',
              border: 'none',
              background: 'none',
              color: 'var(--danger-light)',
              cursor: 'pointer',
              fontSize: '13px',
              textAlign: 'left',
            }}
            onMouseEnter={(e) => e.currentTarget.style.backgroundColor = 'var(--surface-3)'}
            onMouseLeave={(e) => e.currentTarget.style.backgroundColor = 'transparent'}
          >
            <Trash2 size={14} color="var(--danger-light)" />
            删除项目
          </button>
        </div>
      )}

      {/* 顶部栏 */}
      <div style={{
        flex: '0 0 64px',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        padding: '0 24px',
        backgroundColor: 'var(--surface-2)',
        borderBottom: '1px solid var(--border)',
        gap: '16px',
      }}>
        <div style={{
          fontSize: '18px',
          fontWeight: 700,
          color: 'var(--text)',
          whiteSpace: 'nowrap',
        }}>
          Story Canvas — 项目列表
        </div>

        {/* 搜索框 */}
        <div style={{
          flex: 1,
          maxWidth: '360px',
          position: 'relative',
        }}>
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
            type="text"
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            placeholder="搜索项目…"
            style={{
              width: '100%',
              padding: '7px 32px 7px 32px',
              borderRadius: '6px',
              border: '1px solid var(--border)',
              backgroundColor: 'var(--surface-3)',
              color: 'var(--text)',
              fontSize: '13px',
              outline: 'none',
              boxSizing: 'border-box',
            }}
            onFocus={(e) => e.currentTarget.style.borderColor = 'var(--accent)'}
            onBlur={(e) => e.currentTarget.style.borderColor = 'var(--border)'}
          />
          {searchText && (
            <button
              onClick={() => setSearchText('')}
              style={{
                position: 'absolute',
                right: '6px',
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
              <X size={14} color="var(--text-muted)" />
            </button>
          )}
        </div>

        <div style={{ display: 'flex', gap: '10px' }}>
          <button
            onClick={handleCreateProject}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              padding: '8px 16px',
              backgroundColor: 'var(--accent)',
              border: 'none',
              borderRadius: '6px',
              color: 'var(--text-on-accent)',
              cursor: 'pointer',
              fontSize: '13px',
              fontWeight: 600,
              whiteSpace: 'nowrap',
            }}
          >
            <Plus size={16} />
            新建项目
          </button>
          <button
            onClick={logout}
            style={{
              padding: '8px 16px',
              backgroundColor: 'var(--surface-3)',
              border: '1px solid var(--border)',
              borderRadius: '6px',
              color: 'var(--text-muted)',
              cursor: 'pointer',
              fontSize: '13px',
              fontWeight: 600,
              whiteSpace: 'nowrap',
            }}
          >
            退出登录
          </button>
        </div>
      </div>

      {/* 画布 */}
      <div style={{ flex: 1, position: 'relative' }}>
        {loading ? (
          <div style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            height: '100%',
            color: 'var(--text-muted)',
            fontSize: '15px',
          }}>
            加载中...
          </div>
        ) : (
          <>
            {nodes.length === 0 && (
              <div style={{
                position: 'absolute',
                top: '50%',
                left: '50%',
                transform: 'translate(-50%, -50%)',
                textAlign: 'center',
                zIndex: 10,
                pointerEvents: 'auto',
                backgroundColor: 'var(--surface-2)',
                border: '1px solid var(--border)',
                borderRadius: '16px',
                padding: '36px 44px',
                boxShadow: '0 8px 32px var(--shadow)',
                maxWidth: '420px',
              }}>
                <div style={{ fontSize: '40px', marginBottom: '16px' }}>📖</div>
                <div style={{ fontSize: '18px', fontWeight: 600, color: 'var(--text)', marginBottom: '8px' }}>
                  欢迎使用 Story Canvas 创作白板
                </div>
                <div style={{ fontSize: '13px', color: 'var(--text-muted)', marginBottom: '24px', lineHeight: 1.6 }}>
                  当前暂无故事项目，点击下方按钮立即创建，开启你的文学与故事创作之旅：
                </div>
                <button
                  onClick={handleCreateProject}
                  style={{
                    padding: '10px 24px',
                    backgroundColor: 'var(--accent)',
                    border: 'none',
                    borderRadius: '8px',
                    color: 'var(--text-on-accent)',
                    cursor: 'pointer',
                    fontSize: '14px',
                    fontWeight: 600,
                    boxShadow: '0 4px 16px var(--shadow)',
                  }}
                >
                  + 新建第一个项目
                </button>
              </div>
            )}
            <ReactFlow
              nodes={nodes}
              onNodesChange={onNodesChange}
              nodeTypes={projectListNodeTypes}
              onNodeDoubleClick={handleNodeDoubleClick}
              onNodeClick={handleProjectClick}
              onNodeContextMenu={handleNodeContextMenu}
              onPaneContextMenu={handlePaneContextMenu}
              onPaneClick={closeContextMenu}
              panOnDrag={[1, 2]}
              selectionOnDrag={false}
              deleteKeyCode={null}
              zoomOnDoubleClick={false}
              minZoom={0.1}
              maxZoom={3}
              proOptions={{ hideAttribution: true }}
              fitView
              fitViewOptions={{ padding: 0.3, duration: 300 }}
              style={{ position: 'absolute', inset: 0 }}
            >
              <Background gap={24} size={1} color="var(--bg-pattern)" />
            </ReactFlow>
          </>
        )}
      </div>
    </div>
  )
}