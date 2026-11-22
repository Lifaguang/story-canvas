import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useReactFlow } from 'reactflow'
import { Download, FileText, Upload, MessageSquare, ImageIcon, Film, Volume2, FolderOpen, Save, Pencil, Trash2, ExternalLink, Sparkles } from 'lucide-react'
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
  const imageFileRef = useRef<HTMLInputElement>(null)
  const videoFileRef = useRef<HTMLInputElement>(null)
  const audioFileRef = useRef<HTMLInputElement>(null)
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

  // 🌟 计算安全坐标：精准避让屏幕底部与右侧边缘，支持向上/向左智能翻转
  const calcCoords = (menu: NonNullable<typeof contextMenu>, el?: HTMLDivElement | null) => {
    const isMediaNode = menu.nodeType === 'image' || menu.nodeType === 'video' || menu.nodeType === 'audio' || menu.nodeType === 'ai_image' || menu.nodeType === 'ai_video'
    const estH = menu.type === 'pane' ? 350 : menu.type === 'boxSelect' ? 82 : isMediaNode ? 124 : 82
    const estW = 145
    // 采用实际 offsetHeight / scrollHeight，避免 CSS scale 动效缩放导致高度低估
    const menuHeight = el ? Math.max(el.offsetHeight || 0, el.scrollHeight || 0, estH) : estH
    const menuWidth = el ? Math.max(el.offsetWidth || 0, el.scrollWidth || 0, estW) : estW

    const padding = 12
    let x = menu.x + 4
    let y = menu.y + 4

    // 底部超界：向上翻转弹出
    if (y + menuHeight > window.innerHeight - padding) {
      y = menu.y - menuHeight - 4
    }

    // 右侧超界：向左翻转弹出
    if (x + menuWidth > window.innerWidth - padding) {
      x = menu.x - menuWidth - 4
    }

    // 严密视口双向兜底（确保无论向上还是向下翻转，都不超出屏幕可视区域）
    y = Math.max(padding, Math.min(y, window.innerHeight - menuHeight - padding))
    x = Math.max(padding, Math.min(x, window.innerWidth - menuWidth - padding))

    return { x, y }
  }

  // 🌟 智能视口边缘避让与气泡纵向定位
  useLayoutEffect(() => {
    if (!contextMenu) {
      setCoords(null)
      return
    }
    const computed = calcCoords(contextMenu, ref.current)
    setCoords(computed)
  }, [contextMenu])

  // 🌟 新建节点：0ms UI先行闪现
  const createNode = useCallback((type: string) => {
    if (!contextMenu) return
    const pos = screenToFlowPosition({ x: contextMenu.x, y: contextMenu.y })
    const id = `${type}-${Date.now()}`
    
    const titles: Record<string, string> = {
      document: '新文档', chat: '新对话', group: '新分组', image: '新图片', video: '新视频', audio: '新音频', ai_image: 'AI 生图', ai_video: 'AI 视频'
    }
    
    const dataStr = type === 'group'
      ? JSON.stringify({ color: 'var(--group-default)', opacity: 0.12 })
      : type === 'image'
      ? JSON.stringify({ base64: '' })
      : type === 'video' || type === 'audio'
      ? JSON.stringify({ url: '' })
      : type === 'ai_image'
      ? JSON.stringify({ prompt: '', autoGen: false, media_mode: 'image' })
      : type === 'ai_video'
      ? JSON.stringify({ prompt: '', autoGen: false, media_mode: 'video' })
      : '{}'

    const width = type === 'group' ? 400 : type === 'image' ? 320 : type === 'video' ? 360 : type === 'audio' ? 300 : 250
    const height = type === 'group' ? 250 : type === 'image' ? 180 : type === 'video' ? 235 : type === 'audio' ? 118 : 100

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
          base64: type === 'image' ? '' : undefined,
          prompt: type === 'ai_image' ? '' : undefined,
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
    setContextMenu(null)
    if (fileRef.current) {
      fileRef.current.value = ''
      fileRef.current.click()
    }
  }, [contextMenu, setContextMenu])

  const startImageUpload = useCallback(() => {
    if (!contextMenu) return
    uploadPosRef.current = { x: contextMenu.x, y: contextMenu.y }
    setContextMenu(null)
    if (imageFileRef.current) {
      imageFileRef.current.value = ''
      imageFileRef.current.click()
    }
  }, [contextMenu, setContextMenu])

  const startVideoUpload = useCallback(() => {
    if (!contextMenu) return
    uploadPosRef.current = { x: contextMenu.x, y: contextMenu.y }
    setContextMenu(null)
    if (videoFileRef.current) {
      videoFileRef.current.value = ''
      videoFileRef.current.click()
    }
  }, [contextMenu, setContextMenu])

  const startAudioUpload = useCallback(() => {
    if (!contextMenu) return
    uploadPosRef.current = { x: contextMenu.x, y: contextMenu.y }
    setContextMenu(null)
    if (audioFileRef.current) {
      audioFileRef.current.value = ''
      audioFileRef.current.click()
    }
  }, [contextMenu, setContextMenu])

  const handleVideoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    setContextMenu(null)
    if (!file) {
      e.target.value = ''
      return
    }
    const clickPos = uploadPosRef.current || { x: window.innerWidth / 2, y: window.innerHeight / 2 }
    uploadPosRef.current = null
    const defaultTitle = file.name.replace(/\.[^/.]+$/, '')
    const pos = screenToFlowPosition({ x: clickPos.x, y: clickPos.y })

    let w = 360
    let h = 235
    try {
      const videoEl = document.createElement('video')
      const objUrl = URL.createObjectURL(file)
      videoEl.preload = 'metadata'
      await new Promise<void>((resolve) => {
        videoEl.onloadedmetadata = () => resolve()
        videoEl.onerror = () => resolve()
        videoEl.src = objUrl
      })
      if (videoEl.videoWidth && videoEl.videoHeight) {
        h = Math.round(w / (videoEl.videoWidth / videoEl.videoHeight)) + 32
      }
      URL.revokeObjectURL(objUrl)
    } catch {}

    const id = `video-${Date.now()}`
    try {
      const formData = new FormData()
      formData.append('file', file)
      formData.append('id', id)
      formData.append('title', defaultTitle)
      formData.append('x', pos.x.toString())
      formData.append('y', pos.y.toString())
      formData.append('width', w.toString())
      formData.append('height', h.toString())
      formData.append('type', 'video')

      const createdNode = await api.uploadAndCreateNode(formData)
      if (createdNode) {
        const parsedData = typeof createdNode.data === 'string' ? JSON.parse(createdNode.data || '{}') : (createdNode.data || {})
        setNodes(nds => nds.concat({
          id: createdNode.id || id,
          type: 'video',
          position: { x: pos.x, y: pos.y },
          data: { ...parsedData, title: defaultTitle, collapsed: false, group_id: '' },
          style: { width: w, height: h },
        }))
      }
    } catch (err) {
      console.error('[ContextMenu] 上传视频失败:', err)
    }
    e.target.value = ''
  }

  const handleAudioUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    setContextMenu(null)
    if (!file) {
      e.target.value = ''
      return
    }
    const clickPos = uploadPosRef.current || { x: window.innerWidth / 2, y: window.innerHeight / 2 }
    uploadPosRef.current = null
    const defaultTitle = file.name.replace(/\.[^/.]+$/, '')
    const pos = screenToFlowPosition({ x: clickPos.x, y: clickPos.y })
    const w = 300
    const h = 118
    const id = `audio-${Date.now()}`

    try {
      const formData = new FormData()
      formData.append('file', file)
      formData.append('id', id)
      formData.append('title', defaultTitle)
      formData.append('x', pos.x.toString())
      formData.append('y', pos.y.toString())
      formData.append('width', w.toString())
      formData.append('height', h.toString())
      formData.append('type', 'audio')

      const createdNode = await api.uploadAndCreateNode(formData)
      if (createdNode) {
        const parsedData = typeof createdNode.data === 'string' ? JSON.parse(createdNode.data || '{}') : (createdNode.data || {})
        setNodes(nds => nds.concat({
          id: createdNode.id || id,
          type: 'audio',
          position: { x: pos.x, y: pos.y },
          data: { ...parsedData, title: defaultTitle, collapsed: false, group_id: '' },
          style: { width: w, height: h },
        }))
      }
    } catch (err) {
      console.error('[ContextMenu] 上传音频失败:', err)
    }
    e.target.value = ''
  }

  // 🌟 上传文档
  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    setContextMenu(null)
    if (!file) {
      e.target.value = ''
      return
    }

    const clickPos = uploadPosRef.current || { x: window.innerWidth / 2, y: window.innerHeight / 2 }
    uploadPosRef.current = null

    const text = await file.text()
    const name = file.name.replace(/\.\w+$/, '')
    const pos = screenToFlowPosition({
      x: clickPos.x,
      y: clickPos.y,
    })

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

  // 🌟 上传图片直接创建节点（无需先创建空白节点再点击上传）
  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    setContextMenu(null)
    if (!file) {
      e.target.value = ''
      return
    }

    const clickPos = uploadPosRef.current || { x: window.innerWidth / 2, y: window.innerHeight / 2 }
    uploadPosRef.current = null

    const defaultTitle = file.name.replace(/\.[^/.]+$/, '')
    const pos = screenToFlowPosition({
      x: clickPos.x,
      y: clickPos.y,
    })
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
    const currentWidth = 320
    const adaptiveHeight = Math.round(currentWidth / ratio)

    // 2. 优先通过后端文件流上传（资产落地存盘 + 512px 缩略图同步落盘）
    try {
      const formData = new FormData()
      formData.append('file', file)
      formData.append('x', pos.x.toString())
      formData.append('y', pos.y.toString())
      formData.append('width', currentWidth.toString())
      formData.append('height', adaptiveHeight.toString())
      formData.append('type', 'image')
      formData.append('title', defaultTitle)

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
            width: currentWidth,
            height: adaptiveHeight,
          },
        }))
        e.target.value = ''
        return
      }
    } catch (err) {
      console.warn('[ContextMenu] 后端 uploadAndCreateNode 异常，转为前端 fallback 创建:', err)
    }

    // 3. Fallback: 前端 FileReader Base64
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
          title: defaultTitle,
          collapsed: false,
          group_id: '',
        },
        style: {
          width: currentWidth,
          height: adaptiveHeight,
        },
      }))
      await api.createNode({
        id,
        type: 'image',
        x: pos.x,
        y: pos.y,
        width: currentWidth,
        height: adaptiveHeight,
        title: defaultTitle,
        data: JSON.stringify({ base64: b64 }),
        collapsed: false,
        group_id: '',
      }).catch((err) => console.error('[ContextMenu] 创建图片节点失败:', err))
    }
    reader.readAsDataURL(file)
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

  const isGroup = contextMenu?.nodeType === 'group'
  const currentCoords = contextMenu ? (coords || calcCoords(contextMenu)) : { x: 0, y: 0 }

  return (
    <>
      <input
        ref={fileRef}
        type="file"
        accept=".txt,.md,.text"
        style={{ display: 'none' }}
        onChange={handleFileUpload}
      />
      <input
        ref={imageFileRef}
        type="file"
        accept="image/*"
        style={{ display: 'none' }}
        onChange={handleImageUpload}
      />
      <input
        ref={videoFileRef}
        type="file"
        accept="video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov,.mkv"
        style={{ display: 'none' }}
        onChange={handleVideoUpload}
      />
      <input
        ref={audioFileRef}
        type="file"
        accept="audio/*,.mp3,.wav,.flac,.ogg,.m4a,.aac"
        style={{ display: 'none' }}
        onChange={handleAudioUpload}
      />
      {contextMenu && (
        <div
          ref={ref}
          key={menuKey}
          className="context-menu bubble-menu"
          style={{
            left: currentCoords.x,
            top: currentCoords.y,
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
            <button className="bubble-capsule-island image" onClick={startImageUpload}>
              <ImageIcon size={15} />
              <span>上传图片</span>
            </button>
            <button className="bubble-capsule-island image" onClick={startVideoUpload}>
              <Film size={15} />
              <span>上传视频</span>
            </button>
            <button className="bubble-capsule-island image" onClick={startAudioUpload}>
              <Volume2 size={15} />
              <span>上传音频</span>
            </button>
            <button className="bubble-capsule-island ai-image" onClick={() => createNode('ai_image')}>
              <Sparkles size={15} />
              <span>AI 生图</span>
            </button>
            <button className="bubble-capsule-island ai-image" onClick={() => createNode('ai_video')}>
              <Film size={15} />
              <span>AI 生视频</span>
            </button>
          </>
        )}

        {contextMenu.type === 'node' && (
          <>
            {!isGroup &&
              contextMenu.nodeType !== 'image' &&
              contextMenu.nodeType !== 'video' &&
              contextMenu.nodeType !== 'audio' &&
              contextMenu.nodeType !== 'ai_image' &&
              contextMenu.nodeType !== 'ai_video' && (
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

            {(contextMenu.nodeType === 'image' ||
              contextMenu.nodeType === 'video' ||
              contextMenu.nodeType === 'audio' ||
              contextMenu.nodeType === 'ai_image' ||
              contextMenu.nodeType === 'ai_video') && (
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
                    const parsedData = typeof node.data === 'string' ? JSON.parse(node.data || '{}') : (node.data || {})
                    const rawUrl: string = parsedData.url || ''
                    const rawB64: string = parsedData.base64 || ''
                    if (!rawUrl && !rawB64) {
                      alert('暂无媒体内容')
                      return
                    }
                    const rawTitle = String(parsedData.title || node.data?.title || 'download').trim() || 'download'

                    // 1. 优先调用后端原生系统保存对话框接口（支持 PNG / EXR / JPG / WebP 原始无损文件落盘，不依赖前端跨域 <a download>）
                    try {
                      const token = useStore.getState().token || ''
                      const res = await fetch('http://127.0.0.1:8088/api/assets/save-dialog', {
                        method: 'POST',
                        headers: {
                          'Content-Type': 'application/json',
                          ...(token ? { Authorization: `Bearer ${token}` } : {}),
                        },
                        body: JSON.stringify({ url: rawUrl, base64: rawB64, title: rawTitle }),
                      })
                      if (res.ok) {
                        return
                      }
                    } catch (err) {
                      console.warn('[ContextMenu] /api/assets/save-dialog 调用异常，转为浏览器 Blob 下载:', err)
                    }

                    // 2. 浏览器端 Fallback：通过 fetch 拉取原始字节流转同源 Blob URL 下载，解决跨域 <a download> 失效问题
                    const extMatch = rawUrl.match(/\.([a-zA-Z0-9]+)(?:[?#]|$)/)
                    const ext = extMatch ? `.${extMatch[1].toLowerCase()}` : '.png'
                    const safeName = rawTitle.replace(/[\\/:*?"<>|]/g, '_').trim() || 'download'
                    const filename = safeName.toLowerCase().endsWith(ext) ? safeName : `${safeName}${ext}`

                    if (rawUrl) {
                      const fullUrl = rawUrl.startsWith('http')
                        ? rawUrl
                        : `http://127.0.0.1:8088${rawUrl.startsWith('/') ? '' : '/'}${rawUrl}`
                      const downloadUrl = `${fullUrl}${fullUrl.includes('?') ? '&' : '?'}download=1`
                      try {
                        const resp = await fetch(downloadUrl)
                        if (!resp.ok) throw new Error(`HTTP ${resp.status}`)
                        const blob = await resp.blob()
                        const blobUrl = URL.createObjectURL(blob)
                        const a = document.createElement('a')
                        a.href = blobUrl
                        a.download = filename
                        document.body.appendChild(a)
                        a.click()
                        document.body.removeChild(a)
                        window.setTimeout(() => URL.revokeObjectURL(blobUrl), 5000)
                        return
                      } catch (err) {
                        console.error('[ContextMenu] Blob 下载图片失败:', err)
                      }
                    }

                    if (rawB64) {
                      const a = document.createElement('a')
                      a.href = rawB64
                      a.download = filename
                      document.body.appendChild(a)
                      a.click()
                      document.body.removeChild(a)
                    }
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
      )}
    </>
  )
}
