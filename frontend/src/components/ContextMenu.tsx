import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useReactFlow } from 'reactflow'
import { Download, FileText, Upload, MessageSquare, ImageIcon, FolderOpen, Save, Pencil, Trash2, ExternalLink } from 'lucide-react'
import { useStore } from '../store'
import { api } from '../api'
import { canvasHistoryApi } from './Canvas'
import { collectExportData, downloadExportJSON } from '../utils/export'
import type { CanvasNodeData } from '../types'

export default function ContextMenu() {
  const { contextMenu, setContextMenu, openPanel, setBoxSelection, setGroupEditMode, setPendingSelectNodeIds, setRenamingNodeId } = useStore()
  const { screenToFlowPosition, getNodes, setNodes, setEdges } = useReactFlow()
  const ref = useRef<HTMLDivElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const uploadPosRef = useRef<{ x: number; y: number } | null>(null)
  const [coords, setCoords] = useState<{ x: number; y: number } | null>(null)

  // 点击或在外部按下鼠标/开始拖拽时立即关闭
  useEffect(() => {
    const close = (e: Event) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setContextMenu(null)
      }
    }
    document.addEventListener('pointerdown', close, true)
    document.addEventListener('mousedown', close, true)
    return () => {
      document.removeEventListener('pointerdown', close, true)
      document.removeEventListener('mousedown', close, true)
    }
  }, [setContextMenu])

  // Esc 键快速关闭 & 窗口变化自动关闭
  useEffect(() => {
    if (!contextMenu) return
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setContextMenu(null)
    }
    const handleResize = () => setContextMenu(null)
    window.addEventListener('keydown', handleKeyDown)
    window.addEventListener('resize', handleResize)
    return () => {
      window.removeEventListener('keydown', handleKeyDown)
      window.removeEventListener('resize', handleResize)
    }
  }, [contextMenu, setContextMenu])

  // 🌟 记录每次右键动作的唯一特征，确保每次右键都拥有全新 key 重新触发进场弹出动效
  const menuKey = contextMenu ? `${contextMenu.x}_${contextMenu.y}_${contextMenu.type}` : 'closed'

  // 🌟 智能视口边缘避让与气泡纵向定位
  useLayoutEffect(() => {
    if (!contextMenu) {
      setCoords(null)
      return
    }
    if (!ref.current) return
    const rect = ref.current.getBoundingClientRect()
    const padding = 12
    let x = contextMenu.x + 4
    let y = contextMenu.y + 4

    // 底部超界：向上翻转弹出
    if (y + rect.height > window.innerHeight - padding) {
      y = contextMenu.y - rect.height - 4
    }
    // 顶部超界兜底
    if (y < padding) {
      y = padding
    }

    // 右侧超界：向左翻转弹出
    if (x + rect.width > window.innerWidth - padding) {
      x = contextMenu.x - rect.width - 4
    }
    // 左侧超界兜底
    if (x < padding) {
      x = padding
    }

    setCoords({ x, y })
  }, [contextMenu])

  // 🌟 新建节点：0ms UI先行闪现
  const createNode = useCallback((type: string) => {
    if (!contextMenu) return
    const pos = screenToFlowPosition({ x: contextMenu.x, y: contextMenu.y })
    const id = `${type}-${Date.now()}`
    
    const titles: Record<string, string> = {
      document: '新文档', chat: '新对话', group: '新分组', image: '新图片'
    }
    
    const dataStr = type === 'group'
      ? JSON.stringify({ color: 'var(--group-default)', opacity: 0.12 })
      : type === 'image'
      ? JSON.stringify({ base64: '' })
      : '{}'

    const width = type === 'group' ? 400 : type === 'image' ? 320 : 250
    const height = type === 'group' ? 250 : type === 'image' ? 180 : 100

    setNodes(nds => {
      const newNode = {
        id,
        type,
        position: { x: pos.x, y: pos.y },
        data: { 
          title: titles[type] || '', 
          collapsed: false, 
          group_id: '',
          color: type === 'group' ? 'var(--group-default)' : undefined,
          opacity: type === 'group' ? 0.12 : undefined,
          base64: type === 'image' ? '' : undefined
        },
        style: { width, height },
        zIndex: type === 'group' ? -10 : undefined,
      }
      return nds.concat(newNode)
    })
    setContextMenu(null)

    api.createNode({
      id, type: type as CanvasNodeData['type'], x: pos.x, y: pos.y,
      width, height, title: titles[type], data: dataStr,
      collapsed: false, group_id: '',
    }).catch(() => {})
  }, [contextMenu, screenToFlowPosition, setContextMenu, setNodes])

  // 🌟 删除节点（如果是分组，则连带组框及组内所有成员节点一块删除）
  const deleteNode = useCallback(() => {
    if (!contextMenu?.nodeId) return
    const nid = contextMenu.nodeId
    setContextMenu(null)

    const allNodes = getNodes()
    const targetNode = allNodes.find(n => n.id === nid)

    let idsToDelete = [nid]
    if (targetNode?.type === 'group') {
      const memberIds = allNodes
        .filter(n => (n.data as any)?.group_id === nid)
        .map(n => n.id)
      idsToDelete = Array.from(new Set([nid, ...memberIds]))
    }

    const idsSet = new Set(idsToDelete)

    // 🛡️ 先抓取这批被删除节点的内容快照压入历史栈（确保撤销能完整恢复整组及内容）
    canvasHistoryApi.pushHistoryWithContent(idsToDelete).then(() => {
      setNodes((nds) => nds.filter((n) => !idsSet.has(n.id)))
      setEdges((eds) => eds.filter((e) => !idsSet.has(e.source) && !idsSet.has(e.target)))
      idsToDelete.forEach(id => {
        api.deleteNode(id).catch(() => {})
      })
    })
  }, [contextMenu, getNodes, setContextMenu, setNodes, setEdges])


  const startUpload = useCallback(() => {
    if (!contextMenu) return
    uploadPosRef.current = { x: contextMenu.x, y: contextMenu.y }
    fileRef.current?.click()
  }, [contextMenu])

  // 🌟 上传文档
  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    setContextMenu(null)
    if (!file || !uploadPosRef.current) return

    const text = await file.text()
    const name = file.name.replace(/\.\w+$/, '')
    const pos = screenToFlowPosition({
      x: uploadPosRef.current.x,
      y: uploadPosRef.current.y,
    })
    uploadPosRef.current = null

    const id = `document-${Date.now()}`

    setNodes(nds => nds.concat({
      id, type: 'document', position: { x: pos.x, y: pos.y },
      data: { title: name, collapsed: false, group_id: '' },
      style: { width: 250, height: 100 }
    }))

    api.createNode({
      id, type: 'document', x: pos.x, y: pos.y,
      width: 250, height: 100, title: name, data: '{}',
      collapsed: false, group_id: '',
    }).then(() => {
      api.createDoc({ node_id: id, title: name, content: text, html: '' }).catch(() => {})
    }).catch(() => {})

    e.target.value = ''
  }

  // 🌟 多选打组（彻底斩断类型死穴）
  const handleGroup = useCallback(() => {
    if (!contextMenu?.boxNodeIds?.length) return
    const ids = contextMenu.boxNodeIds
    setContextMenu(null)

    const currentNodes = getNodes()
    const selected = currentNodes.filter(n => {
      return ids.includes(n.id) && n.type !== 'group'
    })
    if (selected.length === 0) return

    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
    for (const n of selected) {
      const nw = Number(n.style?.width) || 250
      const nh = Number(n.style?.height) || 100
      minX = Math.min(minX, n.position.x)
      minY = Math.min(minY, n.position.y)
      maxX = Math.max(maxX, n.position.x + nw)
      maxY = Math.max(maxY, n.position.y + nh)
    }

    const pad = 40
    const groupId = `group-${Date.now()}`
    const groupX = minX - pad
    const groupY = minY - pad
    const groupW = (maxX - minX) + pad * 2
    const groupH = (maxY - minY) + pad * 2

    const newGroupNode = {
      id: groupId, type: 'group', position: { x: groupX, y: groupY },
      style: { width: groupW, height: groupH },
      data: { title: '新分组', color: '#c89b5e', opacity: 0.12 },
      zIndex: -10
    }

    setNodes(nds => {
      return nds.map(n => {
        if (ids.includes(n.id)) {
          return { ...n, data: { ...n.data, group_id: groupId } }
        }
        return n
      }).concat(newGroupNode)
    })
    setBoxSelection(null)

    api.createNode({
      id: groupId, type: 'group', x: groupX, y: groupY,
      width: groupW, height: groupH, title: '新分组',
      data: JSON.stringify({ color: '#c89b5e', opacity: 0.12 }),
      collapsed: false, group_id: '',
    }).then(() => {
      Promise.all(ids.map(id => api.updateNode(id, { group_id: groupId }))).catch(() => {})
    }).catch(() => {})

  }, [contextMenu, setContextMenu, setBoxSelection, getNodes, setNodes])

  const handleMove = useCallback(() => {
    if (!contextMenu?.boxNodeIds?.length) return
    const ids = contextMenu.boxNodeIds
    setPendingSelectNodeIds(ids)
    setContextMenu(null)
    setBoxSelection(null)
  }, [contextMenu, setContextMenu, setPendingSelectNodeIds, setBoxSelection])

  // 🌟 安全解组
  const handleUngroup = useCallback(() => {
    if (!contextMenu || !contextMenu.groupId) return
    const gid = contextMenu.groupId

    const currentNodes = getNodes()
    const members = currentNodes.filter(n => {
      return (n.data as any)?.group_id === gid
    })

    setNodes(nds => {
      return nds.filter(n => n.id !== gid).map(n => {
        if ((n.data as any)?.group_id === gid) {
          return { ...n, data: { ...n.data, group_id: '' } }
        }
        return n
      })
    })
    setContextMenu(null)
    setBoxSelection(null)

    const memberPromises = members.map(m => {
      return api.updateNode(m.id, { group_id: '', x: m.position.x, y: m.position.y }).catch(() => {})
    })
    
    Promise.all([...memberPromises, api.deleteNode(gid).catch(() => {})]).catch(() => {})
  }, [contextMenu, getNodes, setNodes, setContextMenu, setBoxSelection])

  // 🌟 图片节点重命名
  const handleRenameImage = useCallback(() => {
    if (!contextMenu?.nodeId) return
    const nid = contextMenu.nodeId
    setContextMenu(null)
    // 通过 store 信号触发对应 ImageNode 进入重命名模式
    setRenamingNodeId(nid)
  }, [contextMenu, setContextMenu, setRenamingNodeId])

  if (!contextMenu) return null

  const isGroup = contextMenu.nodeType === 'group'

  return (
    <>
      <input
        ref={fileRef}
        type="file"
        accept=".txt,.md,.text"
        style={{ display: 'none' }}
        onChange={handleFileUpload}
      />
      <div
        ref={ref}
        key={menuKey}
        className="context-menu bubble-menu"
        style={{
          left: coords ? coords.x : contextMenu.x + 4,
          top: coords ? coords.y : contextMenu.y + 4,
          visibility: coords ? 'visible' : 'hidden',
        }}
        onPointerDown={(e) => e.stopPropagation()}
      >
        {contextMenu.type === 'pane' && (
          <>
            <button className="bubble-capsule-island doc" onClick={() => createNode('document')}>
              <FileText size={15} />
              <span>新建文档</span>
            </button>
            <button className="bubble-capsule-island chat" onClick={() => createNode('chat')}>
              <MessageSquare size={15} />
              <span>新建对话</span>
            </button>
            <button className="bubble-capsule-island group" onClick={() => createNode('group')}>
              <FolderOpen size={15} />
              <span>新建分组</span>
            </button>
            <button className="bubble-capsule-island upload" onClick={startUpload}>
              <Upload size={15} />
              <span>上传文档</span>
            </button>
            <button className="bubble-capsule-island image" onClick={() => createNode('image')}>
              <ImageIcon size={15} />
              <span>上传图片</span>
            </button>
          </>
        )}

        {contextMenu.type === 'node' && (
          <>
            {!isGroup && contextMenu.nodeType !== 'image' && (
              <button
                className="bubble-capsule-island open"
                onClick={() => {
                  setContextMenu(null)
                  openPanel(contextMenu.nodeType === 'chat' ? 'chat' : 'doc', contextMenu.nodeId!)
                }}
              >
                <ExternalLink size={15} />
                <span>打开详情</span>
              </button>
            )}

            {contextMenu.nodeType === 'image' && (
              <>
                <button className="bubble-capsule-island rename" onClick={handleRenameImage}>
                  <Pencil size={15} />
                  <span>重命名</span>
                </button>
                <button
                  className="bubble-capsule-island save"
                  onClick={async () => {
                    const nid = contextMenu.nodeId
                    setContextMenu(null)
                    const node = getNodes().find(n => n.id === nid)
                    if (!node) return
                    const parsedData = typeof node.data === 'string' ? JSON.parse(node.data || '{}') : node.data
                    if (!parsedData.base64) { alert('请先上传图片'); return }
                    
                    const a = document.createElement('a')
                    a.href = parsedData.base64
                    a.download = `${parsedData.title || node.data?.title || 'download'}.png`
                    a.click()
                  }}
                >
                  <Save size={15} />
                  <span>保存图片</span>
                </button>
              </>
            )}

            <button className="bubble-capsule-island danger" onClick={deleteNode}>
              <Trash2 size={15} />
              <span>{isGroup ? '删除整组' : '删除'}</span>
            </button>
          </>
        )}

        {contextMenu.type === 'boxSelect' && (
          <>
            <button className="bubble-capsule-island group" onClick={handleGroup}>
              <FolderOpen size={15} />
              <span>组合为组</span>
            </button>
            <button
              className="bubble-capsule-island export"
              onClick={async () => {
                const ids = contextMenu.boxNodeIds || []
                if (ids.length === 0) return
                setContextMenu(null)
                const allNodes = getNodes()
                const allEdges = (await api.getCanvas()).edges
                const data = await collectExportData(ids, allNodes, allEdges)
                downloadExportJSON(data)
              }}
            >
              <Download size={15} />
              <span>导出选中 ({contextMenu.boxNodeIds?.length || 0})</span>
            </button>
          </>
        )}
      </div>
    </>
  )
}
