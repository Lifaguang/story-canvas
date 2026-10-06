import { useCallback, useEffect, useRef } from 'react'
import { useReactFlow } from 'reactflow'
import { Download, FileText, Upload, MessageSquare, ImageIcon, FolderOpen, Save, Pencil } from 'lucide-react'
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

  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as HTMLElement)) {
        setContextMenu(null)
      }
    }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [setContextMenu])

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

  // 🌟 删除节点（带内容快照，确保撤销后内容不丢失）
  const deleteNode = useCallback(() => {
  if (!contextMenu?.nodeId) return
  const nid = contextMenu.nodeId

  setContextMenu(null)
  // 🛡️ 先异步抓取即将被删除节点的完整内容，压入历史栈后再删除
  canvasHistoryApi.pushHistoryWithContent([nid]).then(() => {
    setNodes((nds) => nds.filter((n) => n.id !== nid))
    setEdges((eds) => eds.filter((e) => e.source !== nid && e.target !== nid))
    api.deleteNode(nid).catch(() => {})
  })
}, [contextMenu, setContextMenu, setNodes, setEdges])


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
      data: { title: '新分组', color: 'var(--group-default)', opacity: 0.12 },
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
      data: JSON.stringify({ color: 'var(--group-default)', opacity: 0.12 }),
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
        className="context-menu"
        style={{ left: contextMenu.x, top: contextMenu.y }}
      >
        {contextMenu.type === 'pane' && (
          <>
            <button className="context-item" onClick={() => createNode('document')}><FileText size={14} style={{ marginRight: '6px', verticalAlign: 'middle' }} />新建文档</button>
            <button className="context-item" onClick={startUpload}><Upload size={14} style={{ marginRight: '6px', verticalAlign: 'middle' }} />上传文档</button>
            <button className="context-item" onClick={() => createNode('chat')}><MessageSquare size={14} style={{ marginRight: '6px', verticalAlign: 'middle' }} />新建对话</button>
            <button className="context-item" onClick={() => createNode('image')}><ImageIcon size={14} style={{ marginRight: '6px', verticalAlign: 'middle' }} />上传图片</button>
            <button className="context-item" onClick={() => createNode('group')}><FolderOpen size={14} style={{ marginRight: '6px', verticalAlign: 'middle' }} />新建分组</button>
          </>
        )}

        {contextMenu.type === 'node' && (
          <>
            {!isGroup && contextMenu.nodeType !== 'image' && (
              <button className="context-item" onClick={() => {
                  setContextMenu(null)
                  openPanel(contextMenu.nodeType === 'chat' ? 'chat' : 'doc', contextMenu.nodeId!)
            }}>打开</button>

            )}

            {contextMenu.nodeType === 'image' && (
              <>
                {/* 🌟 新增：重命名按钮 */}
                <button className="context-item" onClick={handleRenameImage}>
                  <Pencil size={14} style={{ marginRight: '6px', verticalAlign: 'middle' }} />重命名
                </button>

                <button className="context-item" onClick={async () => {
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
                }}><Save size={14} style={{ marginRight: '6px', verticalAlign: 'middle' }} />保存图片</button>
              </>
            )}

            <button className="context-item danger" onClick={deleteNode}>删除</button>
          </>
        )}

        {contextMenu.type === 'boxSelect' && (
          <>
            <button className="context-item" onClick={handleGroup}><FolderOpen size={14} style={{ marginRight: '6px', verticalAlign: 'middle' }} />打组</button>
            <button className="context-item" onClick={async () => {
              const ids = contextMenu.boxNodeIds || []
              if (ids.length === 0) return
              setContextMenu(null)
              const allNodes = getNodes()
              const allEdges = (await api.getCanvas()).edges
              const data = await collectExportData(ids, allNodes, allEdges)
              downloadExportJSON(data)
            }}>
              <Download size={14} style={{ marginRight: '6px', verticalAlign: 'middle' }} />
              导出选中内容 ({contextMenu.boxNodeIds?.length || 0}个节点)
            </button>
          </>
        )}

        {contextMenu.type === 'groupSelect' && (
          <>
            <button className="context-item" onClick={handleUngroup}><FolderOpen size={14} style={{ marginRight: '6px', verticalAlign: 'middle' }} />解组</button>
          </>
        )}
      </div>
    </>
  )
}
